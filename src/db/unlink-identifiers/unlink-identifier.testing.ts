import type { QueryResultRow } from '../dsql-clients.js';
import { IDX_SERVICE } from '../linked-identifiers/linked-identifier.js';
import { DELETE_ATTRIBUTES_SQL, DELETE_LINKS_SQL } from './unlink-identifier.query.js';

// In-memory linked_identifiers and identifier_attributes for unlink tests.
// It recognises the unlink query module's statements by text and emulates
// them in JavaScript (the SQL itself is not executed), keeps BEGIN/ROLLBACK
// semantics, and can fail any statement, so tests cover the flow from the
// handler through runInTransaction.

export interface LinkRow {
  id: string;
  service: string;
  service_id: string;
  linked_service: string;
  linked_service_id: string;
  scope: string | null;
  scope_id: string | null;
  idx_id: string | null;
}

export interface AttributeRow {
  id: string;
  linked_identifier_id: string;
  name: string;
}

export type Failure = (sql: string, call: number) => Error | undefined;

/** A pg-style error, e.g. pgError('OC000') for a DSQL OCC conflict. */
export const pgError = (code: string, message = `pg error ${code}`) =>
  Object.assign(new Error(message), { code });

export class FakeLinkStore {
  links: LinkRow[] = [];
  attributes: AttributeRow[] = [];
  /** Every statement, trimmed, in order. */
  readonly statements: { sql: string; params: unknown[] }[] = [];
  /** Returns an error to throw instead of running the statement. */
  fail: Failure = () => undefined;
  releases = 0;
  private snapshot?: { links: LinkRow[]; attributes: AttributeRow[] } | undefined;

  readonly connection = {
    query: async (sql: string, params: unknown[] = []) => this.query(sql, params),
    release: () => {
      this.releases += 1;
    },
  };

  readonly pool = {
    query: async (sql: string, params: unknown[] = []) => this.query(sql, params),
    connect: async () => this.connection,
  };

  /** Short names of the statements run, e.g. ['BEGIN', 'DELETE_LINKS', ...]. */
  statementNames(): string[] {
    return this.statements.map(({ sql }) => this.names.get(sql) ?? NAMES.get(sql) ?? sql);
  }

  /** Short names for statements a subclass adds. */
  protected readonly names = new Map<string, string>();

  private async query(rawSql: string, params: unknown[]): Promise<{ rows: QueryResultRow[] }> {
    const sql = rawSql.trim();
    this.statements.push({ sql, params });
    const error = this.fail(sql, this.statements.length);
    if (error) {
      throw error;
    }
    return { rows: this.run(sql, params) as unknown as QueryResultRow[] };
  }

  /** Subclasses handle their own statements, then fall back to this. */
  protected run(sql: string, params: unknown[]): unknown[] {
    switch (sql) {
      case 'BEGIN':
        this.snapshot = { links: [...this.links], attributes: [...this.attributes] };
        return [];
      case 'COMMIT':
        this.snapshot = undefined;
        return [];
      case 'ROLLBACK':
        if (this.snapshot) {
          ({ links: this.links, attributes: this.attributes } = this.snapshot);
        }
        this.snapshot = undefined;
        return [];
      case DELETE_LINKS_SQL.trim(): {
        const [service, serviceId, linkedService, linkedServiceId, scope, scopeId] = params;
        const matches = (row: LinkRow) =>
          row.service === service &&
          row.service_id === serviceId &&
          row.linked_service === linkedService &&
          row.linked_service !== IDX_SERVICE &&
          (linkedServiceId === null || row.linked_service_id === linkedServiceId) &&
          (scope === null || row.scope === scope) &&
          (scopeId === null || row.scope_id === scopeId);
        const deleted = this.links.filter(matches);
        this.links = this.links.filter((row) => !matches(row));
        return deleted.map(({ id }) => ({ id }));
      }
      case DELETE_ATTRIBUTES_SQL.trim(): {
        const ids = new Set(params[0] as string[]);
        this.attributes = this.attributes.filter((row) => !ids.has(row.linked_identifier_id));
        return [];
      }
      default:
        throw new Error(`FakeLinkStore does not know: ${sql}`);
    }
  }
}

const NAMES = new Map([
  [DELETE_LINKS_SQL.trim(), 'DELETE_LINKS'],
  [DELETE_ATTRIBUTES_SQL.trim(), 'DELETE_ATTRIBUTES'],
]);
