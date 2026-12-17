import type {
  EncryptedAttribute,
  IdentifierAttribute,
  LinkedAttribute,
} from './identifier-attribute.js';

/**
 * Replaces each attribute's ciphertext with its plaintext and drops the data
 * key and row ids. Works on anything that carries attributes: a resolved
 * identity, a link, etc.; every other field is kept as it is.
 */
export const decryptIdentifierAttributes = async <T extends { attributes: IdentifierAttribute[] }>(
  { attributes, ...rest }: T,
  decrypt: (attribute: EncryptedAttribute) => Promise<string>,
): Promise<Omit<T, 'attributes'> & { attributes: LinkedAttribute[] }> => ({
  ...rest,
  attributes: await Promise.all(
    attributes.map(async (attribute) => ({
      name: attribute.name,
      value: await decrypt(attribute),
      createdAt: attribute.createdAt,
    })),
  ),
});
