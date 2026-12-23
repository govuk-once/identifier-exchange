import { Logger } from '@aws-lambda-powertools/logger';
import { Tracer } from '@aws-lambda-powertools/tracer';
import type { Context } from 'aws-lambda';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { runInTransaction, withRetry } from '../db/dsql-clients.js';
import { buildHandlerContext, createHandlerDeps } from './handler-context.js';
import type { TelemetryAdapter } from './observability.js';

const lambdaContext = { awsRequestId: 'aws-1', functionName: 'fn' } as Context;

const fakeTelemetry = (): TelemetryAdapter => ({
  setCorrelation: vi.fn(),
  recordError: vi.fn(),
});

describe('createHandlerDeps', () => {
  describe('serviceName resolution', () => {
    const originalEnv = process.env['POWERTOOLS_SERVICE_NAME'];

    beforeEach(() => {
      delete process.env['POWERTOOLS_SERVICE_NAME'];
    });

    afterEach(() => {
      if (originalEnv === undefined) {
        delete process.env['POWERTOOLS_SERVICE_NAME'];
      } else {
        process.env['POWERTOOLS_SERVICE_NAME'] = originalEnv;
      }
    });

    test('uses the serviceName option when provided', () => {
      const { serviceName } = createHandlerDeps({ serviceName: 'my-service' });
      expect(serviceName).toBe('my-service');
    });

    test('falls back to POWERTOOLS_SERVICE_NAME env var when no option is given', () => {
      process.env['POWERTOOLS_SERVICE_NAME'] = 'env-service';
      const { serviceName } = createHandlerDeps({});
      expect(serviceName).toBe('env-service');
    });

    test('falls back to exchange-api when neither option nor env var is set', () => {
      const { serviceName } = createHandlerDeps({});
      expect(serviceName).toBe('exchange-api');
    });

    test('option takes precedence over env var', () => {
      process.env['POWERTOOLS_SERVICE_NAME'] = 'env-service';
      const { serviceName } = createHandlerDeps({ serviceName: 'option-service' });
      expect(serviceName).toBe('option-service');
    });
  });

  describe('dependency injection', () => {
    test('passes through an injected logger', () => {
      const logger = new Logger({ serviceName: 'test' });
      const { logger: resolved } = createHandlerDeps({ logger });
      expect(resolved).toBe(logger);
    });

    test('passes through an injected tracer', () => {
      const tracer = new Tracer({ serviceName: 'test' });
      const { tracer: resolved } = createHandlerDeps({ tracer });
      expect(resolved).toBe(tracer);
    });

    test('passes through an injected telemetry adapter', () => {
      const telemetry = fakeTelemetry();
      const { telemetry: resolved } = createHandlerDeps({ telemetry });
      expect(resolved).toBe(telemetry);
    });

    test('creates a Logger when none is injected', () => {
      const { logger } = createHandlerDeps({});
      expect(logger).toBeInstanceOf(Logger);
    });

    test('creates a Tracer when none is injected', () => {
      const { tracer } = createHandlerDeps({});
      expect(tracer).toBeInstanceOf(Tracer);
    });

    test('derives a telemetry adapter from the tracer when none is injected', () => {
      const tracer = new Tracer({ serviceName: 'test' });
      const { telemetry } = createHandlerDeps({ tracer });
      // The derived adapter is not the same object as the injected telemetry
      expect(telemetry).toBeDefined();
      expect(typeof telemetry.setCorrelation).toBe('function');
      expect(typeof telemetry.recordError).toBe('function');
    });

    test('injected telemetry takes precedence over the tracer-derived adapter', () => {
      const telemetry = fakeTelemetry();
      const tracer = new Tracer({ serviceName: 'test' });
      const { telemetry: resolved } = createHandlerDeps({ tracer, telemetry });
      expect(resolved).toBe(telemetry);
    });

    test('passes through injected dsqlClients', () => {
      const dsqlClients = { readClient: { query: vi.fn() } };
      const { dsql } = createHandlerDeps({ dsqlClients });
      expect(dsql).toBe(dsqlClients);
    });

    test('defaults dsql to an empty object when no clients are provided', () => {
      const { dsql } = createHandlerDeps({});
      expect(dsql).toEqual({});
    });
  });
});

describe('buildHandlerContext', () => {
  test('spreads all deps and lambdaContext onto the returned context', () => {
    const logger = new Logger({ serviceName: 'test' });
    const telemetry = fakeTelemetry();
    const dsql = { readClient: { query: vi.fn() } };

    const ctx = buildHandlerContext({ logger, telemetry, dsql }, lambdaContext);

    expect(ctx.logger).toBe(logger);
    expect(ctx.telemetry).toBe(telemetry);
    expect(ctx.dsql).toBe(dsql);
    expect(ctx.lambdaContext).toBe(lambdaContext);
  });

  test('wires in withRetry and runInTransaction', () => {
    const ctx = buildHandlerContext(
      { logger: new Logger({ serviceName: 'test' }), telemetry: fakeTelemetry(), dsql: {} },
      lambdaContext,
    );

    expect(ctx.withRetry).toBe(withRetry);
    expect(ctx.runInTransaction).toBe(runInTransaction);
  });
});
