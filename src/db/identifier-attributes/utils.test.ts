import { describe, expect, test, vi } from 'vitest';
import { toExchangedIdentifiers } from '../linked-identifiers/exchange-identifier.query.js';
import { attributeColumns, row } from '../linked-identifiers/exchange-identifier.query.test.js';
import { decryptExchangedIdentifierAttributes } from './utils.js';

const LINK_1 = '0f0e0d0c-0b0a-4909-8807-060504030201';

describe('decryptExchangedIdentifiers', () => {
  test('replaces ciphertext with plaintext and drops the data key', async () => {
    const [link] = toExchangedIdentifiers([row(attributeColumns('a1', 'att1'))]);
    const decrypt = vi.fn(async ({ value }: { value: string }) => value.replace('enc-', 'plain-'));

    const [decrypted] = await decryptExchangedIdentifierAttributes(link ? [link] : [], decrypt);

    expect(decrypt).toHaveBeenCalledWith(
      expect.objectContaining({ linkedIdentifierId: LINK_1, name: 'att1', dataKey: 'key-att1' }),
    );
    expect(decrypted?.attributes).toEqual([
      { id: 'a1', name: 'att1', value: 'plain-att1', createdAt: '2026-11-26T12:30:00.000Z' },
    ]);
  });

  test('fails if any attribute fails to decrypt', async () => {
    const links = toExchangedIdentifiers([row(attributeColumns('a1', 'att1'))]);

    await expect(
      decryptExchangedIdentifierAttributes(links, async () => {
        throw new Error('InvalidCiphertextException');
      }),
    ).rejects.toThrow('InvalidCiphertextException');
  });
});
