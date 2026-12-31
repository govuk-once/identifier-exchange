import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Given, When, Then, After, AfterAll } from '@cucumber/cucumber';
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

Given(
  'I have linked a new {string} identifier to a new {string} identifier with scope {string} and scopeId {string}',
  async function (
    this: LinkWorld,
    service: string,
    linkedService: string,
    scope: string,
    scopeId: string,
  ) {
    this.linked = {
      service,
      serviceId: randomUUID(),
      linkedService,
      linkedServiceId: randomUUID(),
    };
    await this.request('PUT', '/link', { ...this.linked, scope, scopeId });
    assert.equal(this.status, 201, `setup link failed: ${JSON.stringify(this.body)}`);
  },
);

When(
  'I get all identifiers for the {string} identifier',
  async function (this: LinkWorld, service: string) {
    assert.ok(this.linked, 'missing Given: link a new identifier first');
    await this.request('GET', `/identities/${service}/${this.linked.serviceId}`);
  },
);

When(
  'I get all identifiers for an unknown {string} identifier',
  async function (this: LinkWorld, service: string) {
    await this.request('GET', `/identities/${service}/${randomUUID()}`);
  },
);

When(
  'I get all identifiers for the {string} identifier with scopeId {string} but no scope',
  async function (this: LinkWorld, service: string, scopeId: string) {
    assert.ok(this.linked, 'missing Given: link a new identifier first');
    await this.request('GET', `/identities/${service}/${this.linked.serviceId}?scopeId=${scopeId}`);
  },
);

When(
  'I get all identifiers for the {string} identifier with scope {string} and scopeId {string}',
  async function (this: LinkWorld, service: string, scope: string, scopeId: string) {
    assert.ok(this.linked, 'missing Given: link a new identifier first');
    await this.request(
      'GET',
      `/identities/${service}/${this.linked.serviceId}?scope=${scope}&scopeId=${scopeId}`,
    );
  },
);

Then('the response contains at least one linked identifier', function (this: LinkWorld) {
  assert.ok(
    this.body !== null && typeof this.body === 'object',
    `expected object, got: ${JSON.stringify(this.body)}`,
  );
  const body = this.body as Record<string, unknown>;
  const items = body['linkedIdentifiers'];
  assert.ok(Array.isArray(items) && items.length > 0, `expected at least one linkedIdentifier`);
});
