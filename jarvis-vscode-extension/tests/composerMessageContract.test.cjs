const assert = require('node:assert/strict');
const test = require('node:test');
const { isWebviewToHostMessage } = require('../out/ui/webviewMessageContract');

test('accepts explicit Send, Plan, and Act composer messages', () => {
  for (const mode of ['send', 'plan', 'act']) {
    assert.equal(isWebviewToHostMessage({ type: 'composerMessage', mode, text: 'Analyze this repository.' }), true);
  }
});

test('rejects empty or unknown composer messages', () => {
  assert.equal(isWebviewToHostMessage({ type: 'composerMessage', mode: 'send', text: '  ' }), false);
  assert.equal(isWebviewToHostMessage({ type: 'composerMessage', mode: 'history', text: 'Show history.' }), false);
  assert.equal(isWebviewToHostMessage({ type: 'composerMessage', mode: 'plan', text: 'x', extra: true }), false);
});

test('preserves the existing New message contract', () => {
  assert.equal(isWebviewToHostMessage({ type: 'newMission' }), true);
});
