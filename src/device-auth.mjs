import { createDecipheriv, createHash, hkdfSync, randomBytes } from "node:crypto";
import { hostname, platform } from "node:os";
import { spawn } from "node:child_process";
import { API_BASE_URL, ApiError, apiRequest } from "./api.mjs";

const sleep = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));
const hash = (value) => createHash("sha256").update(value).digest("base64url");

export const decryptCredential = ({ envelope, verifier, deviceCode }) => {
  if (envelope?.algorithm !== "A256GCM") throw new Error("The API returned an unsupported credential envelope");
  const requestHash = hash(deviceCode);
  const key = Buffer.from(hkdfSync(
    "sha256",
    Buffer.from(verifier),
    Buffer.from(requestHash),
    Buffer.from("aso-skill-device-credential-v1"),
    32,
  ));
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(envelope.iv, "base64url"));
  decipher.setAAD(Buffer.from(requestHash));
  decipher.setAuthTag(Buffer.from(envelope.tag, "base64url"));
  return Buffer.concat([
    decipher.update(Buffer.from(envelope.ciphertext, "base64url")),
    decipher.final(),
  ]).toString("utf8");
};

export const openBrowser = (url) => {
  const command = platform() === "darwin" ? ["open", [url]]
    : platform() === "win32" ? ["cmd", ["/c", "start", "", url]]
      : ["xdg-open", [url]];
  const child = spawn(command[0], command[1], { detached: true, stdio: "ignore" });
  child.on("error", () => {});
  child.unref();
};

export const browserLogin = async ({
  name = `ASO Skill CLI on ${hostname()}`,
  scopes = ["data", "credits"],
  expiresInDays = 90,
  shouldOpenBrowser = true,
  fetchImpl = fetch,
  baseUrl = API_BASE_URL,
  onStarted = () => {},
  onWaiting = () => {},
}) => {
  const verifier = randomBytes(32).toString("base64url");
  const expiresAt = expiresInDays === 0
    ? null
    : new Date(Date.now() + expiresInDays * 24 * 60 * 60 * 1_000).toISOString();
  const started = await apiRequest("/v1/auth/device", {
    method: "POST",
    body: { codeChallenge: hash(verifier), name, scopes, expiresAt },
    fetchImpl,
    baseUrl,
  });
  onStarted(started);
  if (shouldOpenBrowser) {
    try {
      openBrowser(started.verificationUriComplete);
    } catch {
      // The URL is already printed, so browser launch failure is recoverable.
    }
  }
  const deadline = Date.now() + started.expiresIn * 1_000;
  let waitingAnnounced = false;
  while (Date.now() < deadline) {
    await sleep(started.interval * 1_000);
    try {
      const result = await apiRequest("/v1/auth/device/token", {
        method: "POST",
        body: { deviceCode: started.deviceCode, codeVerifier: verifier },
        fetchImpl,
        baseUrl,
      });
      const apiKey = decryptCredential({ envelope: result.credential, verifier, deviceCode: started.deviceCode });
      if (!/^aso_(?:live|test)_[A-Za-z0-9_-]{43}$/.test(apiKey)) throw new Error("The decrypted API credential is invalid");
      return { apiKey, ...result.apiKey };
    } catch (error) {
      if (!(error instanceof ApiError) || error.code !== "authorization_pending") throw error;
      if (!waitingAnnounced) {
        onWaiting();
        waitingAnnounced = true;
      }
    }
  }
  throw new Error("The browser authorization request expired. Run login again.");
};
