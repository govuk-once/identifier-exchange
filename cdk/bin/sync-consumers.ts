/**
 * Copies the CONSUMERS variable of the GitHub environment to SSM, where
 * main.app.ts reads it. Runs before a deployment (see release.yml):
 *
 *   CONSUMERS='{...}' pnpm cdk:predeploy
 */
import * as cdk from 'aws-cdk-lib';
import { routes } from '../../src/routes/index.js';
import { syncConsumers } from '../lib/consumers/load-consumers.js';
import { ContextHelper, enviromentFromProcess } from '../lib/utils/context-helper.js';
import { SharedResources } from '../lib/utils/shared-resources.js';

// Only for the context that resource names are built from.
const app = new cdk.App();
ContextHelper.setAll(app, {
  environment: enviromentFromProcess(),
  appName: 'identifier-exchange',
});
const parameterName = SharedResources.consumersParameter(app);

const written = syncConsumers({
  json: process.env['CONSUMERS'],
  parameterName,
  operationIds: routes.map(({ operationId }) => operationId),
});
console.log(
  written ? `Updated ${parameterName}` : `CONSUMERS is not set: leaving ${parameterName} as it is`,
);
