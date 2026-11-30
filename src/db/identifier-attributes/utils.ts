import type { ExchangedIdentifier } from '../linked-identifiers/exchange-identifier.query.js';
import type { EncryptedAttribute, LinkedAttribute } from './identifier-attribute.js';

/** Replaces each attribute's ciphertext with its plaintext and drops the data key. */
export const decryptExchangedIdentifierAttributes = (
  links: readonly ExchangedIdentifier[],
  decrypt: (attribute: EncryptedAttribute) => Promise<string>,
): Promise<ExchangedIdentifier<LinkedAttribute>[]> =>
  Promise.all(
    links.map(async ({ attributes, ...link }) => ({
      ...link,
      attributes: await Promise.all(
        attributes.map(async (attribute) => ({
          id: attribute.id,
          name: attribute.name,
          value: await decrypt(attribute),
          createdAt: attribute.createdAt,
        })),
      ),
    })),
  );
