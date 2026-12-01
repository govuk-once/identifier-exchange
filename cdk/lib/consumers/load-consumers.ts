import { type Consumers, parseConsumers } from './consumer-config.js';
import { readConsumersParameter, writeConsumersParameter } from './consumers-parameter.js';

export interface SyncConsumersOptions {
  /** The CONSUMERS variable from the GitHub environment. */
  json: string | undefined;
  parameterName: string;
  operationIds: readonly string[];
  write?: typeof writeConsumersParameter;
}

/**
 * Copies the GitHub variable to SSM, if it is set and valid. Returns whether
 * it wrote anything: an unset variable (GitHub expands it to '') leaves the
 * parameter alone, so it cannot remove anyone's access.
 */
export const syncConsumers = ({
  json,
  parameterName,
  operationIds,
  write = writeConsumersParameter,
}: SyncConsumersOptions): boolean => {
  if (!json?.trim()) {
    return false;
  }
  write(parameterName, JSON.stringify(parseConsumers(json, operationIds)));
  return true;
};

export interface LoadConsumersOptions {
  /** Used instead of SSM if set, so the app can be synthesized without AWS. */
  json: string | undefined;
  parameterName: string;
  operationIds: readonly string[];
  /** An isolated (PR or developer) deployment, which has no consumers by default. */
  isolated: boolean;
  read?: typeof readConsumersParameter;
}

/**
 * The consumers to deploy. Read while synthesizing rather than by
 * CloudFormation, because they decide which resources exist.
 */
export const loadConsumers = ({
  json,
  parameterName,
  operationIds,
  isolated,
  read = readConsumersParameter,
}: LoadConsumersOptions): Consumers => {
  if (json?.trim()) {
    return parseConsumers(json, operationIds);
  }
  // Unreviewed code must not expose itself to the environment's consumers.
  if (isolated) {
    return {};
  }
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
