import assert from "node:assert/strict";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { assertCredentialStoreAvailable, credentialFile } from "../src/credentials.mjs";

test("native keyring binding loads on the current platform", async () => {
  const { Entry } = await import("@napi-rs/keyring");
  assert.equal(typeof Entry, "function");
});

test("file credential preflight verifies writability without leaving a probe", async () => {
  const temporaryRoot = await mkdtemp(join(tmpdir(), "aso-skill-credentials-"));
  const originalConfigHome = process.env.XDG_CONFIG_HOME;
  process.env.XDG_CONFIG_HOME = temporaryRoot;

  try {
    const result = await assertCredentialStoreAvailable("file");
    assert.deepEqual(result, { source: "file", location: credentialFile() });
    assert.deepEqual(await readdir(join(temporaryRoot, "aso-skill")), []);
  } finally {
    if (originalConfigHome === undefined) delete process.env.XDG_CONFIG_HOME;
    else process.env.XDG_CONFIG_HOME = originalConfigHome;
    await rm(temporaryRoot, { recursive: true, force: true });
  }
});

test("credential preflight rejects unknown stores before authorization", async () => {
  await assert.rejects(assertCredentialStoreAvailable("plaintext"), /keyring or file/);
});
