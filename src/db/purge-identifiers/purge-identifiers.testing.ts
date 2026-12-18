import { ANCHORING_SERVICES, IDX_SERVICE } from '../linked-identifiers/linked-identifier.js';
import { FakeLinkStore, type LinkRow } from '../unlink-identifiers/unlink-identifier.testing.js';
import { DELETE_ANCHOR_SQL, DELETE_GROUP_LINKS_SQL } from './purge-identifiers.query.js';

// FakeLinkStore plus the purge query's statements, emulated in JavaScript.
// DELETE_ATTRIBUTES_SQL is shared with unlink, so the base store handles it.

const anchoring: readonly string[] = ANCHORING_SERVICES;

export class FakePurgeStore extends FakeLinkStore {
  constructor() {
    super();
    this.names.set(DELETE_ANCHOR_SQL.trim(), 'DELETE_ANCHOR');
    this.names.set(DELETE_GROUP_LINKS_SQL.trim(), 'DELETE_GROUP_LINKS');
  }

  protected override run(sql: string, params: unknown[]): unknown[] {
    switch (sql) {
      case DELETE_ANCHOR_SQL.trim(): {
        const [service, serviceId] = params;
        return this.remove(
          (row) =>
            row.service === service &&
            row.service_id === serviceId &&
            row.linked_service === IDX_SERVICE &&
            anchoring.includes(row.service),
        ).map(({ id, linked_service_id }) => ({ id, idx_id: linked_service_id }));
      }
      case DELETE_GROUP_LINKS_SQL.trim(): {
        const [idxId] = params;
        return this.remove((row) => row.idx_id === idxId).map(({ id }) => ({ id }));
      }
      default:
        return super.run(sql, params);
    }
  }

  private remove(matches: (row: LinkRow) => boolean): LinkRow[] {
    const deleted = this.links.filter(matches);
    this.links = this.links.filter((row) => !matches(row));
    return deleted;
  }
}
