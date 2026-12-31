import { check } from 'k6';
import http from 'k6/http';
import { json, url } from '../../support/k6.js';

export { options } from '../../support/k6.js';

/**
 * Each iteration links two new identifiers then retrieves all linked identifiers,
 * exercising the get-all read path under load.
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

  const getAllRes = http.get(url(`/identities/app/${serviceId}`));
  check(getAllRes, { 'get all returned 200': (r) => r.status === 200 });
}
