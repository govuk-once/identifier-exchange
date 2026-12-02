import type { Construct } from 'constructs';
import { ContextHelper } from '../utils/context-helper.js';
import { SharedResources } from '../utils/shared-resources.js';
import { type Consumers, parseConsumers } from './consumer-config.js';
import { readConsumersParameter, writeConsumersParameter } from './consumers-parameter.js';

export interface SyncConsumersOptions {
  /** The CONSUMERS variable from the GitHub environment. */
  json: string;
  parameterName: string;
  operationIds: readonly string[];
  write?: typeof writeConsumersParameter;
}

/** Copies the GitHub variable to SSM. Throws, writing nothing, if it is invalid. */
export const syncConsumers = ({
  json,
  parameterName,
  operationIds,
  write = writeConsumersParameter,
}: SyncConsumersOptions): void => {
  write(parameterName, JSON.stringify(parseConsumers(json, operationIds)));
};

/**
 * The consumers to deploy: from `consumers` context if set, otherwise SSM. Read
 * while synthesizing rather than by CloudFormation, because they decide which
 * resources exist.
 */
export const loadConsumers = (
  scope: Construct,
  operationIds: readonly string[],
  read = readConsumersParameter,
): Consumers => {
  const json = ContextHelper.get(scope, 'consumers', false);
  if (json !== undefined) {
    return parseConsumers(json, operationIds);
  }
  // Unreviewed code must not expose itself to the environment's consumers.
  if (ContextHelper.get(scope, 'developerId', false)) {
    return {};
  }
  const parameterName = SharedResources.consumersParameter(scope);
  const stored = read(parameterName);
  if (stored === undefined) {
    // Deploying without it would delete every consumer's access.
    throw new Error(
      `SSM parameter ${parameterName} does not exist. Set CONSUMERS in the GitHub environment ` +
        `({} for no consumers) and run "pnpm cdk:predeploy".`,
    );
  }
  return parseConsumers(stored, operationIds);
};
