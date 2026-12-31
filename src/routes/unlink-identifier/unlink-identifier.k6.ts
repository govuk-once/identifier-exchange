import { check } from 'k6';
import http from 'k6/http';
import { json, url } from '../../support/k6.js';

export { options } from '../../support/k6.js';

/**
 * Each iteration links two new identifiers and immediately unlinks them,
 * exercising the write-delete path under load.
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

  const unlinkRes = http.del(url(`/unlink/app/${serviceId}/wallet`));
  check(unlinkRes, { 'unlink returned 200': (r) => r.status === 200 });
}
