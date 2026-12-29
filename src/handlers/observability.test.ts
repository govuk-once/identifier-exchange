import type { Tracer } from '@aws-lambda-powertools/tracer';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { createPowertoolsTelemetryAdapter, extractTraceId } from './observability.js';

describe('extractTraceId', () => {
  const originalEnv = process.env['_X_AMZN_TRACE_ID'];

  beforeEach(() => {
    delete process.env['_X_AMZN_TRACE_ID'];
  });

  afterEach(() => {
    if (originalEnv === undefined) {
      delete process.env['_X_AMZN_TRACE_ID'];
    } else {
      process.env['_X_AMZN_TRACE_ID'] = originalEnv;
    }
  });

  describe('X-Ray env var', () => {
    test('returns the root segment from a well-formed X-Ray trace header', () => {
      process.env['_X_AMZN_TRACE_ID'] = 'Root=1-abc-def;Parent=xyz;Sampled=1';
      expect(extractTraceId()).toBe('1-abc-def');
    });

    test('handles whitespace around segments', () => {
      process.env['_X_AMZN_TRACE_ID'] = 'Root=1-abc-def ; Parent=xyz ; Sampled=1';
      expect(extractTraceId()).toBe('1-abc-def');
    });

    test('falls through to headers when the env var has no Root= segment', () => {
      process.env['_X_AMZN_TRACE_ID'] = 'Parent=xyz;Sampled=1';
      expect(extractTraceId({ traceparent: '00-traceid-spanid-01' })).toBe('traceid');
    });

    test('prefers the X-Ray env var over a traceparent header when both are present', () => {
      process.env['_X_AMZN_TRACE_ID'] = 'Root=1-xray-id;Parent=xyz;Sampled=1';
      expect(extractTraceId({ traceparent: '00-otel-id-spanid-01' })).toBe('1-xray-id');
    });
  });

  describe('W3C traceparent header fallback', () => {
    test('extracts the trace ID from a lowercase traceparent header', () => {
      expect(extractTraceId({ traceparent: '00-traceid-spanid-01' })).toBe('traceid');
    });

    test('extracts the trace ID from a Traceparent header (title case)', () => {
      expect(extractTraceId({ Traceparent: '00-traceid-spanid-01' })).toBe('traceid');
    });

    test('extracts the trace ID from a TRACEPARENT header (upper case)', () => {
      expect(extractTraceId({ TRACEPARENT: '00-traceid-spanid-01' })).toBe('traceid');
    });

    test('returns undefined for a malformed traceparent with fewer than 2 segments', () => {
      expect(extractTraceId({ traceparent: '00' })).toBeUndefined();
    });

    test('returns undefined for a traceparent with an empty trace ID segment', () => {
      expect(extractTraceId({ traceparent: '00--spanid-01' })).toBeUndefined();
    });
  });

  describe('no trace context', () => {
    test('returns undefined when headers are null', () => {
      expect(extractTraceId(null)).toBeUndefined();
    });

    test('returns undefined when headers are undefined', () => {
      expect(extractTraceId(undefined)).toBeUndefined();
    });

    test('returns undefined when headers are empty', () => {
      expect(extractTraceId({})).toBeUndefined();
    });

    test('returns undefined when called with no arguments', () => {
      expect(extractTraceId()).toBeUndefined();
    });
  });
});

describe('createPowertoolsTelemetryAdapter', () => {
  const fakeTracer = () =>
    ({
      putAnnotation: vi.fn(),
      addErrorAsMetadata: vi.fn(),
    }) as unknown as Tracer &
      Record<'putAnnotation' | 'addErrorAsMetadata', ReturnType<typeof vi.fn>>;

  describe('setCorrelation', () => {
    test('annotates requestId and traceId when both are present', () => {
      const tracer = fakeTracer();
      const adapter = createPowertoolsTelemetryAdapter(tracer);

      adapter.setCorrelation({ requestId: 'req-1', traceId: '1-abc-def' });

      expect(tracer.putAnnotation).toHaveBeenCalledWith('requestId', 'req-1');
      expect(tracer.putAnnotation).toHaveBeenCalledWith('traceId', '1-abc-def');
    });

    test('annotates only requestId when traceId is absent', () => {
      const tracer = fakeTracer();
      const adapter = createPowertoolsTelemetryAdapter(tracer);

      adapter.setCorrelation({ requestId: 'req-1' });

      expect(tracer.putAnnotation).toHaveBeenCalledWith('requestId', 'req-1');
      expect(tracer.putAnnotation).not.toHaveBeenCalledWith('traceId', expect.anything());
    });

    test('annotates extra attributes alongside correlation ids', () => {
      const tracer = fakeTracer();
      const adapter = createPowertoolsTelemetryAdapter(tracer);

      adapter.setCorrelation({ requestId: 'req-1' }, { httpMethod: 'POST', routePath: '/link' });

      expect(tracer.putAnnotation).toHaveBeenCalledWith('httpMethod', 'POST');
      expect(tracer.putAnnotation).toHaveBeenCalledWith('routePath', '/link');
    });

    test('does not call putAnnotation for extra attributes when none are given', () => {
      const tracer = fakeTracer();
      const adapter = createPowertoolsTelemetryAdapter(tracer);

      adapter.setCorrelation({ requestId: 'req-1' });

      expect(tracer.putAnnotation).toHaveBeenCalledTimes(1);
    });
  });

  describe('recordError', () => {
    test('calls addErrorAsMetadata for an Error instance', () => {
      const tracer = fakeTracer();
      const adapter = createPowertoolsTelemetryAdapter(tracer);
      const error = new Error('something went wrong');

      adapter.recordError(error);

      expect(tracer.addErrorAsMetadata).toHaveBeenCalledWith(error);
    });

    test('does not call addErrorAsMetadata for a non-Error value', () => {
      const tracer = fakeTracer();
      const adapter = createPowertoolsTelemetryAdapter(tracer);

      adapter.recordError('a string error');
      adapter.recordError(null);
      adapter.recordError({ message: 'object error' });

      expect(tracer.addErrorAsMetadata).not.toHaveBeenCalled();
    });
  });
});
