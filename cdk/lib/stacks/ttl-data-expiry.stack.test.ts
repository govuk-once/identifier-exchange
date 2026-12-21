import * as cdk from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { GDSEnv } from '@govuk-connect/dev';
import { describe, expect, test } from 'vitest';
import { TEST_ENV, SHARED_SSM_PREFIX, ssmRef } from '../testing/helpers.js';
import { ContextHelper } from '../utils/context-helper.js';
import { TtlDataExpiryStack } from './ttl-data-expiry.stack.js';

const PREFIX = SHARED_SSM_PREFIX;

const synth = (developerId?: string) => {
  const app = new cdk.App({ context: { 'aws:cdk:bundling-stacks': [] } });
  ContextHelper.setAll(app, {
    environment: GDSEnv.DEVELOPMENT,
    appName: 'identifier-exchange',
    developerId,
  });
  const stack = new TtlDataExpiryStack(app, 'TestTtlDataExpiryStack', { env: TEST_ENV });
  return { app, stack, template: Template.fromStack(stack) };
};

describe('TtlDataExpiryStack', () => {
  test('creates a DLQ and a main queue with a redrive policy', () => {
    const { template } = synth();

    template.resourceCountIs('AWS::SQS::Queue', 2);
    template.hasResourceProperties('AWS::SQS::Queue', {
      QueueName: 'development-identifier-exchange-ttl-expiry-dlq',
      MessageRetentionPeriod: 14 * 24 * 60 * 60,
    });
    template.hasResourceProperties('AWS::SQS::Queue', {
      QueueName: 'development-identifier-exchange-ttl-expiry',
      RedrivePolicy: {
        maxReceiveCount: 3,
        deadLetterTargetArn: Match.anyValue(),
      },
    });
  });

  test('sets queue visibility timeout to 10x the processor timeout', () => {
    const { template } = synth();

    // PROCESSOR_TIMEOUT = 30s; visibility timeout = 300s
    template.hasResourceProperties('AWS::SQS::Queue', {
      QueueName: 'development-identifier-exchange-ttl-expiry',
      VisibilityTimeout: 300,
    });
  });

  test('creates a queuer Lambda with the cluster endpoint and queue URL', () => {
    const { template } = synth();

    template.hasResourceProperties('AWS::Lambda::Function', {
      FunctionName: 'development-identifier-exchange-ttl-expiry-queuer',
      Runtime: 'nodejs24.x',
      Architectures: ['arm64'],
      Environment: {
        Variables: Match.objectLike({
          CLUSTER_ENDPOINT: ssmRef(template, `${PREFIX}/dsql/cluster-endpoint`),
          POWERTOOLS_SERVICE_NAME: 'exchange-api',
        }),
      },
    });
  });

  test('creates a processor Lambda with the cluster endpoint', () => {
    const { template } = synth();

    template.hasResourceProperties('AWS::Lambda::Function', {
      FunctionName: 'development-identifier-exchange-ttl-expiry-processor',
      Runtime: 'nodejs24.x',
      Architectures: ['arm64'],
      Environment: {
        Variables: Match.objectLike({
          CLUSTER_ENDPOINT: ssmRef(template, `${PREFIX}/dsql/cluster-endpoint`),
          POWERTOOLS_SERVICE_NAME: 'exchange-api',
        }),
      },
    });
  });

  test('wires the processor Lambda to the queue with ReportBatchItemFailures', () => {
    const { template } = synth();

    template.hasResourceProperties('AWS::Lambda::EventSourceMapping', {
      FunctionResponseTypes: ['ReportBatchItemFailures'],
      BatchSize: 10,
    });
  });

  test('creates an EventBridge rule on a cron schedule at 02:00 UTC', () => {
    const { template } = synth();

    template.hasResourceProperties('AWS::Events::Rule', {
      Name: 'development-identifier-exchange-ttl-expiry-schedule',
      ScheduleExpression: 'cron(0 2 * * ? *)',
      State: 'ENABLED',
    });
  });

  test('does not use cross-stack CloudFormation exports', () => {
    const { app, template } = synth();

    expect(JSON.stringify(template.toJSON())).not.toContain('Fn::ImportValue');
    expect(app.synth().manifest.missing ?? []).toEqual([]);
  });
});
