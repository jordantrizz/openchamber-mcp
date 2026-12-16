import assert from "node:assert/strict";
import { test } from "node:test";
import { loadConfig } from "../src/config.js";
import { assertOwnerAllowed, parseRepo } from "../src/repo-spec.js";

const config = loadConfig({ GIT_BASE_URL: "https://github.com" });

test("parseRepo accepts owner/name and github URLs in several forms", () => {
  for (const input of [
    "acme/app",
    "https://github.com/acme/app",
    "https://github.com/acme/app.git",
    "https://github.com/acme/app/",
  ]) {
    const spec = parseRepo(input, config);
    assert.equal(spec.owner, "acme");
    assert.equal(spec.name, "app");
    assert.equal(spec.cloneUrl, "https://github.com/acme/app.git");
    assert.equal(spec.displayUrl, "https://github.com/acme/app.git");
  }
});

test("parseRepo refuses other hosts, credentials, ssh, extra segments and bad names", () => {
  for (const input of [
    "https://gitlab.com/acme/app",
    "https://user:pw@github.com/acme/app",
    "git@github.com:acme/app.git",
    "https://github.com/acme/app/tree/main",
    "acme/..",
    "acme",
  ]) {
    assert.throws(() => parseRepo(input, config), Error, `expected refusal for ${input}`);
  }
});

test("assertOwnerAllowed is case-insensitive and refuses others", () => {
  const restricted = loadConfig({ ALLOWED_OWNERS: "acme,example" });
  assert.doesNotThrow(() => assertOwnerAllowed("Acme", restricted));
  assert.doesNotThrow(() => assertOwnerAllowed("example", restricted));
  assert.throws(
    () => assertOwnerAllowed("other", restricted),
    { message: 'Refused: owner "other" is not in ALLOWED_OWNERS' },
  );
  assert.doesNotThrow(() => assertOwnerAllowed("anyone", loadConfig({})));
});
