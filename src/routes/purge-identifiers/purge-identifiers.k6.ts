import { check } from 'k6';
import http from 'k6/http';
import { json, url } from '../../support/k6.js';

export { options } from '../../support/k6.js';

/**
 * Each iteration links two new identifiers and then purges the app identifier's
 * whole group, exercising the write-delete purge path under load.
 */
export default function (): void {
  const serviceId = crypto.randomUUID();
  const linkedServiceId = crypto.randomUUID();

  const link = {
    service: 'app',
    serviceId,
    linkedService: 'wallet',
    linkedServiceId,
  };

  const linkRes = http.put(url('/link'), JSON.stringify(link), json);
  if (!check(linkRes, { 'link created': (r) => r.status === 201 })) {
    return;
  }

  const purgeRes = http.del(url(`/purge/app/${serviceId}`));
  check(purgeRes, { 'purge returned 200': (r) => r.status === 200 });
}
