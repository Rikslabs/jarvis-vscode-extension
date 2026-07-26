const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const { isWebviewToHostMessage, isHostToWebviewMessage } = require('../out/ui/webviewMessageContract');

test('accepts only a bounded Engineering Memory Use request', () => {
  for (const intent of ['use', 'plan', 'act']) {
    assert.equal(isWebviewToHostMessage({ type: 'engineeringMemoryUse', revision: 3, intent, summary: 'Use the repository entry point.' }), true);
  }
  assert.equal(isWebviewToHostMessage({ type: 'engineeringMemoryUse', revision: 3, intent: 'history', summary: 'x' }), false);
  assert.equal(isWebviewToHostMessage({ type: 'engineeringMemoryUse', revision: 3, intent: 'plan', summary: 'x'.repeat(501) }), false);
  assert.equal(isWebviewToHostMessage({ type: 'engineeringMemoryUse', revision: 3, intent: 'plan', summary: 'x', extra: true }), false);
});

test('accepts a composer draft response without submission semantics', () => {
  const draft = { type: 'composerDraft', text: 'Use this repository memory as context:\n\n“Safe summary”', sourceType: 'memory', sourceTitle: 'Safe summary' };
  assert.equal(isHostToWebviewMessage(draft), true);
  assert.equal('mode' in draft, false);
});

test('composer source metadata is bounded and source-labeled', () => {
  assert.equal(isHostToWebviewMessage({ type: 'composerDraft', text: 'Continue', sourceType: 'history', sourceTitle: 'Authentication Review' }), true);
  assert.equal(isHostToWebviewMessage({ type: 'composerDraft', text: 'Continue', sourceType: 'memory', sourceTitle: 'x'.repeat(161) }), false);
  assert.equal(isHostToWebviewMessage({ type: 'composerDraft', text: 'Continue', sourceType: 'history', sourceTitle: 'x', extra: true }), false);
});

test('Plan and Act are preparation-only composer drafts', () => {
  const source = fs.readFileSync('src/JarvisChatProvider.ts', 'utf8');
  assert.match(source, /Prepare a plan using this repository memory as context/);
  assert.match(source, /Prepare an actionable change using this repository memory as context/);
  assert.doesNotMatch(source, /engineeringMemoryUse[\s\S]{0,800}(approve|executeNext|missionActionHandler)/i);
  assert.match(source, /flex-wrap: wrap/);
});

test('history Continue is bounded preparation and cannot carry execution state', () => {
  assert.equal(isWebviewToHostMessage({
    type: 'historyContinue', revision: 4, title: 'Old mission', stepSummary: 'Previous result', diagnostics: ['Finding'],
  }), true);
  assert.equal(isWebviewToHostMessage({
    type: 'historyContinue', revision: 4, title: 'Old mission', stepSummary: 'Previous result', diagnostics: [], missionId: 'old', approved: true,
  }), false);
});
