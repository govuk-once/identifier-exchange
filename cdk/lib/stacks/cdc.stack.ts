import * as cdk from 'aws-cdk-lib';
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
 * CDC events arrive on the SQS queue and trigger the Lambda, which logs them.
 * The queue has a DLQ so messages that repeatedly fail processing are retained
 * for investigation. Reading cluster config from SSM rather than cross-stack
 * outputs keeps this stack independent of the main deployment pipeline.
 */
export class CdcStack extends cdk.Stack {
  public readonly handler: nodejs.NodejsFunction;
  public readonly queue: sqs.Queue;
  public readonly dlq: sqs.Queue;

  constructor(scope: Construct, id: string, props?: cdk.StackProps) {
    super(scope, id, props);

    const isProd = ContextHelper.get(this, 'isProd');
    const clusterArn = ssm.StringParameter.valueForStringParameter(
      this,
      SharedResources.dsqlClusterArnParameter(this),
    );

    this.dlq = new sqs.Queue(this, 'CdcDlq', {
      queueName: ContextHelper.get(this, 'resourceName', 'cdc-dlq'),
      retentionPeriod: cdk.Duration.days(14),
      encryption: sqs.QueueEncryption.SQS_MANAGED,
    });

    // Visibility timeout >= 6× the Lambda timeout (30 s) so a slow invocation
    // does not cause a duplicate delivery before the first completes.
    this.queue = new sqs.Queue(this, 'CdcQueue', {
      queueName: ContextHelper.get(this, 'resourceName', 'cdc'),
      visibilityTimeout: cdk.Duration.seconds(300),
      encryption: sqs.QueueEncryption.SQS_MANAGED,
      deadLetterQueue: {
        queue: this.dlq,
        maxReceiveCount: 3,
      },
    });

    const functionName = ContextHelper.get(this, 'resourceName', 'cdc');
    const baseProps = standardNodejsFunctionProps('src/events/cdc/cdc.handler.ts', isProd);
    this.handler = new nodejs.NodejsFunction(this, 'CdcHandler', {
      ...baseProps,
      functionName,
      description: 'Logs Aurora DSQL CDC events from the CDC SQS queue',
      timeout: cdk.Duration.seconds(30),
      environment: {
        ...baseProps.environment,
        CLUSTER_ARN: clusterArn,
        POWERTOOLS_SERVICE_NAME: 'exchange-api',
      },
      logGroup: new logs.LogGroup(this, 'CdcHandlerLogs', {
        logGroupName: `/aws/lambda/${functionName}`,
        retention: logs.RetentionDays.THREE_MONTHS,
        removalPolicy: isProd ? cdk.RemovalPolicy.RETAIN : cdk.RemovalPolicy.DESTROY,
      }),
    });

    this.handler.addEventSource(
      new lambdaEventSources.SqsEventSource(this.queue, {
        batchSize: 10,
        reportBatchItemFailures: true,
      }),
    );
  }
}
