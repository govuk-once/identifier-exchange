import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Pool } from 'pg';

// dev cucumber only forwards BASE_URL into the process env, not the full .env.
// Read TEST_DATABASE_URL from .env ourselves so it works without a manual export.
function loadTestDatabaseUrl(): string | undefined {
  if (process.env['TEST_DATABASE_URL']) return process.env['TEST_DATABASE_URL'];
  try {
    const env = readFileSync(join(process.cwd(), '.env'), 'utf8');
    return env.match(/^TEST_DATABASE_URL=(.+)$/m)?.[1];
  } catch {
    return undefined;
  }
}

/**
 * Direct connection to the test database for Cucumber step assertions.
 * Reads TEST_DATABASE_URL from the environment or .env.
 */
export const testDb = new Pool({
  connectionString: loadTestDatabaseUrl(),
});

let closed = false;
export async function closeTestDb(): Promise<void> {
  if (closed) return;
  closed = true;
  await testDb.end();
}
