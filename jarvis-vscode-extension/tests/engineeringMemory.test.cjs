const assert = require('node:assert/strict');
const test = require('node:test');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const {
  VsCodeEngineeringMemoryRepository,
  ENGINEERING_MEMORY_REPOSITORY_LIMIT,
  ENGINEERING_MEMORY_VERSION,
} = require('../out/services/EngineeringMemoryRepository');
const { EngineeringMemory } = require('../out/ui/mission/EngineeringMemory');
const { isHostToWebviewMessage, isWebviewToHostMessage } = require('../out/ui/webviewMessageContract');
const { MissionActionBridge } = require('../out/ui/MissionActionBridge');
const { MissionReviewService } = require('../out/review/MissionReviewService');
const { MissionExecutionEngine } = require('../out/execution/MissionExecutionEngine');
const { MissionStateMachine } = require('../out/planner/domain/MissionStateMachine');
const { MissionStatus, createMissionStep } = require('../out/planner/domain/Mission');

function storage(initial = []) {
  let value = initial;
  return { get(_key, fallback) { return value ?? fallback; }, async update(_key, next) { value = structuredClone(next); }, value: () => value };
}

const repositoryId = '111111111111111111111111';
const fingerprintA = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const fingerprintB = 'bbbbbbbbbbbbbbbbbbbbbbbb';
let now = Date.parse('2026-01-01T00:00:00.000Z');
const input = (stableKey, overrides = {}) => ({
  repositoryId, repositoryFingerprint: fingerprintA, category: 'preference', confidence: 'high',
  evidence: ['Explicit preference'], source: 'user_preference', summary: `Prefer ${stableKey}`,
  why: 'The user explicitly retained this preference.', stableKey, ...overrides,
});

test('persists versioned repository-isolated memories across repository instances', async () => {
  const state = storage();
  const first = new VsCodeEngineeringMemoryRepository(state, { now: () => now++ });
  await first.save(input('strict-tests'));
  const restored = new VsCodeEngineeringMemoryRepository(state, { now: () => now++ });
  assert.equal(restored.list(repositoryId).length, 1);
  assert.equal(restored.list(repositoryId)[0].version, ENGINEERING_MEMORY_VERSION);
  assert.equal(restored.list('222222222222222222222222').length, 0);
  assert.doesNotMatch(JSON.stringify(state.value()), /prompt|source code|file contents/i);
});

test('searches deterministically by category and keyword and explains every result', async () => {
  const repository = new VsCodeEngineeringMemoryRepository(storage(), { now: () => now++ });
  await repository.save(input('strict-tests'));
  await repository.save(input('small-modules', { category: 'architecture_decision', summary: 'Keep modules small.' }));
  const results = repository.search({ repositoryId, category: 'architecture_decision', keyword: 'modules', includeArchived: true });
  assert.equal(results.length, 1);
  assert.ok(results[0].why);
  assert.ok(results[0].evidence.length);
});

test('marks removed repository knowledge stale and archives and restores only matching fingerprints', async () => {
  const repository = new VsCodeEngineeringMemoryRepository(storage(), { now: () => now++ });
  const snapshot = (frameworks, layers) => ({ workspaceId: repositoryId, state: 'ready', generatedAt: new Date(now).toISOString(), languages: ['TypeScript'], frameworks, projectLayers: layers, confirmedFiles: [], likelyModules: [], entryPoints: [], tests: [], contextQuality: 'complete', diagnostics: [], insights: [] });
  await repository.synchronize(snapshot(['React'], ['core']), { snapshotKey: fingerprintA });
  await repository.synchronize(snapshot(['React'], []), { snapshotKey: fingerprintB });
  const stale = repository.list(repositoryId).find((entry) => entry.summary.includes('core'));
  assert.equal(stale.state, 'stale');
  const active = repository.list(repositoryId).find((entry) => entry.summary.includes('React'));
  await repository.setState(repositoryId, fingerprintB, active.id, 'archived');
  assert.equal(repository.list(repositoryId).find((entry) => entry.id === active.id).state, 'archived');
  await repository.setState(repositoryId, fingerprintA, active.id, 'active');
  assert.equal(repository.list(repositoryId).find((entry) => entry.id === active.id).state, 'stale');
  await repository.setState(repositoryId, fingerprintB, active.id, 'active');
  assert.equal(repository.list(repositoryId).find((entry) => entry.id === active.id).state, 'active');
});

test('retains recurring deterministic findings and enforces repository bounds', async () => {
  const repository = new VsCodeEngineeringMemoryRepository(storage(), { now: () => now++ });
  const finding = { id: '0123456789abcdef', severity: 'medium', category: 'maintainability', location: 'repository', explanation: 'No tests confirmed.', recommendedAction: 'Add tests.' };
  await repository.observeFinding(repositoryId, fingerprintA, finding);
  await repository.observeFinding(repositoryId, fingerprintB, finding);
  const recurring = repository.list(repositoryId).find((entry) => entry.category === 'recurring_finding');
  assert.ok(recurring.evidence.includes('Occurrences: 2'));
  for (let index = 0; index < ENGINEERING_MEMORY_REPOSITORY_LIMIT + 5; index++) await repository.save(input(`bounded-${index}`));
  assert.equal(repository.list(repositoryId).length, ENGINEERING_MEMORY_REPOSITORY_LIMIT);
});

test('ignores corrupt stored entries and sanitizes private material', async () => {
  const state = storage([{ forged: true }]);
  const repository = new VsCodeEngineeringMemoryRepository(state, { now: () => now++ });
  assert.deepEqual(repository.list(repositoryId), []);
  await repository.save(input('secret', { summary: '-----BEGIN PRIVATE KEY----- hidden -----END PRIVATE KEY-----' }));
  assert.doesNotMatch(repository.list(repositoryId)[0].summary, /hidden|PRIVATE KEY/);
});

test('automatically removes archived obsolete memories while retaining active knowledge', async () => {
  const state = storage();
  const createdAt = Date.parse('2025-01-01T00:00:00.000Z');
  const repository = new VsCodeEngineeringMemoryRepository(state, { now: () => createdAt });
  await repository.save(input('obsolete'));
  const id = repository.list(repositoryId)[0].id;
  await repository.setState(repositoryId, fingerprintA, id, 'archived');
  const future = createdAt + 181 * 24 * 60 * 60 * 1_000;
  const cleaned = new VsCodeEngineeringMemoryRepository(state, { now: () => future });
  assert.equal(cleaned.list(repositoryId).length, 0);
});

test('memory UI renders provenance, stale state, and archive controls without private payloads', async () => {
  const repository = new VsCodeEngineeringMemoryRepository(storage(), { now: () => now++ });
  await repository.save(input('strict-tests'));
  const html = renderToStaticMarkup(React.createElement(EngineeringMemory, { model: { repositoryId, repositoryFingerprint: fingerprintA, entries: repository.list(repositoryId) } }));
  assert.match(html, /ENGINEERING MEMORY/);
  assert.match(html, /The user explicitly retained/);
  assert.match(html, /Archive/);
  assert.doesNotMatch(html, /source code|prompt/i);
});

test('strict contracts reject forged, cross-shaped, malformed, and oversized memory operations', async () => {
  const repository = new VsCodeEngineeringMemoryRepository(storage(), { now: () => now++ });
  await repository.save(input('strict-tests'));
  const model = { mission: null, engineeringMemory: { repositoryId, repositoryFingerprint: fingerprintA, entries: repository.list(repositoryId) } };
  assert.equal(isHostToWebviewMessage({ type: 'missionTimeline', revision: 1, model }), true);
  assert.equal(isHostToWebviewMessage({ type: 'missionTimeline', revision: 1, model: { ...model, engineeringMemory: { ...model.engineeringMemory, entries: Array(101).fill(model.engineeringMemory.entries[0]) } } }), false);
  assert.equal(isWebviewToHostMessage({ type: 'engineeringMemorySearch', revision: 1, repositoryId, repositoryFingerprint: fingerprintA, keyword: 'tests' }), true);
  assert.equal(isWebviewToHostMessage({ type: 'engineeringMemorySave', revision: 1, repositoryId, repositoryFingerprint: fingerprintA, category: 'preference', summary: 'Prefer strict tests.' }), true);
  assert.equal(isWebviewToHostMessage({ type: 'engineeringMemorySave', revision: 1, repositoryId, repositoryFingerprint: fingerprintA, category: 'mission_outcome', summary: 'forged' }), false);
  assert.equal(isWebviewToHostMessage({ type: 'engineeringMemoryState', revision: 1, repositoryId, repositoryFingerprint: fingerprintA, id: 'bad', state: 'archived' }), false);
});

test('production bridge records review decisions and rejects stale or cross-workspace operations', async () => {
  const repository = new VsCodeEngineeringMemoryRepository(storage(), { now: () => now++ });
  const published = [];
  const bridge = new MissionActionBridge(
    { showMissionTimeline(model) { published.push(model); return published.length; } },
    new MissionReviewService(), new MissionExecutionEngine(), { create() { throw new Error('not used'); } }, undefined,
    new MissionStateMachine(() => new Date(now++).toISOString()), repository
  );
  const current = {
    id: 'memory-mission', title: 'Memory mission', objective: 'Validate memory', createdAt: new Date(now).toISOString(), updatedAt: new Date(now).toISOString(),
    status: MissionStatus.Ready, steps: [createMissionStep({ id: 'step-1', title: 'Step', order: 1 })], currentStepId: 'step-1', metadata: {},
    analysis: { missionType: 'feature', complexity: 'low', risk: 'low', estimatedStepCount: 1, planningConfidence: 100, executionReady: true, notReadyReason: null },
  };
  const reviewer = new MissionReviewService();
  bridge.publishAuthoritative({ mission: current, review: reviewer.review(current) });
  const snapshot = { workspaceId: repositoryId, state: 'ready', generatedAt: new Date(now).toISOString(), languages: [], frameworks: [], projectLayers: [], confirmedFiles: [], likelyModules: [], entryPoints: [], tests: [], contextQuality: 'complete', diagnostics: [], insights: [] };
  bridge.publishRepositoryIntelligence(snapshot, { snapshotKey: fingerprintA, state: 'empty', nodes: [], relationships: [], cycles: [], disconnectedNodeIds: [], truncated: false });
  await new Promise((resolve) => setImmediate(resolve));
  await bridge.handle({ action: 'approve', revision: bridge.currentRevision });
  assert.equal(repository.search({ repositoryId, category: 'review_decision' }).length, 1);
  const before = repository.list(repositoryId).length;
  await bridge.handleMemory({ type: 'save', revision: bridge.currentRevision - 1, repositoryId, repositoryFingerprint: fingerprintA, category: 'preference', summary: 'stale' });
  await bridge.handleMemory({ type: 'save', revision: bridge.currentRevision, repositoryId: '222222222222222222222222', repositoryFingerprint: fingerprintA, category: 'preference', summary: 'cross workspace' });
  assert.equal(repository.list(repositoryId).length, before);
  await bridge.handleMemory({ type: 'save', revision: bridge.currentRevision, repositoryId, repositoryFingerprint: fingerprintA, category: 'preference', summary: 'Prefer deterministic fixtures.' });
  assert.equal(repository.search({ repositoryId, category: 'preference', keyword: 'deterministic' }).length, 1);
  assert.equal(published.at(-1).engineeringMemory.repositoryId, repositoryId);
});
