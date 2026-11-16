import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

// a Windows checkout may turn line endings into CRLF
const release = readFileSync(new URL("../../.github/workflows/release.yml", import.meta.url), "utf8").replaceAll("\r\n", "\n");

test("the release is started by hand, with a three-part version", () => {
  assert.match(release, /^on:\n {2}workflow_dispatch:/m);
  assert.doesNotMatch(release, /^ {2}push:/m);
  assert.ok(release.includes("^[0-9]+\\.[0-9]+\\.[0-9]+$"));
});

test("only the release permissions are granted: the packages and the tag", () => {
  assert.match(release, /^permissions:\n {2}contents: write\n {2}packages: write\n/m);
});

test("the image is named by the version, never by a moving tag, and the commit is tagged after the push", () => {
  assert.doesNotMatch(release, /:latest/);
  assert.ok(release.indexOf('docker push "${image}:${VERSION}"') < release.indexOf('git tag "v$VERSION"'));
});

test("a published version is never replaced", () => {
  assert.match(release, /git ls-remote --exit-code --tags origin/);
});
