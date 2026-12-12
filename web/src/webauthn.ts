/**
 * Passkeys in the browser: the options the server sends (JSON, binary parts in
 * base64url) turned into what navigator.credentials wants, and what it gives
 * back turned into JSON for the server, as PublicKeyCredential.toJSON() would
 * (not every browser has it yet).
 */

/** What the server sends to create a passkey. */
export interface CreationOptionsJson {
  challenge: string;
  rp: { id: string; name: string };
  user: { id: string; name: string; displayName: string };
  pubKeyCredParams: { type: 'public-key'; alg: number }[];
  excludeCredentials: { type: 'public-key'; id: string; transports?: string[] }[];
  authenticatorSelection?: AuthenticatorSelectionCriteria;
  attestation?: AttestationConveyancePreference;
  timeout?: number;
}

/** What the server sends to use one. */
export interface RequestOptionsJson {
  challenge: string;
  rpId: string;
  allowCredentials: { type: 'public-key'; id: string; transports?: string[] }[];
  userVerification?: UserVerificationRequirement;
  timeout?: number;
}

/** Whether this browser can make and use passkeys. */
export const passkeysSupported = () => typeof window !== 'undefined' && typeof window.PublicKeyCredential === 'function' && Boolean(navigator.credentials);

const fromB64 = (s: string): ArrayBuffer => {
  const text = atob(s.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(s.length / 4) * 4, '='));
  const out = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) out[i] = text.charCodeAt(i);
  return out.buffer;
};

const toB64 = (b: ArrayBuffer | ArrayBufferView): string => {
  const bytes = b instanceof ArrayBuffer ? new Uint8Array(b) : new Uint8Array(b.buffer, b.byteOffset, b.byteLength);
  let text = '';
  for (const x of bytes) text += String.fromCharCode(x);
  return btoa(text).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

const descriptors = (list: { type: 'public-key'; id: string; transports?: string[] }[]): PublicKeyCredentialDescriptor[] =>
  list.map((c) => ({ type: c.type, id: fromB64(c.id), ...(c.transports ? { transports: c.transports as AuthenticatorTransport[] } : {}) }));

/** A cancelled or timed-out prompt: the person closed it, nothing to report as an error. */
export const cancelled = (err: unknown) => err instanceof DOMException && (err.name === 'NotAllowedError' || err.name === 'AbortError');

/** Creates a passkey with the server's options; what to send back. */
export async function createPasskey(o: CreationOptionsJson): Promise<unknown> {
  const made = (await navigator.credentials.create({
    publicKey: {
      challenge: fromB64(o.challenge),
      rp: o.rp,
      user: { ...o.user, id: fromB64(o.user.id) },
      pubKeyCredParams: o.pubKeyCredParams,
      excludeCredentials: descriptors(o.excludeCredentials),
      ...(o.authenticatorSelection ? { authenticatorSelection: o.authenticatorSelection } : {}),
      ...(o.attestation ? { attestation: o.attestation } : {}),
      ...(o.timeout ? { timeout: o.timeout } : {}),
    },
  })) as PublicKeyCredential | null;
  if (!made) throw new DOMException('No passkey was made.', 'NotAllowedError');
  const r = made.response as AuthenticatorAttestationResponse;
  return {
    id: made.id,
    rawId: toB64(made.rawId),
    type: made.type,
    response: {
      clientDataJSON: toB64(r.clientDataJSON),
      attestationObject: toB64(r.attestationObject),
      ...(typeof r.getTransports === 'function' ? { transports: r.getTransports() } : {}),
    },
  };
}

/** Uses one of the person's passkeys with the server's options; what to send back. */
export async function signWithPasskey(o: RequestOptionsJson): Promise<unknown> {
  const used = (await navigator.credentials.get({
    publicKey: {
      challenge: fromB64(o.challenge),
      rpId: o.rpId,
      allowCredentials: descriptors(o.allowCredentials),
      ...(o.userVerification ? { userVerification: o.userVerification } : {}),
      ...(o.timeout ? { timeout: o.timeout } : {}),
    },
  })) as PublicKeyCredential | null;
  if (!used) throw new DOMException('No passkey was used.', 'NotAllowedError');
  const r = used.response as AuthenticatorAssertionResponse;
  return {
    id: used.id,
    rawId: toB64(used.rawId),
    type: used.type,
    response: {
      clientDataJSON: toB64(r.clientDataJSON),
      authenticatorData: toB64(r.authenticatorData),
      signature: toB64(r.signature),
      userHandle: r.userHandle ? toB64(r.userHandle) : null,
    },
  };
}
