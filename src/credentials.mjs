import { chmod, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

const service = "com.asoskill.cli";
const account = "default";

export const credentialFile = () => join(
  process.env.XDG_CONFIG_HOME || join(homedir(), ".config"),
  "aso-skill",
  "credentials.json",
);

const keyringEntry = async (entryAccount = account) => {
  try {
    const { Entry } = await import("@napi-rs/keyring");
    return new Entry(service, entryAccount);
  } catch (error) {
    throw new Error(`The operating-system credential store is unavailable (${error instanceof Error ? error.message : "unknown error"}). Run login with --credential-store file only on a trusted headless machine.`);
  }
};

const unavailableStoreError = (error) => new Error(
  `The operating-system credential store is unavailable (${error instanceof Error ? error.message : "unknown error"}). Run login with --credential-store file --no-open only on a trusted headless machine.`,
  { cause: error },
);

const parseCredential = (value) => {
  const credential = JSON.parse(value);
  if (credential?.version !== 1 || typeof credential.apiKey !== "string" || !/^aso_(?:live|test)_/.test(credential.apiKey)) {
    throw new Error("The saved ASO Skill credential is invalid. Run logout, then login again.");
  }
  return credential;
};

const readFileCredential = async () => {
  try {
    return parseCredential(await readFile(credentialFile(), "utf8"));
  } catch (error) {
    if (error?.code === "ENOENT") return undefined;
    throw error;
  }
};

export const loadCredential = async () => {
  if (process.env.ASO_SKILL_API_KEY) {
    return { credential: { version: 1, apiKey: process.env.ASO_SKILL_API_KEY }, source: "environment" };
  }
  try {
    const value = (await keyringEntry()).getPassword();
    if (value) return { credential: parseCredential(value), source: "keyring" };
  } catch {
    // A headless machine may have no OS keyring. Check the explicit file fallback.
  }
  const fromFile = await readFileCredential();
  return fromFile ? { credential: fromFile, source: "file" } : undefined;
};

export const assertCredentialStoreAvailable = async (store = "keyring") => {
  if (store === "file") {
    const path = credentialFile();
    const probe = `${path}.preflight-${process.pid}-${randomUUID()}`;
    try {
      await mkdir(dirname(path), { recursive: true, mode: 0o700 });
      await writeFile(probe, "", { encoding: "utf8", flag: "wx", mode: 0o600 });
      await rm(probe);
    } catch (error) {
      await rm(probe, { force: true }).catch(() => {});
      throw new Error(`The file credential store is not writable at ${path} (${error instanceof Error ? error.message : "unknown error"}).`, { cause: error });
    }
    return { source: "file", location: path };
  }
  if (store !== "keyring") throw new Error("--credential-store must be keyring or file");

  let probe;
  try {
    probe = await keyringEntry(`preflight-${randomUUID()}`);
    probe.setPassword("preflight");
    if (probe.getPassword() !== "preflight") throw new Error("credential write verification failed");
  } catch (error) {
    throw unavailableStoreError(error);
  } finally {
    try {
      probe?.deletePassword();
    } catch {
      // The probe is non-secret and has a unique account name.
    }
  }
  return { source: "keyring" };
};

export const saveCredential = async (credential, store = "keyring") => {
  const value = JSON.stringify({ version: 1, ...credential, savedAt: new Date().toISOString() });
  if (store === "file") {
    const path = credentialFile();
    await mkdir(dirname(path), { recursive: true, mode: 0o700 });
    await writeFile(path, `${value}\n`, { encoding: "utf8", mode: 0o600 });
    await chmod(path, 0o600);
    return { source: "file", location: path };
  }
  if (store !== "keyring") throw new Error("--credential-store must be keyring or file");
  (await keyringEntry()).setPassword(value);
  return { source: "keyring" };
};

export const deleteCredential = async (source) => {
  if (source === "environment") return false;
  if (source === "file") {
    await rm(credentialFile(), { force: true });
    return true;
  }
  (await keyringEntry()).deletePassword();
  return true;
};
