import * as path from 'node:path';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import type * as nodejs from 'aws-cdk-lib/aws-lambda-nodejs';
import { REPO_ROOT } from './path.utils.js';

/**
 * Base props shared by every Lambda in this project.
 */
export const standardNodejsFunctionProps = (
  entry: string,
  isProd: boolean,
): nodejs.NodejsFunctionProps => ({
  entry: path.join(REPO_ROOT, entry),
  projectRoot: REPO_ROOT,
  depsLockFilePath: path.join(REPO_ROOT, 'pnpm-lock.yaml'),
  runtime: lambda.Runtime.NODEJS_24_X,
  architecture: lambda.Architecture.ARM_64,
  memorySize: 512,
  tracing: lambda.Tracing.ACTIVE,
  loggingFormat: lambda.LoggingFormat.JSON,
  applicationLogLevelV2: isProd
    ? lambda.ApplicationLogLevel.INFO
    : lambda.ApplicationLogLevel.DEBUG,
  systemLogLevelV2: lambda.SystemLogLevel.WARN,
  bundling: {
    externalModules: ['pg-native'],
    minify: true,
    sourceMap: true,
  },
  environment: {
    NODE_OPTIONS: '--enable-source-maps',
  },
});
