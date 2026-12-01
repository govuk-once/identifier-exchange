import type * as cdk from 'aws-cdk-lib';

export const APP_NAME = 'identifier-exchange';

const prNumber =
  process.env['GITHUB_EVENT_NAME']?.startsWith('pull_request') &&
  /^refs\/pull\/(\d+)\//.exec(process.env['GITHUB_REF'] ?? '')?.[1];

export const developerId = process.env['DEVELOPER_ID'] || (prNumber ? `pr-${prNumber}` : undefined);

export const cdkEnv: cdk.Environment = {
  ...(process.env['CDK_DEFAULT_ACCOUNT'] ? { account: process.env['CDK_DEFAULT_ACCOUNT'] } : {}),
  ...(process.env['AWS_DEFAULT_REGION'] ? { region: process.env['AWS_DEFAULT_REGION'] } : {}),
};

/**
 * Returns a stackProps function for a given CDK environment.
 */
export const stackPropsFactory =
  (env?: cdk.Environment) =>
  (name: string): cdk.StackProps => ({
    ...(env ? { env } : {}),
    ...(developerId && { stackName: `${developerId}-${name}` }),
  });
