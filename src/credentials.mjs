import { chmod, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

const service = "com.asoskill.cli";
const account = "default";

export const credentialFile = () => join(
  process.env.XDG_CONFIG_HOME || join(homedir(), ".config"),
  "aso-skill",
  "credentials.json",
);

const keyringEntry = async () => {
  try {
    const { Entry } = await import("@napi-rs/keyring");
    return new Entry(service, account);
  } catch (error) {
    throw new Error(`The operating-system credential store is unavailable (${error instanceof Error ? error.message : "unknown error"}). Run login with --credential-store file only on a trusted headless machine.`);
  }
};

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
  } catch (error) {
    const fromFile = await readFileCredential();
    if (fromFile) return { credential: fromFile, source: "file" };
    throw error;
  }
  const fromFile = await readFileCredential();
  return fromFile ? { credential: fromFile, source: "file" } : undefined;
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
