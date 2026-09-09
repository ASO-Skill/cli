import { apiRequest } from "./api.mjs";
import { assertCredentialStoreAvailable, loadCredential, saveCredential, deleteCredential } from "./credentials.mjs";
import { browserLogin } from "./device-auth.mjs";

const platforms = new Set(["iphone", "ipad", "mac", "appletv", "watch", "vision"]);

export const help = `ASO Skill CLI

Usage:
  aso-skill login [--allow-checkout] [--expires-in DAYS] [--name NAME]
                  [--credential-store keyring|file] [--no-open]
  aso-skill health
  aso-skill discover
  aso-skill status
  aso-skill search TERM [--storefront US] [--platform iphone]
  aso-skill autocomplete TERM [--storefront US] [--platform iphone]
  aso-skill popularity TERM [--storefront US]
  aso-skill apps APP_ID... [--storefront US] [--platform iphone]
  aso-skill credits
  aso-skill packs
  aso-skill checkout PACK_ID --confirm-checkout
  aso-skill logout

ASO_SKILL_API_KEY overrides locally saved credentials for CI and other
non-interactive environments. Secrets are never printed by login or status.`;

const parse = (argv) => {
  const positional = [];
  const options = {};
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (!token.startsWith("--")) {
      positional.push(token);
      continue;
    }
    const [rawName, inline] = token.slice(2).split("=", 2);
    if (["allow-checkout", "no-open", "confirm-checkout", "help"].includes(rawName)) {
      options[rawName] = true;
      continue;
    }
    const value = inline ?? argv[++index];
    if (!value || value.startsWith("--")) throw new Error(`--${rawName} requires a value`);
    options[rawName] = value;
  }
  return { positional, options };
};

const allowedOptions = {
  login: new Set(["allow-checkout", "expires-in", "name", "credential-store", "no-open", "help"]),
  health: new Set(["help"]),
  discover: new Set(["help"]),
  status: new Set(["help"]),
  search: new Set(["storefront", "platform", "help"]),
  autocomplete: new Set(["storefront", "platform", "help"]),
  popularity: new Set(["storefront", "help"]),
  apps: new Set(["storefront", "platform", "help"]),
  credits: new Set(["help"]),
  packs: new Set(["help"]),
  checkout: new Set(["confirm-checkout", "help"]),
  logout: new Set(["help"]),
};

const validateOptions = (command, options) => {
  const allowed = allowedOptions[command];
  if (!allowed) throw new Error(`Unknown command: ${command}. Run \`aso-skill help\`.`);
  const invalid = Object.keys(options).find((name) => !allowed.has(name));
  if (invalid) throw new Error(`--${invalid} is not valid for ${command}`);
};

const requireCredential = async (credentialLoader) => {
  const loaded = await credentialLoader();
  if (!loaded) throw new Error("Not logged in. Run `aso-skill login` first.");
  return loaded;
};

const writeJson = (value, output) => output(`${JSON.stringify(value, null, 2)}\n`);

const storefrontFrom = (value = "US") => {
  const storefront = value.toUpperCase();
  if (!/^[A-Z]{2}$/.test(storefront)) throw new Error("--storefront must be a two-letter country code");
  return storefront;
};

const platformFrom = (value = "iphone") => {
  if (!platforms.has(value)) throw new Error(`--platform must be one of: ${[...platforms].join(", ")}`);
  return value;
};

export const runCommand = async (argv, dependencies = {}) => {
  const output = dependencies.output ?? ((value) => process.stdout.write(value));
  const fetchImpl = dependencies.fetchImpl ?? fetch;
  const credentialLoader = dependencies.loadCredential ?? loadCredential;
  const credentialSaver = dependencies.saveCredential ?? saveCredential;
  const credentialDeleter = dependencies.deleteCredential ?? deleteCredential;
  const credentialStoreChecker = dependencies.assertCredentialStoreAvailable ?? assertCredentialStoreAvailable;
  const loginImpl = dependencies.browserLogin ?? browserLogin;
  const [command = "help", ...rest] = argv;
  const { positional, options } = parse(rest);
  if (command === "help" || command === "--help" || options.help) {
    output(`${help}\n`);
    return;
  }
  if (command === "--version" || command === "version") {
    output("0.1.6\n");
    return;
  }
  validateOptions(command, options);

  if (command === "login") {
    if (positional.length) throw new Error("login does not accept positional arguments");
    if (await credentialLoader()) throw new Error("Already logged in. Run `aso-skill status`, or logout before replacing the credential.");
    const credentialStore = options["credential-store"] ?? "keyring";
    await credentialStoreChecker(credentialStore);
    const expiresInDays = options["expires-in"] === undefined ? 90 : Number(options["expires-in"]);
    if (!Number.isInteger(expiresInDays) || expiresInDays < 0 || expiresInDays > 3650) {
      throw new Error("--expires-in must be a whole number from 0 to 3650 (0 means no expiration)");
    }
    const credential = await loginImpl({
      name: options.name,
      scopes: options["allow-checkout"] ? ["data", "credits", "checkout"] : ["data", "credits"],
      expiresInDays,
      shouldOpenBrowser: !options["no-open"],
      fetchImpl,
      onStarted: ({ verificationUriComplete, userCode }) => {
        output(`Open this URL to approve the connection:\n${verificationUriComplete}\nConnection code: ${userCode}\n`);
      },
      onWaiting: () => output("Waiting for approval…\n"),
    });
    const saved = await credentialSaver(credential, credentialStore);
    output(`Connected as ${credential.name} with ${credential.scopes.join(", ")} access.\n`);
    output(saved.source === "keyring" ? "Credential saved in the operating-system credential store.\n" : `Credential saved with mode 0600 at ${saved.location}.\n`);
    return;
  }

  if (command === "health" || command === "discover" || command === "packs") {
    if (positional.length) throw new Error(`${command} does not accept positional arguments`);
    const path = command === "health" ? "/health" : command === "discover" ? "/" : "/v1/billing/packs";
    writeJson(await apiRequest(path, { fetchImpl }), output);
    return;
  }

  const loaded = await requireCredential(credentialLoader);
  const apiKey = loaded.credential.apiKey;
  if (command === "status") {
    if (positional.length) throw new Error("status does not accept positional arguments");
    const credits = await apiRequest("/v1/credits", { apiKey, fetchImpl });
    writeJson({
      authenticated: true,
      credentialStore: loaded.source,
      name: loaded.credential.name,
      keyId: loaded.credential.id,
      scopes: loaded.credential.scopes,
      expiresAt: loaded.credential.expiresAt,
      credits: credits.credits,
    }, output);
    return;
  }
  if (command === "credits") {
    if (positional.length) throw new Error("credits does not accept positional arguments");
    writeJson(await apiRequest("/v1/credits", { apiKey, fetchImpl }), output);
    return;
  }
  if (command === "search" || command === "autocomplete" || command === "popularity") {
    if (positional.length !== 1) throw new Error(`${command} requires one quoted search term`);
    const term = positional[0].trim();
    if (!term || term.length > 100) throw new Error("The search term must contain 1 to 100 characters");
    const body = { term, storefront: storefrontFrom(options.storefront) };
    if (command === "search" || command === "autocomplete") body.platform = platformFrom(options.platform);
    writeJson(await apiRequest(`/v1/${command}`, { method: "POST", body, apiKey, fetchImpl, metered: true }), output);
    return;
  }
  if (command === "apps") {
    const appIds = [...new Set(positional)];
    if (appIds.length < 1 || appIds.length > 10) throw new Error("apps requires between one and ten unique App Store IDs");
    if (appIds.some((id) => !/^\d+$/.test(id))) throw new Error("Every App Store ID must contain digits only");
    writeJson(await apiRequest("/v1/apps/lookup", {
      method: "POST",
      body: { appIds, storefront: storefrontFrom(options.storefront), platform: platformFrom(options.platform) },
      apiKey,
      fetchImpl,
      metered: true,
    }), output);
    return;
  }
  if (command === "checkout") {
    if (positional.length !== 1) throw new Error("checkout requires one pack ID");
    if (!/^[a-z][a-z0-9_]{2,63}$/.test(positional[0])) throw new Error("Use a current pack ID returned by packs");
    if (!options["confirm-checkout"]) throw new Error("Checkout creates a payment link. Repeat with --confirm-checkout after the user explicitly asks to buy credits.");
    writeJson(await apiRequest("/v1/billing/checkout", {
      method: "POST",
      body: { packId: positional[0] },
      apiKey,
      fetchImpl,
    }), output);
    return;
  }
  if (command === "logout") {
    if (positional.length) throw new Error("logout does not accept positional arguments");
    await apiRequest("/v1/auth/credential", { method: "DELETE", apiKey, fetchImpl });
    const deleted = await credentialDeleter(loaded.source);
    output(deleted
      ? "Credential revoked and removed locally. Revocation can take up to five minutes to propagate.\n"
      : "Credential revoked. Remove ASO_SKILL_API_KEY from the calling environment; the CLI cannot edit it.\n");
    return;
  }
};
