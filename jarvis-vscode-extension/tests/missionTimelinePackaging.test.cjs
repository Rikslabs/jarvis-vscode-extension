const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');

test('webview package rules include generated assets and exclude development artifacts', () => {
  const ignored = fs.readFileSync(path.join(root, '.vscodeignore'), 'utf8');
  for (const rule of ['node_modules/', 'tests/', 'src/', 'out/ui/mission/', 'out/ui/missionTimelineEntry.js', 'scripts/', '**/*.ts', '**/*.map']) {
    assert.match(ignored, new RegExp(`^${rule.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'm'));
  }
  assert.equal(fs.existsSync(path.join(root, 'media', 'missionTimeline.js')), true);
  assert.equal(fs.existsSync(path.join(root, 'media', 'missionTimeline.css')), true);

  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  assert.equal(manifest.version, '0.6.0');
  assert.equal(manifest.dependencies, undefined);
  assert.equal(typeof manifest.devDependencies.react, 'string');
  assert.equal(typeof manifest.devDependencies['react-dom'], 'string');
});
