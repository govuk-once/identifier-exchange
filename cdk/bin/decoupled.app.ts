import * as cdk from 'aws-cdk-lib';
import { ContextHelper, enviromentFromProcess } from '../lib/utils/context-helper.js';
import { BackupStack } from '../lib/stacks/backup.stack.js';
import { CdcStack } from '../lib/stacks/cdc.stack.js';
import { MonitoringStack } from '../lib/stacks/monitoring.stack.js';
import { PerformanceStack } from '../lib/stacks/performance.stack.js';
import { APP_NAME, cdkEnv, developerId, stackPropsFactory } from './app.const.js';

const app = new cdk.App();
ContextHelper.setAll(app, {
  environment: enviromentFromProcess(),
  appName: APP_NAME,
  developerId,
});

const stackProps = stackPropsFactory(cdkEnv);

// Decoupled stacks process tagged resources or conditionally deploy
new BackupStack(app, 'BackupStack', stackProps('backup-stack'));
new CdcStack(app, 'CdcStack', stackProps('cdc-stack'));
new MonitoringStack(app, 'MonitoringStack', stackProps('monitoring-stack'));
new PerformanceStack(app, 'PerformanceStack', stackProps('performance-stack'));

// Locally (`pnpm sam:streams`), the aspect points each Lambda at its source and
// the local services, and creates the CDC stream. Deploys never set SAM_LOCAL.
if (process.env['SAM_LOCAL'] === 'true') {
  const { SAMLocalAspect } = await import('@govuk-connect/dev/sam');
  cdk.Aspects.of(app).add(new SAMLocalAspect(app));
}
