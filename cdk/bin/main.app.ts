import * as cdk from 'aws-cdk-lib';
import { ContextHelper, enviromentFromProcess } from '../lib/utils/context-helper.js';
import { NetworkSecurityStack } from '../lib/stacks/network-security.stack.js';
import { DataStack } from '../lib/stacks/data.stack.js';
import { ExchangeApiStack } from '../lib/stacks/exchange-api.stack.js';
import { DataMigratorStack } from '../lib/stacks/data-migrator-stack.js';
import { APP_NAME, cdkEnv, developerId, stackPropsFactory } from './app.const.js';

const environment = enviromentFromProcess();
process.env['ENVIRONMENT'] ??= environment;

// `dev sam:start ./cdk/bin/main.app.ts` runs this app locally (see the end of
// this file). Deploys never set SAM_LOCAL.
const samLocal = process.env['SAM_LOCAL'] === 'true';

const app = new cdk.App();
ContextHelper.setAll(app, {
  environment,
  appName: APP_NAME,
  developerId,
  // No consumers locally, so synth doesn't read their SSM parameter; an
  // explicit `-c consumers=...` still wins.
  consumers: samLocal ? ((app.node.tryGetContext('consumers') as string) ?? '{}') : undefined,
});

const stackProps = stackPropsFactory(cdkEnv);

// The network stack is shared by every deployment in the environment, so an
// isolated deployment neither deploys nor (on PR cleanup) destroys it; it
// reads the shared VPC and keys from SSM instead.
const network = new NetworkSecurityStack(app, 'NetworkSecurityStack', {
  env: cdkEnv,
  stackName: `${environment}-network-security-stack`,
});
const data = new DataStack(app, 'DataStack', stackProps('data-stack'));
const migrator = new DataMigratorStack(app, 'DataMigratorStack', stackProps('data-migrator-stack'));

const exchangeApi = new ExchangeApiStack(app, 'ExchangeApiStack', stackProps('exchange-api-stack'));

data.addStackDependency(network);
migrator.addStackDependency(data);
// Runs as the database roles DataMigratorStack owns.
exchangeApi.addStackDependency(migrator);

// Locally, the aspect points each Lambda at its source and the local services.
if (samLocal) {
  const { SAMLocalAspect } = await import('@govuk-connect/dev/sam');
  cdk.Aspects.of(app).add(new SAMLocalAspect(app));
}
