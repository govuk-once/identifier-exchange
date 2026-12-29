import type { Logger } from '@aws-lambda-powertools/logger';
import type { Tracer } from '@aws-lambda-powertools/tracer';
import type { Context, ScheduledEvent } from 'aws-lambda';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { type DsqlClients, runInTransaction, withRetry } from '../db/dsql-clients.js';
import {
  type ScheduledHandlerContext,
  createScheduledHandler,
} from './create-scheduled-handler.js';
import type { TelemetryAdapter } from './observability.js';

const lambdaContext = { awsRequestId: 'aws-request-1', functionName: 'fn' } as Context;
const scheduledEvent = { source: 'aws.events' } as unknown as ScheduledEvent;

const fakeLogger = () =>
  ({
    addContext: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  }) as unknown as Logger & Record<'addContext' | 'warn' | 'error', ReturnType<typeof vi.fn>>;

const fakeTelemetry = () =>
  ({
    setCorrelation: vi.fn(),
    recordError: vi.fn(),
  }) as TelemetryAdapter & Record<'setCorrelation' | 'recordError', ReturnType<typeof vi.fn>>;

const fakeTracer = () =>
  ({
    annotateColdStart: vi.fn(),
    addServiceNameAnnotation: vi.fn(),
  }) as unknown as Tracer &
    Record<'annotateColdStart' | 'addServiceNameAnnotation', ReturnType<typeof vi.fn>>;

let logger: ReturnType<typeof fakeLogger>;
let telemetry: ReturnType<typeof fakeTelemetry>;
let tracer: ReturnType<typeof fakeTracer>;

beforeEach(() => {
  logger = fakeLogger();
  telemetry = fakeTelemetry();
  tracer = fakeTracer();
});

const build = <TClients = DsqlClients>(
  fn: (event: ScheduledEvent, ctx: ScheduledHandlerContext<TClients>) => Promise<void>,
  options: { dsqlClients?: TClients } = {},
) =>
  createScheduledHandler<TClients>(fn, {
    serviceName: 'test-service',
    ...options,
    logger,
    tracer: tracer as unknown as Tracer,
    telemetry,
  });

describe('createScheduledHandler', () => {
  test('calls the handler fn with the event and context, and resolves', async () => {
    const fn = vi.fn(async () => {});
    const dsqlClients = { readClient: { query: vi.fn(), connect: vi.fn() } };
    const handler = build(fn, { dsqlClients });

    await handler(scheduledEvent, lambdaContext);

    const [event, ctx] = fn.mock.calls[0] as unknown as [ScheduledEvent, Record<string, unknown>];
    expect(event).toBe(scheduledEvent);
    expect(ctx).toMatchObject({
      logger,
      telemetry,
      dsql: dsqlClients,
      withRetry,
      runInTransaction,
      lambdaContext,
    });
  });

  test('calls logger.addContext, tracer.annotateColdStart, and tracer.addServiceNameAnnotation', async () => {
    await build(vi.fn(async () => {}))(scheduledEvent, lambdaContext);

    expect(logger.addContext).toHaveBeenCalledWith(lambdaContext);
    expect(tracer.annotateColdStart).toHaveBeenCalled();
    expect(tracer.addServiceNameAnnotation).toHaveBeenCalled();
  });

  test('resolves to undefined', async () => {
    await expect(
      build(vi.fn(async () => {}))(scheduledEvent, lambdaContext),
    ).resolves.toBeUndefined();
  });

  test('propagates errors thrown by the handler fn', async () => {
    const error = new Error('something went wrong');
    const fn = vi.fn(async () => {
      throw error;
    });

    await expect(build(fn)(scheduledEvent, lambdaContext)).rejects.toThrow('something went wrong');
  });
});
