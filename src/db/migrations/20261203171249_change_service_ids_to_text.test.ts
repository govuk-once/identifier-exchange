import { PgDialect } from 'drizzle-orm/pg-core';
import type { SQL } from 'drizzle-orm';
import { describe, expect, test } from 'vitest';
import type { MigrationDb } from '../migrator/types.js';
import {
  COPY_BATCH_SIZE,
  REBUILD_TABLE_NAME,
  down,
  up,
} from './20261203171249_change_service_ids_to_text.js';

const dialect = new PgDialect();

const LINKED = 'linked_identifiers';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface Table {
  type: 'uuid' | 'text';
  /** service_id of each row, by id. */
  rows: Map<string, string>;
}

/**
 * The linked_identifiers table and its rebuild copy, with each statement the
 * migration sends emulated just far enough to follow its state.
 */
class FakeTables implements MigrationDb {
  readonly tables = new Map<string, Table>();
  readonly indexes = new Set<string>();
  readonly statements: string[] = [];
  /** Throws once, on this statement (1-based). */
  failOn = 0;

  async execute(query: SQL) {
    const { sql, params } = dialect.sqlToQuery(query);
    const text = sql.replace(/\s+/g, ' ').trim();

    if (text.startsWith('SELECT data_type FROM information_schema.columns')) {
      const table = this.tables.get(params[0] as string);
      return { rows: table ? [{ data_type: table.type }] : [] };
    }

    this.statements.push(text);
    if (this.statements.length === this.failOn) {
      this.failOn = 0;
      throw new Error('connection lost');
    }

    let match: RegExpExecArray | null;
    if ((match = /^CREATE TABLE IF NOT EXISTS "(\w+)" .* service_id (\w+) NOT NULL/.exec(text))) {
      const [, name = '', type = ''] = match;
      if (!this.tables.has(name)) {
        this.tables.set(name, { type: type.toLowerCase() as Table['type'], rows: new Map() });
      }
      return { rows: [] };
    }
    if (text.startsWith(`INSERT INTO "${REBUILD_TABLE_NAME}"`)) {
      const from = this.table(LINKED);
      const to = this.table(REBUILD_TABLE_NAME);
      const batch = [...from.rows].filter(([id]) => !to.rows.has(id)).slice(0, COPY_BATCH_SIZE);
      for (const [_id, serviceId] of batch) {
        if (to.type === 'uuid' && !UUID.test(serviceId)) {
          throw new Error(`invalid input syntax for type uuid: "${serviceId}"`);
        }
      }
      for (const [id, serviceId] of batch) to.rows.set(id, serviceId);
      return { rows: batch.map(([id]) => ({ id })) };
    }
    if ((match = /^DROP INDEX IF EXISTS "(\w+)"$/.exec(text))) {
      this.indexes.delete(match[1] ?? '');
      return { rows: [] };
    }
    if ((match = /^DROP TABLE IF EXISTS "(\w+)"$/.exec(text))) {
      this.tables.delete(match[1] ?? '');
      return { rows: [] };
    }
    if (text === `ALTER TABLE "${REBUILD_TABLE_NAME}" RENAME TO "${LINKED}"`) {
      if (this.tables.has(LINKED)) throw new Error(`relation "${LINKED}" already exists`);
      this.tables.set(LINKED, this.table(REBUILD_TABLE_NAME));
      this.tables.delete(REBUILD_TABLE_NAME);
      return { rows: [] };
    }
    if ((match = /^CREATE (?:UNIQUE )?INDEX ASYNC IF NOT EXISTS (\w+) ON "(\w+)"/.exec(text))) {
      this.table(match[2] ?? '');
      this.indexes.add(match[1] ?? '');
      return { rows: [] };
    }
    if (text.startsWith('GRANT')) {
      return { rows: [] };
    }
    throw new Error(`unexpected statement: ${text}`);
  }

  private table(name: string): Table {
    const table = this.tables.get(name);
    if (!table) throw new Error(`relation "${name}" does not exist`);
    return table;
  }
}

const INDEXES = [
  'idx_linked_identifiers_anchor',
  'idx_linked_identifiers_unique_link',
  'idx_linked_identifiers_idx_id',
];

const uuid = (n: number) => `00000000-0000-4000-8000-${n.toString().padStart(12, '0')}`;

/** linked_identifiers with `count` rows, as the earlier migrations leave it. */
const withTable = (type: Table['type'], count: number, serviceId = uuid) => {
  const db = new FakeTables();
  db.tables.set(LINKED, {
    type,
    rows: new Map(Array.from({ length: count }, (_, n) => [uuid(n), serviceId(n)])),
  });
  for (const index of INDEXES) db.indexes.add(index);
  return db;
};

describe('20261203171249_change_service_ids_to_text', () => {
  test('up() rebuilds the table with TEXT service ids, keeping every row', async () => {
    const count = COPY_BATCH_SIZE * 2 + 1;
    const db = withTable('uuid', count);
    await up(db);

    expect([...db.tables.keys()]).toEqual([LINKED]);
    expect(db.tables.get(LINKED)?.type).toBe('text');
    expect(db.tables.get(LINKED)?.rows).toEqual(withTable('uuid', count).tables.get(LINKED)?.rows);
    expect([...db.indexes]).toEqual(INDEXES);
    expect(db.statements.filter((s) => s.startsWith('INSERT'))).toHaveLength(3);
    expect(db.statements.filter((s) => s.startsWith('GRANT'))).toEqual([
      'GRANT SELECT, INSERT, UPDATE, DELETE ON "linked_identifiers" TO "readwrite_role"',
      'GRANT SELECT ON "linked_identifiers" TO "readonly_role"',
    ]);
  });

  test('down() rebuilds it with UUID service ids again', async () => {
    const db = withTable('text', 3);
    await down(db);

    expect(db.tables.get(LINKED)?.type).toBe('uuid');
    expect(db.tables.get(LINKED)?.rows.size).toBe(3);
    expect([...db.indexes]).toEqual(INDEXES);
  });

  test('down() fails on a service id that is not a UUID, before dropping anything', async () => {
    const db = withTable('text', 3, (n) => (n === 1 ? 'not-a-uuid' : uuid(n)));

    await expect(down(db)).rejects.toThrow('invalid input syntax for type uuid');
    expect(db.tables.get(LINKED)?.type).toBe('text');
    expect([...db.indexes]).toEqual(INDEXES);
  });

  test('copies nothing when the ids are already TEXT', async () => {
    const db = withTable('text', 3);
    await up(db);

    expect(db.statements.filter((s) => /^(INSERT|ALTER)/.test(s))).toEqual([]);
    expect(db.statements).not.toContain(`DROP TABLE IF EXISTS "${LINKED}"`);
    expect(db.tables.get(LINKED)?.rows.size).toBe(3);
  });

  test('up() still works after a down() abandoned on a non-UUID value', async () => {
    const db = withTable('text', 3, (n) => (n === 1 ? 'not-a-uuid' : uuid(n)));
    await expect(down(db)).rejects.toThrow('invalid input syntax for type uuid');

    await up(db);

    expect([...db.tables.keys()]).toEqual([LINKED]);
    expect(db.tables.get(LINKED)?.rows.get(uuid(1))).toBe('not-a-uuid');
  });

  // Statement count of a clean run of up() on 3 rows: create, 1 copy, 3 index
  // drops, table drop, rename, 3 index creates, 2 grants.
  const STATEMENTS = 12;

  test.each(Array.from({ length: STATEMENTS }, (_, n) => n + 1))(
    'up() can be re-run after failing on statement %i',
    async (failOn) => {
      const db = withTable('uuid', 3);
      db.failOn = failOn;

      await expect(up(db)).rejects.toThrow('connection lost');
      await up(db);

      expect([...db.tables.keys()]).toEqual([LINKED]);
      expect(db.tables.get(LINKED)?.type).toBe('text');
      expect(db.tables.get(LINKED)?.rows.size).toBe(3);
      expect([...db.indexes].toSorted()).toEqual(INDEXES.toSorted());
    },
  );
});
