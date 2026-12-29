import * as cdk from 'aws-cdk-lib';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as kinesis from 'aws-cdk-lib/aws-kinesis';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as lambdaEventSources from 'aws-cdk-lib/aws-lambda-event-sources';
import * as nodejs from 'aws-cdk-lib/aws-lambda-nodejs';
import * as logs from 'aws-cdk-lib/aws-logs';
import * as sqs from 'aws-cdk-lib/aws-sqs';
import * as ssm from 'aws-cdk-lib/aws-ssm';
import type { Construct } from 'constructs';
import { ContextHelper } from '../utils/context-helper.js';
import { standardNodejsFunctionProps } from '../utils/lambda.utils.js';
import { SharedResources } from '../utils/shared-resources.js';

/**
 * Decoupled stack for the Aurora DSQL CDC event handler.
 *
 * DSQL writes CDC records to the Kinesis stream using the `dsqlCdcRole`.
 * The Lambda reads from the stream, decodes each record and logs it.
 * Records that exhaust all retry attempts land on a failure SQS queue
 * for investigation. Reading cluster config from SSM rather than cross-stack
 * outputs keeps this stack independent of the main deployment pipeline.
 */
export class CdcStack extends cdk.Stack {
  public readonly handler: nodejs.NodejsFunction;
  public readonly stream: kinesis.Stream;
  public readonly dsqlCdcRole: iam.Role;
  public readonly failureQueue: sqs.Queue;

  constructor(scope: Construct, id: string, props?: cdk.StackProps) {
    super(scope, id, props);

    const isProd = ContextHelper.get(this, 'isProd');
    const clusterArn = ssm.StringParameter.valueForStringParameter(
      this,
      SharedResources.dsqlClusterArnParameter(this),
    );

    this.stream = new kinesis.Stream(this, 'CdcStream', {
      streamName: ContextHelper.get(this, 'resourceName', 'cdc'),
      shardCount: 1, //Use 1 shard for now because cdc volume is low and also ordering within the shard is preserved
      encryption: kinesis.StreamEncryption.MANAGED,
      retentionPeriod: cdk.Duration.days(7),
    });

    // DSQL assumes this role to publish CDC records to the stream.
    this.dsqlCdcRole = new iam.Role(this, 'DsqlCdcRole', {
      roleName: ContextHelper.get(this, 'resourceName', 'dsql-cdc'),
      assumedBy: new iam.ServicePrincipal('dsql.amazonaws.com'),
    });
    this.stream.grantWrite(this.dsqlCdcRole);

    // Records that exhaust all retry attempts are forwarded here.
    this.failureQueue = new sqs.Queue(this, 'CdcFailureQueue', {
      queueName: ContextHelper.get(this, 'resourceName', 'cdc-failures'),
      retentionPeriod: cdk.Duration.days(14),
      encryption: sqs.QueueEncryption.SQS_MANAGED,
    });

    const functionName = ContextHelper.get(this, 'resourceName', 'cdc');
    const baseProps = standardNodejsFunctionProps('src/events/cdc/cdc.handler.ts', isProd);
    this.handler = new nodejs.NodejsFunction(this, 'CdcHandler', {
      ...baseProps,
      functionName,
      description: 'Processes Aurora DSQL CDC records from the Kinesis stream',
      timeout: cdk.Duration.seconds(30),
      environment: {
        ...baseProps.environment,
        CLUSTER_ARN: clusterArn,
        POWERTOOLS_SERVICE_NAME: 'identifier-events cdc',
      },
      logGroup: new logs.LogGroup(this, 'CdcHandlerLogs', {
        logGroupName: `/aws/lambda/${functionName}`,
        retention: logs.RetentionDays.THREE_MONTHS,
        removalPolicy: isProd ? cdk.RemovalPolicy.RETAIN : cdk.RemovalPolicy.DESTROY,
      }),
    });

    this.handler.addEventSource(
      new lambdaEventSources.KinesisEventSource(this.stream, {
        startingPosition: lambda.StartingPosition.LATEST,
        batchSize: 100,
        bisectBatchOnError: true, // isolate a bad record by halving the batch on error
        retryAttempts: 3,
        reportBatchItemFailures: true, // retry only failed records, not the whole batch
        onFailure: new lambdaEventSources.SqsDlq(this.failureQueue),
      }),
    );
  }
}
