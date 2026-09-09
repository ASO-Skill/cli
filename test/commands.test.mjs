import assert from "node:assert/strict";
import test from "node:test";
import { runCommand } from "../src/commands.mjs";

const credential = {
  version: 1,
  apiKey: `aso_test_${"a".repeat(43)}`,
  id: "11111111-1111-4111-8111-111111111111",
  name: "Test agent",
  scopes: ["data", "credits"],
  expiresAt: "2030-01-01T00:00:00.000Z",
};

const jsonResponse = (body, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { "content-type": "application/json" },
});

test("search uses the saved bearer credential and prints only API data", async () => {
  let request;
  let output = "";
  await runCommand(["search", "workout planner", "--storefront", "SE"], {
    loadCredential: async () => ({ credential, source: "keyring" }),
    fetchImpl: async (url, init) => {
      request = { url, init };
      return jsonResponse({ term: "workout planner", results: [] });
    },
    output: (value) => { output += value; },
  });

  assert.equal(request.url, "https://api.asoskill.com/v1/search");
  assert.equal(request.init.headers.authorization, `Bearer ${credential.apiKey}`);
  assert.equal(request.init.headers["user-agent"], "aso-skill-cli/0.1.6");
  assert.deepEqual(JSON.parse(request.init.body), { term: "workout planner", storefront: "SE", platform: "iphone" });
  assert.equal(output.includes(credential.apiKey), false);
  assert.equal(JSON.parse(output).term, "workout planner");
});

test("autocomplete sends storefront and platform to the metered endpoint", async () => {
  let request;
  await runCommand(["autocomplete", "photo ed", "--storefront", "US", "--platform", "mac"], {
    loadCredential: async () => ({ credential, source: "keyring" }),
    fetchImpl: async (url, init) => {
      request = { url, init };
      return jsonResponse({ term: "photo ed", suggestions: [] });
    },
    output: () => {},
  });

  assert.equal(request.url, "https://api.asoskill.com/v1/autocomplete");
  assert.deepEqual(JSON.parse(request.init.body), { term: "photo ed", storefront: "US", platform: "mac" });
  assert.equal(request.init.headers.authorization, `Bearer ${credential.apiKey}`);
});

test("reports the package version", async () => {
  let output = "";
  await runCommand(["--version"], { output: (value) => { output += value; } });
  assert.equal(output, "0.1.6\n");
});

test("login requests least privilege and never prints the credential", async () => {
  let loginOptions;
  let checkedStore;
  let saved;
  let output = "";
  await runCommand(["login"], {
    loadCredential: async () => undefined,
    assertCredentialStoreAvailable: async (store) => { checkedStore = store; },
    browserLogin: async (options) => {
      loginOptions = options;
      options.onStarted({ verificationUriComplete: "https://www.asoskill.com/connect?code=ABCD-EFGH", userCode: "ABCD-EFGH" });
      options.onWaiting();
      return credential;
    },
    saveCredential: async (value, store) => {
      saved = { value, store };
      return { source: "keyring" };
    },
    output: (value) => { output += value; },
  });

  assert.deepEqual(loginOptions.scopes, ["data", "credits"]);
  assert.equal(loginOptions.expiresInDays, 90);
  assert.equal(checkedStore, "keyring");
  assert.equal(saved.store, "keyring");
  assert.equal(saved.value.apiKey, credential.apiKey);
  assert.equal(output.includes(credential.apiKey), false);
  assert.match(output, /Connection code: ABCD-EFGH/);
});

test("login preflights the selected store before browser authorization", async () => {
  let authorizationStarted = false;
  await assert.rejects(
    runCommand(["login", "--credential-store", "file", "--no-open"], {
      loadCredential: async () => undefined,
      assertCredentialStoreAvailable: async (store) => {
        assert.equal(store, "file");
        throw new Error("credential directory is read-only");
      },
      browserLogin: async () => {
        authorizationStarted = true;
        return credential;
      },
      output: () => {},
    }),
    /credential directory is read-only/,
  );
  assert.equal(authorizationStarted, false);
});

test("checkout requires an explicit confirmation flag", async () => {
  await assert.rejects(
    runCommand(["checkout", "credits_1000"], {
      loadCredential: async () => ({ credential: { ...credential, scopes: [...credential.scopes, "checkout"] }, source: "keyring" }),
      fetchImpl: async () => { throw new Error("should not fetch"); },
      output: () => {},
    }),
    /--confirm-checkout/,
  );
});

test("rejects command-specific options before making a request", async () => {
  await assert.rejects(
    runCommand(["popularity", "habit tracker", "--platform", "iphone"], {
      loadCredential: async () => ({ credential, source: "keyring" }),
      fetchImpl: async () => { throw new Error("should not fetch"); },
      output: () => {},
    }),
    /--platform is not valid for popularity/,
  );
});

test("logout revokes before removing the local credential", async () => {
  const order = [];
  let output = "";
  await runCommand(["logout"], {
    loadCredential: async () => ({ credential, source: "keyring" }),
    fetchImpl: async (url, init) => {
      order.push(["revoke", url, init.method]);
      return jsonResponse({ id: credential.id, status: "revoked" });
    },
    deleteCredential: async (source) => {
      order.push(["delete", source]);
      return true;
    },
    output: (value) => { output += value; },
  });

  assert.deepEqual(order, [
    ["revoke", "https://api.asoskill.com/v1/auth/credential", "DELETE"],
    ["delete", "keyring"],
  ]);
  assert.match(output, /revoked and removed/);
});
