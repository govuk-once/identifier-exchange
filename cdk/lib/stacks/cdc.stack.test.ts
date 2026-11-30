import * as cdk from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { GDSEnv } from '@govuk-connect/dev';
import { describe, expect, test } from 'vitest';
import { TEST_ENV, SHARED_SSM_PREFIX, ssmRef } from '../testing/helpers.js';
import { ContextHelper } from '../utils/context-helper.js';
import { CdcStack } from './cdc.stack.js';

const synth = (developerId?: string) => {
  const app = new cdk.App({ context: { 'aws:cdk:bundling-stacks': [] } });
  ContextHelper.setAll(app, {
    environment: GDSEnv.DEVELOPMENT,
    appName: 'identifier-exchange',
    developerId,
  });
  const stack = new CdcStack(app, 'TestCdcStack', { env: TEST_ENV });
  return { app, stack, template: Template.fromStack(stack) };
};

const CLUSTER_ARN_PARAM = `${SHARED_SSM_PREFIX}/dsql/cluster-arn`;

describe('CdcStack', () => {
  test('reads cluster ARN from SSM, not cross-stack exports', () => {
    const { app, template } = synth();

    expect(JSON.stringify(template.toJSON())).not.toContain('Fn::ImportValue');
    expect(app.synth().manifest.missing ?? []).toEqual([]);
    ssmRef(template, CLUSTER_ARN_PARAM);
  });

  test('creates a DLQ and a main queue with a redrive policy', () => {
    const { template } = synth();

    template.resourceCountIs('AWS::SQS::Queue', 2);
    template.hasResourceProperties('AWS::SQS::Queue', {
      QueueName: 'development-identifier-exchange-cdc-dlq',
      MessageRetentionPeriod: 14 * 24 * 60 * 60,
    });
    template.hasResourceProperties('AWS::SQS::Queue', {
      QueueName: 'development-identifier-exchange-cdc',
      RedrivePolicy: {
        maxReceiveCount: 3,
        deadLetterTargetArn: Match.anyValue(),
      },
    });
  });

  test('creates a Lambda function with the cluster ARN as an environment variable', () => {
    const { template } = synth();

    template.hasResourceProperties('AWS::Lambda::Function', {
      FunctionName: 'development-identifier-exchange-cdc',
      Runtime: 'nodejs24.x',
      Architectures: ['arm64'],
      Environment: {
        Variables: Match.objectLike({
          CLUSTER_ARN: ssmRef(template, CLUSTER_ARN_PARAM),
          POWERTOOLS_SERVICE_NAME: 'exchange-api',
        }),
      },
    });
  });

  test('wires the Lambda to the SQS queue with partial batch response enabled', () => {
    const { template } = synth();

    template.hasResourceProperties('AWS::Lambda::EventSourceMapping', {
      FunctionResponseTypes: ['ReportBatchItemFailures'],
      BatchSize: 10,
    });
  });
});
