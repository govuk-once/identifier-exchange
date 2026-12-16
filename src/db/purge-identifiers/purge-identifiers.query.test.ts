import { beforeEach, describe, expect, test } from 'vitest';
import { runInTransaction } from '../dsql-clients.js';
import type { LinkRow } from '../unlink-identifiers/unlink-identifier.testing.js';
import {
  DELETE_ANCHOR_SQL,
  DELETE_GROUP_LINKS_SQL,
  purgeIdentifiers,
} from './purge-identifiers.query.js';
import { FakePurgeStore } from './purge-identifiers.testing.js';

const APP_ID = '11111111-1111-4111-8111-111111111111';
const IDX_ID = '22222222-2222-4222-8222-222222222222';
const DVLA_ID = '33333333-3333-4333-8333-333333333333';
const WEB_ID = '55555555-5555-4555-8555-555555555555';
const OTHER_IDX_ID = '66666666-6666-4666-8666-666666666666';

const row = (id: string, fields: Partial<LinkRow> = {}): LinkRow => ({
  id,
  service: 'app',
  service_id: APP_ID,
  linked_service: 'dvla',
  linked_service_id: DVLA_ID,
  scope: null,
  scope_id: null,
  idx_id: IDX_ID,
  ...fields,
});

const anchor = row('anchor', { linked_service: 'idx', linked_service_id: IDX_ID, idx_id: null });
const dvla = row('dvla-link');
const hmrc = row('hmrc-link', { linked_service: 'hmrc', linked_service_id: 'AB123456C' });
// Another service linked into the same group, from its own side.
const udp = row('udp-link', { service: 'udp', service_id: 'u-1', linked_service: 'dvla' });
// A different group, which must survive.
const webAnchor = row('web-anchor', {
  service: 'web',
  service_id: WEB_ID,
  linked_service: 'idx',
  linked_service_id: OTHER_IDX_ID,
  idx_id: null,
});
const webLink = row('web-link', { service: 'web', service_id: WEB_ID, idx_id: OTHER_IDX_ID });

let store: FakePurgeStore;
const purge = (input: Partial<Parameters<typeof purgeIdentifiers>[1]> = {}) =>
  runInTransaction(store.pool, (tx) =>
    purgeIdentifiers(tx, { domain: 'app', domainId: APP_ID, ...input }),
  );

beforeEach(() => {
  store = new FakePurgeStore();
});

describe('purgeIdentifiers', () => {
  test('removes the anchor, every link in its group and all their attributes', async () => {
    store.links = [anchor, dvla, hmrc, udp, webAnchor, webLink];
    store.attributes = [
      { id: 'a1', linked_identifier_id: 'dvla-link', name: 'licence' },
      { id: 'a2', linked_identifier_id: 'hmrc-link', name: 'utr' },
      { id: 'a3', linked_identifier_id: 'anchor', name: 'note' },
      { id: 'a4', linked_identifier_id: 'web-link', name: 'licence' },
    ];

    const result = await purge();

    expect(result).toEqual({
      idxId: IDX_ID,
      removedLinkIds: ['anchor', 'dvla-link', 'hmrc-link', 'udp-link'],
    });
    expect(store.links).toEqual([webAnchor, webLink]);
    expect(store.attributes.map(({ id }) => id)).toEqual(['a4']);
    expect(store.statementNames()).toEqual([
      'BEGIN',
      'DELETE_ANCHOR',
      'DELETE_GROUP_LINKS',
      'DELETE_ATTRIBUTES',
      'COMMIT',
    ]);
  });

  test('removes an anchor that has no links', async () => {
    store.links = [anchor];

    const result = await purge();

    expect(result).toEqual({ idxId: IDX_ID, removedLinkIds: ['anchor'] });
    expect(store.links).toEqual([]);
  });

  test('purges a web anchor', async () => {
    store.links = [anchor, dvla, webAnchor, webLink];

    const result = await purge({ domain: 'web', domainId: WEB_ID });

    expect(result).toEqual({ idxId: OTHER_IDX_ID, removedLinkIds: ['web-anchor', 'web-link'] });
    expect(store.links).toEqual([anchor, dvla]);
  });

  test('deletes nothing when there is no anchor', async () => {
    store.links = [webAnchor, webLink];

    const result = await purge();

    expect(result).toEqual({ idxId: null, removedLinkIds: [] });
    expect(store.links).toEqual([webAnchor, webLink]);
    expect(store.statementNames()).toEqual(['BEGIN', 'DELETE_ANCHOR', 'COMMIT']);
  });

  test('is idempotent: a second purge finds nothing', async () => {
    store.links = [anchor, dvla];

    await purge();
    const second = await purge();

    expect(second).toEqual({ idxId: null, removedLinkIds: [] });
    expect(store.links).toEqual([]);
  });

  test('only matches the given domain', async () => {
    // web with the app identifier's id has no anchor.
    store.links = [anchor, dvla];

    const result = await purge({ domain: 'web' });

    expect(result).toEqual({ idxId: null, removedLinkIds: [] });
    expect(store.links).toEqual([anchor, dvla]);
  });

  test('never purges a non-anchoring domain, even if validation were bypassed', async () => {
    const strayAnchor = row('stray', { service: 'dvla', linked_service: 'idx', idx_id: null });
    store.links = [strayAnchor];

    const result = await purge({ domain: 'dvla' });

    expect(result).toEqual({ idxId: null, removedLinkIds: [] });
    expect(DELETE_ANCHOR_SQL).toContain("service IN ('app', 'web')");
  });

  test('binds every value as a parameter', async () => {
    store.links = [anchor];

    await purge();

    const statement = (sql: string) => store.statements.find((s) => s.sql === sql.trim());
    expect(statement(DELETE_ANCHOR_SQL)?.params).toEqual(['app', APP_ID]);
    expect(statement(DELETE_GROUP_LINKS_SQL)?.params).toEqual([IDX_ID]);
  });
});
