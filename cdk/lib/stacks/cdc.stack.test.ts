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

  test('creates a Kinesis stream for CDC records', () => {
    const { template } = synth();

    template.hasResourceProperties('AWS::Kinesis::Stream', {
      Name: 'development-identifier-exchange-cdc',
      ShardCount: 1,
      RetentionPeriodHours: 7 * 24,
    });
  });

  test('creates an IAM role that DSQL can assume to write to the stream', () => {
    const { template } = synth();

    template.hasResourceProperties('AWS::IAM::Role', {
      RoleName: 'development-identifier-exchange-dsql-cdc',
      AssumeRolePolicyDocument: Match.objectLike({
        Statement: Match.arrayWith([
          Match.objectLike({
            Principal: { Service: 'dsql.amazonaws.com' },
            Action: 'sts:AssumeRole',
          }),
        ]),
      }),
    });
  });

  test('creates a failure queue for records that exhaust retries', () => {
    const { template } = synth();

    template.resourceCountIs('AWS::SQS::Queue', 1);
    template.hasResourceProperties('AWS::SQS::Queue', {
      QueueName: 'development-identifier-exchange-cdc-failures',
      MessageRetentionPeriod: 14 * 24 * 60 * 60,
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
          POWERTOOLS_SERVICE_NAME: 'identifier-events cdc',
        }),
      },
    });
  });

  test('wires the Lambda to the Kinesis stream with partial batch response enabled', () => {
    const { template } = synth();

    template.hasResourceProperties('AWS::Lambda::EventSourceMapping', {
      FunctionResponseTypes: ['ReportBatchItemFailures'],
      BatchSize: 100,
      BisectBatchOnFunctionError: true,
      MaximumRetryAttempts: 3,
      StartingPosition: 'LATEST',
    });
  });
});
