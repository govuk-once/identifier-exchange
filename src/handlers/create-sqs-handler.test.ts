import type { Logger } from '@aws-lambda-powertools/logger';
import type { Tracer } from '@aws-lambda-powertools/tracer';
import type { Context, SQSEvent, SQSRecord } from 'aws-lambda';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { type DsqlClients, runInTransaction, withRetry } from '../db/dsql-clients.js';
import {
  type SqsHandlerContext,
  type SqsHandlerOptions,
  createSQSHandler,
} from './create-sqs-handler.js';
import type { TelemetryAdapter } from './observability.js';

const lambdaContext = { awsRequestId: 'aws-request-1', functionName: 'fn' } as Context;

const record = (body: unknown, messageId = 'msg-1'): SQSRecord =>
  ({
    messageId,
    body: JSON.stringify(body),
    eventSource: 'aws:sqs',
  }) as SQSRecord;

const sqsEvent = (...records: SQSRecord[]): SQSEvent => ({ Records: records });

const fakeLogger = () =>
  ({
    addContext: vi.fn(),
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  }) as unknown as Logger &
    Record<'addContext' | 'debug' | 'warn' | 'error', ReturnType<typeof vi.fn>>;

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

const build = <TBody = unknown, TClients = DsqlClients>(
  fn: (body: TBody, ctx: SqsHandlerContext<TClients>) => Promise<void>,
  options: SqsHandlerOptions<TBody, TClients> = {},
) =>
  createSQSHandler<TBody, TClients>(fn, {
    serviceName: 'test-service',
    ...options,
    logger,
    tracer: tracer as unknown as Tracer,
    telemetry,
  });

describe('createSQSHandler', () => {
  test('calls the handler fn with parsed body and context, and returns empty batchItemFailures', async () => {
    const fn = vi.fn(async () => {});
    const dsqlClients = { readClient: { query: vi.fn(), connect: vi.fn() } };
    const handler = build(fn, { dsqlClients });

    const result = await handler(sqsEvent(record({ id: 'abc' })), lambdaContext);

    expect(result).toEqual({ batchItemFailures: [] });
    const [body, ctx] = fn.mock.calls[0] as unknown as [unknown, Record<string, unknown>];
    expect(body).toEqual({ id: 'abc' });
    expect(ctx).toMatchObject({
      logger,
      telemetry,
      dsql: dsqlClients,
      withRetry,
      runInTransaction,
      lambdaContext,
    });
    expect(logger.addContext).toHaveBeenCalledWith(lambdaContext);
    expect(tracer.annotateColdStart).toHaveBeenCalled();
    expect(tracer.addServiceNameAnnotation).toHaveBeenCalled();
  });

  test('calls fn once per record and returns empty batchItemFailures when all succeed', async () => {
    const fn = vi.fn(async () => {});
    const handler = build(fn);

    const result = await handler(
      sqsEvent(record({ n: 1 }, 'a'), record({ n: 2 }, 'b')),
      lambdaContext,
    );

    expect(fn).toHaveBeenCalledTimes(2);
    expect(result.batchItemFailures).toHaveLength(0);
  });

  test('returns empty batchItemFailures for an empty batch', async () => {
    const result = await build(vi.fn(async () => {}))(sqsEvent(), lambdaContext);
    expect(result.batchItemFailures).toHaveLength(0);
  });

  test('adds the messageId to batchItemFailures when fn throws a non-batch-level error', async () => {
    const fn = vi.fn(async () => {}).mockRejectedValueOnce(new Error('row not found'));
    const result = await build(fn)(sqsEvent(record({}, 'msg-fail')), lambdaContext);

    expect(result.batchItemFailures).toEqual([{ itemIdentifier: 'msg-fail' }]);
  });

  test('routes failing records to batchItemFailures without stopping processing of later records', async () => {
    const fn = vi
      .fn(async () => {})
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('oops'))
      .mockResolvedValueOnce(undefined);

    const result = await build(fn)(
      sqsEvent(record({}, 'a'), record({}, 'b'), record({}, 'c')),
      lambdaContext,
    );

    expect(fn).toHaveBeenCalledTimes(3);
    expect(result.batchItemFailures).toEqual([{ itemIdentifier: 'b' }]);
  });

  test.each(['08000', '08003', '08006', '57P01'])(
    're-throws a DSQL connection error (%s) to fail the whole batch',
    async (code) => {
      const error = Object.assign(new Error('connection lost'), { code });
      const fn = vi.fn(async () => {
        throw error;
      });

      await expect(build(fn)(sqsEvent(record({})), lambdaContext)).rejects.toThrow(
        'connection lost',
      );
    },
  );

  test('uses a custom isBatchLevelError when provided', async () => {
    const isBatchLevelError = (err: unknown) => err instanceof Error && err.message === 'fatal';
    const fatal = new Error('fatal');
    const fn = vi.fn(async () => {
      throw fatal;
    });

    await expect(
      build(fn, { isBatchLevelError })(sqsEvent(record({})), lambdaContext),
    ).rejects.toThrow('fatal');
  });

  test('uses a custom parseBody when provided', async () => {
    const fn = vi.fn(async () => {});
    const parseBody = (raw: string) => ({ custom: raw.length });
    const handler = createSQSHandler(fn, {
      serviceName: 'test-service',
      logger,
      tracer: tracer as unknown as Tracer,
      telemetry,
      parseBody,
    });

    await handler(sqsEvent(record({ anything: true }, 'msg-1')), lambdaContext);

    expect((fn.mock.calls[0] as unknown as [unknown])[0]).toEqual({ custom: expect.any(Number) });
  });

  test('a non-batch-level error routes all records independently to batchItemFailures', async () => {
    const fn = vi.fn(async () => {}).mockRejectedValue(new Error('per-record fail'));
    const result = await build(fn)(sqsEvent(record({}, 'x'), record({}, 'y')), lambdaContext);

    expect(result.batchItemFailures).toEqual([{ itemIdentifier: 'x' }, { itemIdentifier: 'y' }]);
  });
});
