import type { ExchangedIdentity } from '../linked-identifiers/exchange-identifier.query.js';
import type { EncryptedAttribute, LinkedAttribute } from './identifier-attribute.js';

/**
 * Replaces each attribute's ciphertext with its plaintext and drops the data
 * key and row ids.
 */
export const decryptIdentifierAttributes = async (
  { attributes, ...identity }: ExchangedIdentity,
  decrypt: (attribute: EncryptedAttribute) => Promise<string>,
): Promise<ExchangedIdentity<LinkedAttribute>> => ({
  ...identity,
  attributes: await Promise.all(
    attributes.map(async (attribute) => ({
      name: attribute.name,
      value: await decrypt(attribute),
      createdAt: attribute.createdAt,
    })),
  ),
});
