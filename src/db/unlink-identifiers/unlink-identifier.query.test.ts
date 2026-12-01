import { beforeEach, describe, expect, test } from 'vitest';
import { runInTransaction } from '../dsql-clients.js';
import { DELETE_LINKS_SQL, unlinkIdentifier } from './unlink-identifier.query.js';
import { FakeLinkStore, type LinkRow } from './unlink-identifier.testing.js';

const APP_ID = '11111111-1111-4111-8111-111111111111';
const IDX_ID = '22222222-2222-4222-8222-222222222222';
const DVLA_ID = '33333333-3333-4333-8333-333333333333';
const HMRC_ID = '44444444-4444-4444-8444-444444444444';

const row = (id: string, fields: Partial<LinkRow>): LinkRow => ({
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
const dvla = row('dvla-link', {});
const hmrc = row('hmrc-link', { linked_service: 'hmrc', linked_service_id: HMRC_ID });

let store: FakeLinkStore;
const unlink = (input: Partial<Parameters<typeof unlinkIdentifier>[1]> = {}) =>
  runInTransaction(store.pool, (tx) =>
    unlinkIdentifier(tx, { service: 'app', serviceId: APP_ID, linkedService: 'dvla', ...input }),
  );

beforeEach(() => {
  store = new FakeLinkStore();
});

describe('unlinkIdentifier', () => {
  test('removes the link and its attributes, leaving other links alone', async () => {
    store.links = [anchor, dvla, hmrc];
    store.attributes = [
      { id: 'a1', linked_identifier_id: 'dvla-link', name: 'licence' },
      { id: 'a2', linked_identifier_id: 'hmrc-link', name: 'utr' },
    ];

    const result = await unlink({ linkedServiceId: DVLA_ID });

    expect(result).toEqual({ removedLinkIds: ['dvla-link'] });
    expect(store.links.map(({ id }) => id)).toEqual(['anchor', 'hmrc-link']);
    expect(store.attributes.map(({ id }) => id)).toEqual(['a2']);
    expect(store.statementNames()).toEqual([
      'BEGIN',
      'DELETE_LINKS',
      'DELETE_ATTRIBUTES',
      'COMMIT',
    ]);
  });

  test('keeps the anchor, and its attributes, when the last link goes', async () => {
    store.links = [anchor, dvla];
    store.attributes = [
      { id: 'a1', linked_identifier_id: 'dvla-link', name: 'licence' },
      { id: 'a2', linked_identifier_id: 'anchor', name: 'note' },
    ];

    const result = await unlink();

    expect(result).toEqual({ removedLinkIds: ['dvla-link'] });
    expect(store.links).toEqual([anchor]);
    expect(store.attributes.map(({ id }) => id)).toEqual(['a2']);
  });

  test('deletes nothing else when no link matches', async () => {
    store.links = [anchor, hmrc];

    const result = await unlink();

    expect(result).toEqual({ removedLinkIds: [] });
    expect(store.links).toEqual([anchor, hmrc]);
    expect(store.statementNames()).toEqual(['BEGIN', 'DELETE_LINKS', 'COMMIT']);
  });

  test('is idempotent: a second unlink finds nothing', async () => {
    store.links = [anchor, dvla];

    await unlink();
    const second = await unlink();

    expect(second).toEqual({ removedLinkIds: [] });
    expect(store.links).toEqual([anchor]);
  });

  test('without linkedServiceId or scope, removes every link to the linked service', async () => {
    const otherDvla = row('dvla-link-2', {
      linked_service_id: HMRC_ID,
      scope: 'device',
      scope_id: 'd-1',
    });
    store.links = [anchor, dvla, otherDvla, hmrc];

    const result = await unlink();

    expect(result.removedLinkIds).toEqual(['dvla-link', 'dvla-link-2']);
    expect(store.links.map(({ id }) => id)).toEqual(['anchor', 'hmrc-link']);
  });

  test('a scope narrows the match', async () => {
    const scoped = row('scoped', { scope: 'device', scope_id: 'd-1' });
    const otherDevice = row('other-device', {
      linked_service_id: HMRC_ID,
      scope: 'device',
      scope_id: 'd-2',
    });
    store.links = [anchor, dvla, scoped, otherDevice];

    const result = await unlink({ scope: 'device', scopeId: 'd-1' });

    expect(result).toEqual({ removedLinkIds: ['scoped'] });
    expect(store.links.map(({ id }) => id)).toEqual(['anchor', 'dvla-link', 'other-device']);
  });

  test('a service without an anchor just removes the link', async () => {
    const noAnchor = row('no-anchor', { service: 'dvla', linked_service: 'hmrc', idx_id: null });
    store.links = [noAnchor];

    const result = await unlink({ service: 'dvla', linkedService: 'hmrc' });

    expect(result).toEqual({ removedLinkIds: ['no-anchor'] });
  });

  test('binds every value as a parameter, with NULL for an omitted filter', async () => {
    await unlink({ scope: 'device' });

    const del = store.statements.find(({ sql }) => sql === DELETE_LINKS_SQL.trim());
    expect(del?.params).toEqual(['app', APP_ID, 'dvla', null, 'device', null]);
  });

  test('never deletes idx anchor rows', async () => {
    store.links = [anchor, dvla];

    const result = await unlink({ linkedService: 'idx' });

    expect(result).toEqual({ removedLinkIds: [] });
    expect(store.links).toEqual([anchor, dvla]);
    expect(DELETE_LINKS_SQL).toContain("linked_service <> 'idx'");
  });
});
