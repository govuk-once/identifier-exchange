import { PgDialect } from 'drizzle-orm/pg-core';
import type { SQL } from 'drizzle-orm';
import { describe, expect, test } from 'vitest';
import type { MigrationDb } from '../migrator/types.js';
import { down, up } from './20261130160956_rename_domain_to_service.js';

const dialect = new PgDialect();

/** linked_identifiers' column names, with RENAME COLUMN emulated. */
class FakeColumns implements MigrationDb {
  readonly renames: string[] = [];
  /** Throws once, on this rename (1-based). */
  failOn = 0;

  constructor(readonly columns: string[]) {}

  async execute(query: SQL) {
    const { sql, params } = dialect.sqlToQuery(query);
    const match = /^ALTER TABLE "linked_identifiers" RENAME COLUMN "(\w+)" TO "(\w+)"$/.exec(sql);
    if (!match) {
      expect(sql).toContain('information_schema.columns');
      expect(params[0]).toBe('linked_identifiers');
      return { rows: this.columns.includes(params[1] as string) ? [{ '?column?': 1 }] : [] };
    }
    const [, from = '', to = ''] = match;
    if (this.renames.length + 1 === this.failOn) {
      this.failOn = 0;
      throw new Error('connection lost');
    }
    const index = this.columns.indexOf(from);
    if (index === -1) {
      throw new Error(`column "${from}" does not exist`);
    }
    this.columns[index] = to;
    this.renames.push(sql);
    return { rows: [] };
  }
}

const OLD = ['id', 'domain', 'domain_id', 'linked_domain', 'linked_domain_id', 'scope'];
const NEW = ['id', 'service', 'service_id', 'linked_service', 'linked_service_id', 'scope'];

describe('20261130160956_rename_domain_to_service', () => {
  test('up() renames the domain columns to service', async () => {
    const db = new FakeColumns([...OLD]);
    await up(db);

    expect(db.columns).toEqual(NEW);
  });

  test('down() restores the old names', async () => {
    const db = new FakeColumns([...NEW]);
    await down(db);

    expect(db.columns).toEqual(OLD);
  });

  test.each([
    ['up', up, OLD, NEW],
    ['down', down, NEW, OLD],
  ] as const)('%s() can be re-run after failing part-way', async (_name, run, before, after) => {
    const db = new FakeColumns([...before]);
    db.failOn = 3;

    await expect(run(db)).rejects.toThrow('connection lost');
    await run(db);

    expect(db.columns).toEqual(after);
    expect(db.renames).toHaveLength(4);
  });

  test('does nothing when the columns are already renamed', async () => {
    const db = new FakeColumns([...NEW]);
    await up(db);

    expect(db.renames).toEqual([]);
  });

  test('fails rather than skipping when neither column exists', async () => {
    await expect(up(new FakeColumns(['id']))).rejects.toThrow('column "domain" does not exist');
  });
});
