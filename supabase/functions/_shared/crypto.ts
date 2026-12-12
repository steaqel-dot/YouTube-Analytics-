// AES-256-GCM encryption for OAuth tokens.
// Key source: env TOKEN_ENCRYPTION_KEY (base64, 32 bytes) if set, otherwise Supabase Vault secret
// `kairo_token_key_v<version>`. The key never leaves the server and is never logged.
import { db } from "./db.ts";

export const CURRENT_KEY_VERSION = 1;
const keyCache = new Map<number, CryptoKey>();

export function b64decode(s: string): Uint8Array<ArrayBuffer> {
  const bin = atob(s.trim());
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function b64url(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function randomBytes(n: number): Uint8Array<ArrayBuffer> {
  return crypto.getRandomValues(new Uint8Array(n));
}

export async function sha256(input: string): Promise<Uint8Array<ArrayBuffer>> {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input)));
}

async function rawKey(version: number): Promise<Uint8Array<ArrayBuffer>> {
  const env = Deno.env.get(`TOKEN_ENCRYPTION_KEY${version === 1 ? "" : `_V${version}`}`);
  if (env) return b64decode(env);
  const [row] = await db()`select decrypted_secret from vault.decrypted_secrets
                            where name = ${"kairo_token_key_v" + version}`;
  if (!row?.decrypted_secret) throw new Error(`encryption key v${version} not found`);
  return b64decode(row.decrypted_secret);
}

export async function importKeyBytes(bytes: Uint8Array<ArrayBuffer>): Promise<CryptoKey> {
  if (bytes.length !== 32) throw new Error("encryption key must be 32 bytes");
  return await crypto.subtle.importKey("raw", bytes, "AES-GCM", false, ["encrypt", "decrypt"]);
}

async function getKey(version: number): Promise<CryptoKey> {
  let k = keyCache.get(version);
  if (!k) {
    k = await importKeyBytes(await rawKey(version));
    keyCache.set(version, k);
  }
  return k;
}

export interface Sealed {
  ct: Uint8Array<ArrayBuffer>;
  iv: Uint8Array<ArrayBuffer>;
}

export async function sealWith(key: CryptoKey, plain: string): Promise<Sealed> {
  const iv = randomBytes(12);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(plain)));
  return { ct, iv };
}

export async function openWith(key: CryptoKey, ct: Uint8Array, iv: Uint8Array): Promise<string> {
  const pt = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: new Uint8Array(iv) },
    key,
    new Uint8Array(ct),
  );
  return new TextDecoder().decode(pt);
}

export async function seal(plain: string, version = CURRENT_KEY_VERSION): Promise<Sealed> {
  return sealWith(await getKey(version), plain);
}

export async function open(ct: Uint8Array, iv: Uint8Array, version = CURRENT_KEY_VERSION): Promise<string> {
  return openWith(await getKey(version), ct, iv);
}
