import type { Construct } from 'constructs';
import { GDSEnv } from '@govuk-connect/dev';
import { ContextHelper } from '../utils/context-helper.js';
import { SharedResources } from '../utils/shared-resources.js';
import { type Consumers, parseConsumers } from './consumer-config.js';
import { readConsumersParameter, writeConsumersParameter } from './consumers-parameter.js';

export interface SyncConsumersOptions {
  /** The CONSUMERS variable from the GitHub environment. */
  json: string;
  parameterName: string;
  operationIds: readonly string[];
  /** See ParseConsumersOptions: true only for development. */
  allowAccountPrincipals?: boolean;
  write?: typeof writeConsumersParameter;
}

/** Copies the GitHub variable to SSM. Throws, writing nothing, if it is invalid. */
export const syncConsumers = ({
  json,
  parameterName,
  operationIds,
  allowAccountPrincipals = false,
  write = writeConsumersParameter,
}: SyncConsumersOptions): void => {
  write(
    parameterName,
    JSON.stringify(parseConsumers(json, operationIds, { allowAccountPrincipals })),
  );
};

/**
 * Development trusts whole consumer accounts, whose pull requests each deploy
 * their own roles (see ParseConsumersOptions); everywhere else, named roles.
 */
export const allowsAccountPrincipals = (environment: string): boolean =>
  environment === GDSEnv.DEVELOPMENT;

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
  const options = {
    allowAccountPrincipals: allowsAccountPrincipals(ContextHelper.get(scope, 'environment')),
  };
  const json = ContextHelper.get(scope, 'consumers', false);
  if (json !== undefined) {
    return parseConsumers(json, operationIds, options);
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
  // Checked again: SSM may hold a value synced for another environment.
  return parseConsumers(stored, operationIds, options);
};
