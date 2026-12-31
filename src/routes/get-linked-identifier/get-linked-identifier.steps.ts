import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { When, After, AfterAll } from '@cucumber/cucumber';
import type { LinkWorld } from '../../support/link-world.js';
import { testDb, closeTestDb } from '../../support/db.js';

After(async function (this: LinkWorld) {
  if (this.linked) {
    await testDb
      .query('DELETE FROM linked_identifiers WHERE service_id = $1 OR linked_service_id = $1', [
        this.linked.serviceId,
      ])
      .catch(() => undefined);
  }
});

AfterAll(async () => {
  await closeTestDb();
});

When(
  'I check the link between the {string} and {string} identifiers',
  async function (this: LinkWorld, service: string, linkedService: string) {
    assert.ok(this.linked, 'missing Given: link a new identifier first');
    await this.request(
      'GET',
      `/link/${service}/${this.linked.serviceId}/${linkedService}/${this.linked.linkedServiceId}`,
    );
  },
);

When(
  'I check the link between unknown {string} and {string} identifiers',
  async function (this: LinkWorld, service: string, linkedService: string) {
    await this.request('GET', `/link/${service}/${randomUUID()}/${linkedService}/${randomUUID()}`);
  },
);

When(
  'I check the link between {string} and {string} using serviceId {string} and linkedServiceId {string}',
  async function (
    this: LinkWorld,
    service: string,
    linkedService: string,
    serviceId: string,
    linkedServiceId: string,
  ) {
    await this.request('GET', `/link/${service}/${serviceId}/${linkedService}/${linkedServiceId}`);
  },
);
