import { assertEquals, assertNotEquals, assertRejects } from "jsr:@std/assert@1";
import { b64url, importKeyBytes, openWith, randomBytes, sealWith, sha256 } from "../functions/_shared/crypto.ts";

Deno.test("AES-GCM round trip", async () => {
  const key = await importKeyBytes(randomBytes(32));
  const s = await sealWith(key, "1//refresh-token-example");
  assertNotEquals(new TextDecoder().decode(s.ct), "1//refresh-token-example");
  assertEquals(await openWith(key, s.ct, s.iv), "1//refresh-token-example");
});

Deno.test("each encryption uses a fresh IV", async () => {
  const key = await importKeyBytes(randomBytes(32));
  const a = await sealWith(key, "same");
  const b = await sealWith(key, "same");
  assertNotEquals(b64url(a.iv), b64url(b.iv));
  assertNotEquals(b64url(a.ct), b64url(b.ct));
});

Deno.test("tampered ciphertext is rejected", async () => {
  const key = await importKeyBytes(randomBytes(32));
  const s = await sealWith(key, "secret");
  s.ct[0] ^= 1;
  await assertRejects(() => openWith(key, s.ct, s.iv));
});

Deno.test("wrong key is rejected", async () => {
  const s = await sealWith(await importKeyBytes(randomBytes(32)), "secret");
  await assertRejects(async () => openWith(await importKeyBytes(randomBytes(32)), s.ct, s.iv));
});

Deno.test("key must be 32 bytes", async () => {
  await assertRejects(() => importKeyBytes(randomBytes(16)));
});

Deno.test("PKCE S256 challenge matches RFC 7636 example", async () => {
  const verifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
  assertEquals(b64url(await sha256(verifier)), "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
});
