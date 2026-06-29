import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const projectRoot = process.cwd();
const readme = fs.readFileSync(path.join(projectRoot, "README.md"), "utf8");

test("README links to user guide and FAQ", () => {
  assert.match(readme, /\.\/*docs\/user-guide\.zh-CN\.md/);
  assert.match(readme, /\.\/*docs\/faq\.zh-CN\.md/);
  assert.match(readme, /\.\/*docs\/release-notes\.zh-CN\.md/);
  assert.match(readme, /\.\/*docs\/github-release-v0\.1\.68\.zh-CN\.md/);
  assert.match(readme, /\.\/*docs\/release-checklist-v0\.1\.68\.zh-CN\.md/);
  assert.match(readme, /\.\/*docs\/release-reliability-audit\.zh-CN\.md/);
  assert.match(readme, /\.\/*CHANGELOG\.md/);
  assert.equal(fs.existsSync(path.join(projectRoot, "docs", "user-guide.zh-CN.md")), true);
  assert.equal(fs.existsSync(path.join(projectRoot, "docs", "faq.zh-CN.md")), true);
  assert.equal(fs.existsSync(path.join(projectRoot, "docs", "release-notes.zh-CN.md")), true);
  assert.equal(fs.existsSync(path.join(projectRoot, "docs", "github-release-v0.1.68.zh-CN.md")), true);
  assert.equal(fs.existsSync(path.join(projectRoot, "docs", "release-checklist-v0.1.68.zh-CN.md")), true);
  assert.equal(fs.existsSync(path.join(projectRoot, "docs", "release-reliability-audit.zh-CN.md")), true);
  assert.equal(fs.existsSync(path.join(projectRoot, "CHANGELOG.md")), true);
});
