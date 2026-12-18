import * as cdk from 'aws-cdk-lib';
import * as ec2 from 'aws-cdk-lib/aws-ec2';
import * as events from 'aws-cdk-lib/aws-events';
import * as targets from 'aws-cdk-lib/aws-events-targets';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as lambdaEventSources from 'aws-cdk-lib/aws-lambda-event-sources';
import * as nodejs from 'aws-cdk-lib/aws-lambda-nodejs';
import * as logs from 'aws-cdk-lib/aws-logs';
import * as sqs from 'aws-cdk-lib/aws-sqs';
import * as ssm from 'aws-cdk-lib/aws-ssm';
import type { Construct } from 'constructs';
import { ContextHelper } from '../utils/context-helper.js';
import { standardNodejsFunctionProps } from '../utils/lambda.utils.js';
import { SharedResources } from '../utils/shared-resources.js';
import { importSharedVpc } from '../utils/shared-vpc.js';

const PROCESSOR_TIMEOUT = cdk.Duration.seconds(30);

/**
 * Stack for periodic TTL-based data expiry.
 *
 * EventBridge triggers the Lambda daily at 02:00 UTC. The queuer
 * pages through expired linked_identifiers rows and publishes one SQS message
 * per row. The processor Lambda consumes those messages, deleting each row and
 * its identifier_attributes inside a runInTransaction call.
 *
 * Messages that fail maxReceiveCount times are routed to
 * the DLQ for investigation. ReportBatchItemFailures on the processor event
 * source keeps successful messages from being redelivered alongside failures.
 */
export class TtlDataExpiryStack extends cdk.Stack {
  public readonly queuer: nodejs.NodejsFunction;
  public readonly processor: nodejs.NodejsFunction;
  public readonly queue: sqs.Queue;
  public readonly dlq: sqs.Queue;

  constructor(scope: Construct, id: string, props?: cdk.StackProps) {
    super(scope, id, props);

    const isProd = ContextHelper.get(this, 'isProd');
    const vpc = importSharedVpc(this);

    const lookup = (parameterName: string) =>
      ssm.StringParameter.valueForStringParameter(this, parameterName);

    const clusterEndpoint = lookup(SharedResources.dsqlClusterEndpointParameter(this));
    const dsqlClientSecurityGroup = ec2.SecurityGroup.fromSecurityGroupId(
      this,
      'DsqlClientSecurityGroup',
      lookup(SharedResources.dsqlClientSecurityGroupIdParameter(this)),
      { mutable: false },
    );

    const readOnlyRole = iam.Role.fromRoleArn(
      this,
      'ReadOnlyDbRole',
      lookup(SharedResources.dsqlReadOnlyRoleArnParameter(this)),
      { mutable: true },
    );
    const deleteRole = iam.Role.fromRoleArn(
      this,
      'DeleteDbRole',
      lookup(SharedResources.dsqlDeleteRoleArnParameter(this)),
      { mutable: true },
    );

    this.dlq = new sqs.Queue(this, 'TtlExpiryDlq', {
      queueName: ContextHelper.get(this, 'resourceName', 'ttl-expiry-dlq'),
      retentionPeriod: cdk.Duration.days(14),
      encryption: sqs.QueueEncryption.SQS_MANAGED,
    });

    // Visibility timeout >= 6× processor timeout so a slow invocation does not
    // cause duplicate delivery before the first completes. We use 10× for
    // additional headroom across retries within the same invocation.
    this.queue = new sqs.Queue(this, 'TtlExpiryQueue', {
      queueName: ContextHelper.get(this, 'resourceName', 'ttl-expiry'),
      visibilityTimeout: cdk.Duration.seconds(PROCESSOR_TIMEOUT.toSeconds() * 10),
      encryption: sqs.QueueEncryption.SQS_MANAGED,
      deadLetterQueue: {
        queue: this.dlq,
        maxReceiveCount: 3,
      },
    });

    const queuerName = ContextHelper.get(this, 'resourceName', 'ttl-expiry-queuer');
    const queuerBaseProps = standardNodejsFunctionProps(
      'src/events/ttl-expiry/ttl-expiry-queuer.handler.ts',
      isProd,
    );

    // Pages through expired linked_identifiers rows and enqueues each ID to SQS for deletion
    this.queuer = new nodejs.NodejsFunction(this, 'TtlExpiryQueuer', {
      ...queuerBaseProps,
      functionName: queuerName,
      description: 'Pages through expired linked_identifiers and enqueues them for deletion',
      timeout: cdk.Duration.minutes(5),
      role: readOnlyRole,
      vpc,
      vpcSubnets: { subnetType: ec2.SubnetType.PRIVATE_ISOLATED },
      securityGroups: [dsqlClientSecurityGroup],
      environment: {
        ...queuerBaseProps.environment,
        CLUSTER_ENDPOINT: clusterEndpoint,
        QUEUE_URL: this.queue.queueUrl,
        POWERTOOLS_SERVICE_NAME: 'exchange-api',
      },
      logGroup: new logs.LogGroup(this, 'TtlExpiryQueuerLogs', {
        logGroupName: `/aws/lambda/${queuerName}`,
        retention: logs.RetentionDays.THREE_MONTHS,
        removalPolicy: isProd ? cdk.RemovalPolicy.RETAIN : cdk.RemovalPolicy.DESTROY,
      }),
    });

    this.queue.grantSendMessages(readOnlyRole);

    const processorName = ContextHelper.get(this, 'resourceName', 'ttl-expiry-processor');
    const processorBaseProps = standardNodejsFunctionProps(
      'src/events/ttl-expiry/ttl-expiry-processor.handler.ts',
      isProd,
    );

    // Deletes a batch of expired linked_identifiers rows and their attributes, received from SQS
    this.processor = new nodejs.NodejsFunction(this, 'TtlExpiryProcessor', {
      ...processorBaseProps,
      functionName: processorName,
      description: 'Deletes expired linked_identifiers rows received from the TTL expiry queue',
      timeout: PROCESSOR_TIMEOUT,
      role: deleteRole,
      vpc,
      vpcSubnets: { subnetType: ec2.SubnetType.PRIVATE_ISOLATED },
      securityGroups: [dsqlClientSecurityGroup],
      environment: {
        ...processorBaseProps.environment,
        CLUSTER_ENDPOINT: clusterEndpoint,
        POWERTOOLS_SERVICE_NAME: 'exchange-api',
      },
      logGroup: new logs.LogGroup(this, 'TtlExpiryProcessorLogs', {
        logGroupName: `/aws/lambda/${processorName}`,
        retention: logs.RetentionDays.THREE_MONTHS,
        removalPolicy: isProd ? cdk.RemovalPolicy.RETAIN : cdk.RemovalPolicy.DESTROY,
      }),
    });

    this.processor.addEventSource(
      new lambdaEventSources.SqsEventSource(this.queue, {
        batchSize: 10,
        reportBatchItemFailures: true,
      }),
    );

    const rule = new events.Rule(this, 'TtlExpirySchedule', {
      ruleName: ContextHelper.get(this, 'resourceName', 'ttl-expiry-schedule'),
      description: 'Triggers TTL expiry queuer Lambda daily at 02:00 UTC',
      schedule: events.Schedule.cron({ hour: '2', minute: '0' }),
    });
    rule.addTarget(new targets.LambdaFunction(this.queuer));
  }
}
