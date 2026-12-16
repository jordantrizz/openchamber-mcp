import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { loadConfig, redactedConfig } from "../src/config.js";
import { registerSessionDirectory } from "../src/openchamber.js";
import { startFakeOpenChamber, type FakeOpenChamber } from "./helpers/fake-openchamber.js";

const TOKEN = "oc-secret-token-xyz";
const SESSION_ID = "ses_test0001";
const DIRECTORY = "/tmp/acme-audit";

let fake: FakeOpenChamber;

function configFor(fakeUrl: string, env: NodeJS.ProcessEnv = {}) {
  return loadConfig({
    OPENCODE_URL: "http://127.0.0.1:1",
    OPENCHAMBER_URL: fakeUrl,
    OPENCHAMBER_TOKEN: TOKEN,
    ...env,
  });
}

before(async () => {
  fake = await startFakeOpenChamber({ token: TOKEN });
});

after(async () => {
  await fake.close();
});

test("registerSessionDirectory posts sessionId and directory with bearer auth", async () => {
  fake.requests.length = 0;
  const result = await registerSessionDirectory(configFor(fake.url), {
    sessionId: SESSION_ID,
    directory: DIRECTORY,
  });
  assert.deepEqual(result, { status: "registered", directory: DIRECTORY });
  assert.equal(fake.requests.length, 1);
  const req = fake.requests[0];
  assert.equal(req.method, "POST");
  assert.equal(req.url, "/api/projects/session-directory");
  assert.equal(req.authorized, true);
  assert.equal("authorization" in req.headers, false);
  assert.deepEqual(JSON.parse(req.body), { sessionId: SESSION_ID, directory: DIRECTORY });
  assert.equal(JSON.stringify(result).includes(TOKEN), false);
});

test("missing OpenChamber URL or token returns not_configured without a request", async () => {
  fake.requests.length = 0;
  const noUrl = await registerSessionDirectory(
    configFor("", { OPENCHAMBER_URL: "" }),
    { sessionId: SESSION_ID, directory: DIRECTORY },
  );
  assert.equal(noUrl.status, "not_configured");
  if (noUrl.status === "not_configured") {
    assert.match(noUrl.reason, /registration was not done/i);
  }
  const noToken = await registerSessionDirectory(
    configFor(fake.url, { OPENCHAMBER_TOKEN: "" }),
    { sessionId: SESSION_ID, directory: DIRECTORY },
  );
  assert.equal(noToken.status, "not_configured");
  assert.equal(fake.requests.length, 0);
  assert.equal(JSON.stringify([noUrl, noToken]).includes(TOKEN), false);
});

test("a 403 trust response is reported as trust_required without retrying", async () => {
  const trustFake = await startFakeOpenChamber({ token: TOKEN, trustRequired: true });
  try {
    const result = await registerSessionDirectory(configFor(trustFake.url), {
      sessionId: SESSION_ID,
      directory: DIRECTORY,
    });
    assert.equal(result.status, "trust_required");
    if (result.status === "trust_required") {
      assert.equal(result.directory, DIRECTORY);
      assert.match(result.reason, /trusted/i);
    }
    assert.equal(trustFake.requests.length, 1);
    assert.equal(JSON.stringify(result).includes(TOKEN), false);
  } finally {
    await trustFake.close();
  }
});

test("a failed OpenChamber response returns failed with the status and no token", async () => {
  const failFake = await startFakeOpenChamber({ token: TOKEN, failWith: 500 });
  try {
    const result = await registerSessionDirectory(configFor(failFake.url), {
      sessionId: SESSION_ID,
      directory: DIRECTORY,
    });
    assert.equal(result.status, "failed");
    if (result.status === "failed") {
      assert.equal(result.statusCode, 500);
      assert.match(result.reason, /registration was not done/i);
    }
    assert.equal(JSON.stringify(result).includes(TOKEN), false);
  } finally {
    await failFake.close();
  }
});

test("OpenChamber config is read from the environment and the token is redacted", () => {
  const config = configFor(fake.url);
  assert.equal(config.openchamberUrl, fake.url);
  assert.equal(config.openchamberToken, TOKEN);
  const redacted = redactedConfig(config);
  assert.equal(redacted.openchamberToken, "set");
  assert.equal(JSON.stringify(redacted).includes(TOKEN), false);
  assert.equal(redactedConfig(loadConfig({})).openchamberToken, "unset");
});
