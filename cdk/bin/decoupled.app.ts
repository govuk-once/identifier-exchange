import * as cdk from 'aws-cdk-lib';
import { ContextHelper, enviromentFromProcess } from '../lib/utils/context-helper.js';
import { BackupStack } from '../lib/stacks/backup.stack.js';
import { CdcStack } from '../lib/stacks/cdc.stack.js';
import { MonitoringStack } from '../lib/stacks/monitoring.stack.js';
import { PerformanceStack } from '../lib/stacks/performance.stack.js';

const prNumber =
  process.env['GITHUB_EVENT_NAME']?.startsWith('pull_request') &&
  /^refs\/pull\/(\d+)\//.exec(process.env['GITHUB_REF'] ?? '')?.[1];
const developerId = process.env['DEVELOPER_ID'] || (prNumber ? `pr-${prNumber}` : undefined);

const app = new cdk.App();
ContextHelper.setAll(app, {
  environment: enviromentFromProcess(),
  appName: 'identifier-exchange',
  developerId,
});

const stackProps = (name: string): cdk.StackProps => ({
  ...(developerId && { stackName: `${developerId}-${name}` }),
});

// Decoupled stacks process tagged resources or conditionally deploy
new BackupStack(app, 'BackupStack', stackProps('backup-stack'));
new CdcStack(app, 'CdcStack', stackProps('cdc-stack'));
new MonitoringStack(app, 'MonitoringStack', stackProps('monitoring-stack'));
new PerformanceStack(app, 'PerformanceStack', stackProps('performance-stack'));
