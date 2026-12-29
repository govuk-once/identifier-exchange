import { Logger } from '@aws-lambda-powertools/logger';
import { Tracer } from '@aws-lambda-powertools/tracer';
import type { Context } from 'aws-lambda';
import {
  type DsqlClients,
  type RunInTransactionFn,
  runInTransaction,
  withRetry,
} from '../db/dsql-clients.js';
import { type TelemetryAdapter, createPowertoolsTelemetryAdapter } from './observability.js';

export type WithRetryFn = typeof withRetry;

/** Options common to all handler factories (createApiHandler, createSQSHandler, …). */
export interface BaseHandlerOptions<TClients = DsqlClients> {
  serviceName?: string;
  dsqlClients?: TClients;
  logger?: Logger;
  tracer?: Tracer;
  telemetry?: TelemetryAdapter;
}

/** Context injected into every handler invocation. */
export interface BaseHandlerContext<TClients = DsqlClients> {
  logger: Logger;
  telemetry: TelemetryAdapter;
  dsql: TClients;
  withRetry: WithRetryFn;
  runInTransaction: RunInTransactionFn;
  lambdaContext: Context;
}

/** Resolves module-scope dependencies from handler options. */
export const createHandlerDeps = <TClients = DsqlClients>(
  options: BaseHandlerOptions<TClients>,
) => {
  const serviceName =
    options.serviceName ?? process.env['POWERTOOLS_SERVICE_NAME'] ?? 'exchange-api';
  const logger = options.logger ?? new Logger({ serviceName });
  const tracer = options.tracer ?? new Tracer({ serviceName });
  const telemetry = options.telemetry ?? createPowertoolsTelemetryAdapter(tracer);
  const dsql = (options.dsqlClients ?? {}) as TClients;
  return { serviceName, logger, tracer, telemetry, dsql };
};

/** Builds the per-invocation context from module-scope deps and the Lambda context. */
export const buildHandlerContext = <TClients>(
  deps: { logger: Logger; telemetry: TelemetryAdapter; dsql: TClients },
  lambdaContext: Context,
): BaseHandlerContext<TClients> => ({
  ...deps,
  withRetry,
  runInTransaction,
  lambdaContext,
});
