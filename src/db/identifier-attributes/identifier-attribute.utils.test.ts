import { describe, expect, test, vi } from 'vitest';
import {
  toExchangedIdentifiers,
  toResolvedIdentifier,
} from '../linked-identifiers/exchange-identifier.query.js';
import { attributeColumns, row } from '../linked-identifiers/exchange-identifier.query.test.js';
import { decryptIdentifierAttributes } from './identifier-attribute.utils.js';

const LINK_1 = '0f0e0d0c-0b0a-4909-8807-060504030201';

const identity = () =>
  toResolvedIdentifier(toExchangedIdentifiers([row(attributeColumns('a1', 'att1'))]));

describe('decryptIdentifierAttributes', () => {
  test('replaces ciphertext with plaintext and drops the data key and row ids', async () => {
    const decrypt = vi.fn(async ({ value }: { value: string }) => value.replace('enc-', 'plain-'));

    const decrypted = await decryptIdentifierAttributes(identity(), decrypt);

    expect(decrypt).toHaveBeenCalledWith(
      expect.objectContaining({ linkedIdentifierId: LINK_1, name: 'att1', dataKey: 'key-att1' }),
    );
    expect(decrypted.attributes).toEqual([
      { name: 'att1', value: 'plain-att1', createdAt: '2026-11-26T12:30:00.000Z' },
    ]);
  });

  test('fails if any attribute fails to decrypt', async () => {
    await expect(
      decryptIdentifierAttributes(identity(), async () => {
        throw new Error('InvalidCiphertextException');
      }),
    ).rejects.toThrow('InvalidCiphertextException');
  });
});
