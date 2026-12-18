/**
 * Copies the CONSUMERS variable of the GitHub environment to SSM, where
 * ExchangeApiStack reads it. Runs before a deployment (see release.yml):
 *
 *   CONSUMERS='{...}' pnpm cdk:predeploy
 */
import * as cdk from 'aws-cdk-lib';
import { requireEnvVars } from '../../src/handlers/require-env-vars.js';
import { routes } from '../../src/routes/index.js';
import { allowsAccountPrincipals, syncConsumers } from '../lib/consumers/load-consumers.js';
import { ContextHelper, enviromentFromProcess } from '../lib/utils/context-helper.js';
import { SharedResources } from '../lib/utils/shared-resources.js';

const { CONSUMERS } = requireEnvVars('CONSUMERS');

// Only for the context that resource names are built from.
const environment = enviromentFromProcess();
const app = new cdk.App();
ContextHelper.setAll(app, {
  environment,
  appName: 'identifier-exchange',
});
const parameterName = SharedResources.consumersParameter(app);

syncConsumers({
  json: CONSUMERS,
  parameterName,
  operationIds: routes.map(({ operationId }) => operationId),
  allowAccountPrincipals: allowsAccountPrincipals(environment),
});
console.log(`Updated ${parameterName}`);
