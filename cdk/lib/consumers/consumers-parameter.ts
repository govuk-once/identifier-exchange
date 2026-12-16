import { execFileSync } from 'node:child_process';

/** Runs the AWS CLI and returns its stdout. Throws if it fails. */
export type AwsCli = (args: readonly string[]) => string;

/** GitHub's runners have the AWS CLI, so this needs no SDK dependency. */
const awsCli: AwsCli = (args) => {
  try {
    return execFileSync('aws', [...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (error) {
    // Not the cause: it includes the whole command, and so the consumers.
    const { stderr, code } = error as { stderr?: string; code?: string };
    throw new Error(`aws ${args.slice(0, 2).join(' ')} failed: ${stderr?.trim() || code}`, {
      cause: error,
    });
  }
};

/** The parameter's value, or undefined if it does not exist. */
export const readConsumersParameter = (
  parameterName: string,
  aws: AwsCli = awsCli,
): string | undefined => {
  try {
    const output = aws(['ssm', 'get-parameter', '--name', parameterName, '--output', 'json']);
    return (JSON.parse(output) as { Parameter: { Value: string } }).Parameter.Value;
  } catch (error) {
    // Anything else (say, AccessDenied) must not look like "no consumers".
    if (error instanceof Error && error.message.includes('ParameterNotFound')) {
      return undefined;
    }
    throw error;
  }
};

export const writeConsumersParameter = (
  parameterName: string,
  value: string,
  aws: AwsCli = awsCli,
): void => {
  aws([
    'ssm',
    'put-parameter',
    '--name',
    parameterName,
    '--value',
    value,
    '--type',
    'String',
    // Standard parameters hold 4 KB; this moves to Advanced (8 KB) if needed.
    '--tier',
    'Intelligent-Tiering',
    '--overwrite',
  ]);
};
