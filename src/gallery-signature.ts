import { createPrivateKey, createPublicKey, sign, verify, type KeyObject } from 'node:crypto';
import { DEFAULT_GALLERY } from './config.js';
import { UserError } from './errors.js';

/**
 * The signature of a gallery's index. An index says which plugins there are
 * and the fingerprint of each one's zip, and a plugin's server code runs with
 * the platform's rights: whoever can change the index decides what every
 * installation is offered. The project's index is signed with a key that is
 * not in its repository, nor in its pipeline; its public half is here, in the
 * code an installation already runs. Being able to change the repository is
 * then not enough: an index changed without the key is not shown at all.
 *
 * The signature (Ed25519) travels in the index, beside the list it signs, so
 * the two are always read together. What is signed is the list as it was read,
 * written again as JSON: the spaces and line endings of the file do not count,
 * and what is checked is exactly what is used.
 */

/** The public keys the project signs its gallery with, in base64. More than one while a new one takes the place of another. */
export const PROJECT_GALLERY_KEYS: readonly string[] = ['FY7z16ay2myfzUiXGJCEYu+BgegZjNw6Ytw+JYUpOCI='];

/** Said before what is signed, so a signature made with the same key for something else is never one of an index. */
const PURPOSE = 'statzy plugin gallery 1\n';

const written = (plugins: readonly unknown[]) => Buffer.from(PURPOSE + JSON.stringify(plugins), 'utf8');

function publicKey(key: string): KeyObject | null {
  const raw = Buffer.from(key, 'base64');
  if (raw.length !== 32 || raw.toString('base64') !== key) return null;
  try {
    return createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: raw.toString('base64url') }, format: 'jwk' });
  } catch {
    return null;
  }
}

/** Whether a text is a public key as `plugin sign` prints it. */
export const isGalleryKey = (key: string): boolean => publicKey(key) !== null;

/**
 * The keys an index must be signed with: the one the installation names
 * (PLUGIN_GALLERY_KEY), or the project's for the project's own gallery.
 * Null for another gallery without a key: it is read as it is, and said.
 */
export function galleryKeys(source: string, own: string | null | undefined): readonly string[] | null {
  if (own) return [own];
  return source === DEFAULT_GALLERY ? PROJECT_GALLERY_KEYS : null;
}

/** Whether one of the keys signed this list. */
export function isSigned(plugins: readonly unknown[], signature: unknown, keys: readonly string[]): boolean {
  if (typeof signature !== 'string') return false;
  const bytes = Buffer.from(signature, 'base64');
  return keys.some((k) => {
    const key = publicKey(k);
    return key !== null && verify(null, written(plugins), key, bytes);
  });
}

/** Signs a list with a private key (PEM, as `openssl genpkey -algorithm ed25519` writes it). Returns the signature and the public key. */
export function signPlugins(plugins: readonly unknown[], privateKey: string): { signature: string; key: string } {
  let key: KeyObject;
  try {
    key = createPrivateKey(privateKey);
  } catch {
    throw new UserError('That file is not a private key in PEM. Make one with: openssl genpkey -algorithm ed25519 -out <file>');
  }
  if (key.asymmetricKeyType !== 'ed25519') throw new UserError(`A gallery is signed with an Ed25519 key, and this one is ${key.asymmetricKeyType}.`);
  const { x } = createPublicKey(key).export({ format: 'jwk' });
  return { signature: sign(null, written(plugins), key).toString('base64'), key: Buffer.from(x!, 'base64url').toString('base64') };
}
