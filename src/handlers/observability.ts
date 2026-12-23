import type { Tracer } from '@aws-lambda-powertools/tracer';

export interface CorrelationIds {
  requestId: string;
  traceId?: string;
}

export interface TelemetryAdapter {
  /** Sets searchable correlation attributes on the active span/subsegment. */
  setCorrelation(ids: CorrelationIds, extra?: Record<string, string | number | boolean>): void;
  /** Records an unexpected error on the active span/subsegment. */
  recordError(error: unknown): void;
}

/**
 * Extracts the root X-Ray trace ID from `_X_AMZN_TRACE_ID` or falls back to a W3C
 * `traceparent` header if present. Kept here so that switching to shared telemetry,
 * requires changing this one file, not every handler.
 */
export const extractTraceId = (
  headers?: Record<string, string | undefined> | null,
): string | undefined => {
  const xRayHeader = process.env['_X_AMZN_TRACE_ID'];
  if (xRayHeader) {
    const rootPart = xRayHeader
      .split(';')
      .map((part) => part.trim())
      .find((part) => part.startsWith('Root='));
    if (rootPart) {
      return rootPart.slice('Root='.length);
    }
  }
  const traceparent =
    headers?.['traceparent'] ?? headers?.['Traceparent'] ?? headers?.['TRACEPARENT'];
  if (traceparent) {
    const parts = traceparent.split('-');
    if (parts.length >= 2 && parts[1]) {
      return parts[1];
    }
  }
  return undefined;
};

/**
 * Powertools Tracer adapter. When the team moves to `@opentelemetry/api` / ADOT,
 * swap this implementation — route handlers and handler wrappers stay unchanged.
 */
export const createPowertoolsTelemetryAdapter = (tracer: Tracer): TelemetryAdapter => ({
  setCorrelation(ids, extra = {}) {
    tracer.putAnnotation('requestId', ids.requestId);
    if (ids.traceId) {
      tracer.putAnnotation('traceId', ids.traceId);
    }
    for (const [key, value] of Object.entries(extra)) {
      tracer.putAnnotation(key, value);
    }
  },
  recordError(error) {
    if (error instanceof Error) {
      tracer.addErrorAsMetadata(error);
    }
  },
});
