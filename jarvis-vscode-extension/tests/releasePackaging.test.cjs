const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');

const projectRoot = path.resolve(__dirname, '..');

test('release metadata and package exclusions match the declared compatibility floor', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(projectRoot, 'package.json'), 'utf8'));
  const ignore = fs.readFileSync(path.join(projectRoot, '.vscodeignore'), 'utf8').split(/\r?\n/);
  const license = fs.readFileSync(path.join(projectRoot, 'LICENSE'), 'utf8');

  assert.equal(manifest.version, '0.6.0');
  assert.equal(manifest.engines.vscode, '^1.85.0');
  assert.equal(manifest.devDependencies['@types/vscode'], '1.85.0');
  assert.ok(ignore.includes('**/*.map'));
  assert.ok(ignore.includes('**/*.vsix'));
  assert.ok(ignore.includes('coverage/'));
  assert.match(license, /^MIT License/);
  assert.match(license, /Copyright \(c\) 2026 NightCode Labs/);
});
