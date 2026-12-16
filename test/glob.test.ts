import assert from "node:assert/strict";
import { test } from "node:test";
import { globToRegExp } from "../src/glob.js";

test("globToRegExp matches prefix star case-insensitively", () => {
  const re = globToRegExp("app-*");
  assert.equal(re.test("app-web"), true);
  assert.equal(re.test("APP-CLI"), true);
  assert.equal(re.test("my-app"), false);
  assert.equal(re.test("app-"), true);
});

test("globToRegExp question matches one character", () => {
  const re = globToRegExp("app-?");
  assert.equal(re.test("app-1"), true);
  assert.equal(re.test("app-12"), false);
  assert.equal(re.test("app-"), false);
});

test("globToRegExp treats dots and other characters literally", () => {
  const re = globToRegExp("app.v1");
  assert.equal(re.test("app.v1"), true);
  assert.equal(re.test("appXv1"), false);
  for (const special of ["app+v1", "app(v1)", "app[v1]", "app^v1", "app$v1"]) {
    const specialRe = globToRegExp(special);
    assert.equal(specialRe.test(special), true);
    assert.equal(specialRe.test(special.replace(/[+()[\^$]/g, "x")), false);
  }
  assert.equal(globToRegExp("a|b").test("a|b"), true);
  assert.equal(globToRegExp("a|b").test("a"), false);
});
