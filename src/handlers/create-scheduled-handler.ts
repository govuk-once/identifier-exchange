import type { Context, ScheduledEvent } from 'aws-lambda';
import { type DsqlClients } from '../db/dsql-clients.js';
import {
  type BaseHandlerContext,
  type BaseHandlerOptions,
  buildHandlerContext,
  createHandlerDeps,
} from './handler-context.js';

export type { BaseHandlerContext as ScheduledHandlerContext };

export const createScheduledHandler = <TClients = DsqlClients>(
  fn: (event: ScheduledEvent, context: BaseHandlerContext<TClients>) => Promise<void>,
  options: BaseHandlerOptions<TClients> = {},
): ((event: ScheduledEvent, context: Context) => Promise<void>) => {
  const { logger, tracer, telemetry, dsql } = createHandlerDeps(options);

  return async (event: ScheduledEvent, lambdaContext: Context): Promise<void> => {
    logger.addContext(lambdaContext);
    tracer.annotateColdStart();
    tracer.addServiceNameAnnotation();

    await fn(event, buildHandlerContext({ logger, telemetry, dsql }, lambdaContext));
  };
};
