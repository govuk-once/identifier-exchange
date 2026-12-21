import { Logger } from '@aws-lambda-powertools/logger';
import { drizzle } from '@aws/aurora-dsql-drizzle';
import { Pool } from 'pg';
import { migrations } from '../migrations/index.js';
import { dsqlExecutor } from './dsql-executor.js';
import { MigrationRunner } from './runner.js';
import type { MigrationReport, MigrationRequest } from './types.js';

const logger = new Logger({ serviceName: 'data-migrator' });

/**
 * The DSQL connection. Deployed: IAM-token auth over verified TLS, via the DSQL
 * connector. Under `dev sam:start`, DSQL_LOCAL_ENDPOINT names the local emulator,
 * which takes any password over plain TCP and has a self-signed certificate the
 * connector would refuse - so it gets an ordinary pg pool instead.
 */
const connect = () => {
  const local = process.env['DSQL_LOCAL_ENDPOINT'];
  if (local) {
    return drizzle({
      client: new Pool({
        host: local,
        port: 5432,
        database: 'postgres',
        user: 'admin',
        password: 'local', // pragma: allowlist secret
        ssl: false,
        max: 1,
      }),
    });
  }

  const host = process.env['CLUSTER_ENDPOINT'];
  if (!host) {
    throw new Error('CLUSTER_ENDPOINT is not set');
  }
  return drizzle({ connection: { host, user: 'admin', max: 1 } });
};

export const handler = async (event: MigrationRequest | null = {}): Promise<MigrationReport> => {
  const db = connect();
  type DsqlQuery = Parameters<typeof db.execute>[0];
  const executor = dsqlExecutor({
    execute: (query) => db.execute(query as unknown as DsqlQuery),
  });
  try {
    const runner = new MigrationRunner(executor, migrations, (message) => logger.info(message));
    const report = await runner.run(event ?? {});
    logger.info('Migrations finished', { report });
    return report;
  } catch (error) {
    logger.error('Migrations failed', { error });
    throw new Error(describeErrorChain(error), { cause: error });
  } finally {
    await db.$client.end();
  }
};

/**
 * One line per error in the `cause` chain, including the Postgres SQLSTATE
 * and Node error code (e.g. ENOTFOUND, ETIMEDOUT) where present.
 */
/** Readable text for any thrown value, without `[object Object]`. */
const formatValue = (value: unknown): string => {
  if (value instanceof Error) return `${value.name}: ${value.message}`;
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') {
    return value.toString();
  }
  return JSON.stringify(value) ?? typeof value;
};

export const describeErrorChain = (error: unknown): string => {
  const lines: string[] = [];
  const seen = new Set<unknown>();
  for (let current: unknown = error; current && !seen.has(current);) {
    seen.add(current);
    if (current instanceof Error) {
      const code = (current as { code?: unknown }).code;
      const message = current.message.replace(/\s+/g, ' ').trim();
      lines.push(`${current.name}${code ? ` [${formatValue(code)}]` : ''}: ${message}`);
      // Node reports a failed connect to several addresses as an AggregateError.
      if (current instanceof AggregateError) {
        lines.push(...current.errors.map((e: unknown) => `  - ${formatValue(e)}`));
      }
      current = current.cause;
    } else {
      lines.push(formatValue(current));
      break;
    }
  }
  return lines.map((line, i) => (i === 0 ? line : `caused by ${line}`)).join('\n');
};
