const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');

test('new mission command delegates to the provider and contains no undocumented message command', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'src', 'extension.ts'), 'utf8');
  assert.match(source, /provider\.startNewMission\(\)/);
  assert.doesNotMatch(source, /workbench\.action\.webview\.sendMessage/);
  assert.doesNotMatch(source, /setTimeout|setInterval/);
});
