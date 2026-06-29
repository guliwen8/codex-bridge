import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const projectRoot = process.cwd();
const packageJson = JSON.parse(fs.readFileSync(path.join(projectRoot, "package.json"), "utf8"));
const readme = fs.readFileSync(path.join(projectRoot, "README.md"), "utf8");
const scriptPath = path.join(projectRoot, "scripts", "release-smoke-checklist.mjs");
const scriptSource = fs.readFileSync(scriptPath, "utf8");
const packageSmokePath = path.join(projectRoot, "scripts", "release-package-smoke.mjs");
const packageSmokeSource = fs.readFileSync(packageSmokePath, "utf8");

test("release smoke checklist script is wired into package.json and docs", () => {
  assert.equal(fs.existsSync(scriptPath), true);
  assert.equal(fs.existsSync(packageSmokePath), true);
  assert.equal(packageJson.scripts["release:smoke"], "node scripts/release-smoke-checklist.mjs");
  assert.equal(packageJson.scripts["release:package-smoke"], "node scripts/release-package-smoke.mjs");
  assert.match(packageJson.scripts.check, /scripts\/release-smoke-checklist\.mjs/);
  assert.match(packageJson.scripts.check, /scripts\/release-package-smoke\.mjs/);
  assert.match(readme, /npm run release:smoke/);
  assert.match(readme, /npm run release:package-smoke/);
  assert.match(scriptSource, /manualChecklist/);
  assert.match(scriptSource, /smoke-packaged-macos\.mjs/);
  assert.match(scriptSource, /smoke-packaged-windows\.mjs/);
  assert.match(scriptSource, /release-smoke-checklist-/);
  assert.match(packageSmokeSource, /package-macos\.mjs/);
  assert.match(packageSmokeSource, /package-windows\.mjs/);
});
