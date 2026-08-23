import assert from "node:assert/strict";
import test from "node:test";
import { createCipheriv, createHash, hkdfSync, randomBytes } from "node:crypto";
import { decryptCredential } from "../src/device-auth.mjs";

test("decrypts the API credential envelope without exposing the verifier", () => {
  const verifier = randomBytes(32).toString("base64url");
  const deviceCode = randomBytes(32).toString("base64url");
  const requestHash = createHash("sha256").update(deviceCode).digest("base64url");
  const secret = `aso_test_${randomBytes(32).toString("base64url")}`;
  const key = Buffer.from(hkdfSync(
    "sha256",
    Buffer.from(verifier),
    Buffer.from(requestHash),
    Buffer.from("aso-skill-device-credential-v1"),
    32,
  ));
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(requestHash));
  const ciphertext = Buffer.concat([cipher.update(secret, "utf8"), cipher.final()]);
  const envelope = {
    algorithm: "A256GCM",
    iv: iv.toString("base64url"),
    ciphertext: ciphertext.toString("base64url"),
    tag: cipher.getAuthTag().toString("base64url"),
  };

  assert.equal(decryptCredential({ envelope, verifier, deviceCode }), secret);
  assert.equal(JSON.stringify(envelope).includes(secret), false);
});
