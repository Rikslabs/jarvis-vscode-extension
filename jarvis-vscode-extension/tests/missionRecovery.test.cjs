const assert = require('node:assert/strict');
const test = require('node:test');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const {
  MISSION_RECOVERY_MAX_AGE_MS,
  MISSION_RECOVERY_MAX_BYTES,
  MISSION_RECOVERY_STORAGE_KEY,
  VsCodeMissionRecoveryRepository,
} = require('../out/services/MissionRecoveryRepository');
const { MissionActionBridge } = require('../out/ui/MissionActionBridge');
const { MissionReviewService } = require('../out/review/MissionReviewService');
const { MissionExecutionEngine } = require('../out/execution/MissionExecutionEngine');
const { MissionStatus, createMissionStep } = require('../out/planner/domain/Mission');
const { MissionTimeline } = require('../out/ui/mission/MissionTimeline');
const { isHostToWebviewMessage } = require('../out/ui/webviewMessageContract');

const repositoryId = '111111111111111111111111';
const fingerprint = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const snapshot = { workspaceId: repositoryId, state: 'ready', generatedAt: '2026-01-01T00:00:00.000Z', languages: [], frameworks: [], projectLayers: [], confirmedFiles: [], likelyModules: [], entryPoints: [], tests: [], contextQuality: 'complete', diagnostics: [], insights: [] };
const architecture = { snapshotKey: fingerprint, state: 'empty', nodes: [], relationships: [], cycles: [], disconnectedNodeIds: [], truncated: false };

class MemoryMemento {
  constructor(value, failRead = false, failWrite = false) { this.value = value; this.failRead = failRead; this.failWrite = failWrite; this.writes = []; }
  get(_key, fallback) { if (this.failRead) throw new Error('private read failure'); return this.value === undefined ? fallback : this.value; }
  async update(_key, value) { if (this.failWrite) throw new Error('private write failure'); this.value = value; this.writes.push(value); }
}

function mission(steps = 2) {
  const items = Array.from({ length: steps }, (_, index) => createMissionStep({
    id: `step-${index + 1}`, title: `Step ${index + 1}`, order: index + 1,
    dependsOn: index ? [`step-${index}`] : [], metadata: { capability: 'engineering' },
  }));
  return {
    id: 'recovery-mission', title: 'Recover safely', objective: 'Validate recovery',
    createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
    status: MissionStatus.Ready, steps: items, currentStepId: 'step-1', metadata: {},
    analysis: { missionType: 'feature', complexity: 'low', risk: 'low', estimatedStepCount: steps, planningConfidence: 100, executionReady: true, notReadyReason: null },
  };
}

function createHarness(storage, currentMission = mission(), execute = async () => ({ summary: 'Completed safely.' }), history = { list: () => [], save: async () => [] }) {
  const published = [];
  const executor = { calls: 0, async execute(step, context) { this.calls++; return execute(step, context); } };
  let now = 0;
  const bridge = new MissionActionBridge(
    { showMissionTimeline(model) { published.push(model); return published.length; } },
    new MissionReviewService(),
    new MissionExecutionEngine(),
    { create: () => ({ context: { clock: { now: () => (now += 10) }, executor } }) },
    history,
    undefined,
    undefined,
    new VsCodeMissionRecoveryRepository(storage, { now: () => 10 })
  );
  bridge.publishAuthoritative({ mission: currentMission, ...(currentMission ? { review: new MissionReviewService().review(currentMission) } : {}) });
  bridge.publishRepositoryIntelligence(snapshot, architecture);
  return { bridge, executor, published };
}

test('writes a bounded versioned checkpoint before execution and clears terminal recovery', async () => {
  const storage = new MemoryMemento();
  const { bridge, executor } = createHarness(storage, mission(1));
  await bridge.handle({ action: 'approve', revision: bridge.currentRevision });
  assert.equal(storage.value.schema, 'jarvis.mission-recovery');
  assert.equal(storage.value.version, 1);
  assert.equal(storage.value.payload.phase, 'ready');
  assert.equal(storage.value.payload.mission.objective, '');
  assert.deepEqual(storage.value.payload.mission.metadata, {});
  assert.ok(Buffer.byteLength(JSON.stringify(storage.value)) <= MISSION_RECOVERY_MAX_BYTES);
  await bridge.handle({ action: 'start', revision: bridge.currentRevision });
  assert.equal(executor.calls, 1);
  assert.equal(storage.writes.some((record) => record?.payload?.phase === 'executing'), true);
  assert.equal(storage.value, undefined);
});

test('restores only a matching safe checkpoint after explicit idempotent confirmation without execution', async () => {
  const storage = new MemoryMemento();
  const first = createHarness(storage);
  await first.bridge.handle({ action: 'approve', revision: first.bridge.currentRevision });
  const restored = createHarness(storage, null);
  assert.equal(restored.published.at(-1).recovery.status, 'recoverable');
  assert.equal(restored.published.at(-1).mission, null);
  assert.equal(await restored.bridge.confirmRecovery(), true);
  assert.equal(await restored.bridge.confirmRecovery(), true);
  assert.equal(restored.executor.calls, 0);
  assert.equal(restored.published.at(-1).mission.id, 'recovery-mission');
  assert.equal(restored.published.at(-1).approved, true);
  assert.equal(storage.value.payload.recoveryAttempts, 1);
});

test('rejects cross-workspace and ambiguous interrupted execution checkpoints', async () => {
  const storage = new MemoryMemento();
  const first = createHarness(storage);
  await first.bridge.handle({ action: 'approve', revision: first.bridge.currentRevision });
  storage.value = { ...storage.value, payload: { ...storage.value.payload, phase: 'executing' } };
  const interrupted = createHarness(storage, null);
  assert.equal(interrupted.published.at(-1).recovery.status, 'degraded');
  assert.equal(interrupted.published.at(-1).recovery.canConfirm, false);
  assert.equal(await interrupted.bridge.confirmRecovery(), false);
  interrupted.bridge.publishRepositoryIntelligence({ ...snapshot, workspaceId: '222222222222222222222222' }, { ...architecture, snapshotKey: 'bbbbbbbbbbbbbbbbbbbbbbbb' });
  assert.equal(interrupted.published.at(-1).recovery.canConfirm, false);
});

test('isolates corrupt or unavailable recovery storage without affecting history', async () => {
  const corrupt = new MemoryMemento({ schema: 'unknown', version: 99, payload: {} });
  const historyRecord = { missionId: 'history', title: 'History remains', outcome: 'completed', startedAt: '2026-01-01T00:00:00.000Z', completedAt: '2026-01-01T00:00:01.000Z', durationMs: 1000, stepSummary: 'Done', diagnostics: [] };
  const harness = createHarness(corrupt, null, undefined, { list: () => [historyRecord], save: async () => [historyRecord] });
  assert.equal(harness.published.at(-1).recovery.status, 'degraded');
  assert.equal(harness.published.at(-1).missionHistory[0].missionId, 'history');
  assert.equal(await harness.bridge.clearInvalidRecovery(), true);
  assert.equal(corrupt.value, undefined);
  const unavailable = new VsCodeMissionRecoveryRepository(new MemoryMemento(undefined, true));
  assert.deepEqual(unavailable.read(), { kind: 'invalid', reason: 'unavailable' });
});

test('invalid recovery data cannot be overwritten until explicit cleanup', async () => {
  const invalid = { schema: 'unknown', version: 9, payload: { private: true } };
  const storage = new MemoryMemento(invalid);
  const { bridge, executor } = createHarness(storage);
  await bridge.handle({ action: 'approve', revision: bridge.currentRevision });
  await bridge.handle({ action: 'start', revision: bridge.currentRevision });
  assert.deepEqual(storage.value, invalid);
  assert.equal(executor.calls, 0);
});

test('persistence write failure prevents execution and exposes sanitized unavailable state', async () => {
  const storage = new MemoryMemento(undefined, false, true);
  const { bridge, executor, published } = createHarness(storage);
  await bridge.handle({ action: 'approve', revision: bridge.currentRevision });
  await bridge.handle({ action: 'start', revision: bridge.currentRevision });
  assert.equal(executor.calls, 0);
  assert.equal(published.at(-1).recovery.status, 'unavailable');
  assert.doesNotMatch(published.at(-1).recovery.message, /private|path|Error/);
});

test('recovery projection is strictly validated and rendered as an accessible live state', () => {
  const recovery = { modelVersion: 1, status: 'recoverable', message: 'Validated interrupted work is available.', missionId: 'mission', missionTitle: 'Safe mission', savedAt: 10, canConfirm: true, canAbandon: true, canClear: false };
  assert.equal(isHostToWebviewMessage({ type: 'missionTimeline', revision: 1, model: { mission: null, recovery } }), true);
  assert.equal(isHostToWebviewMessage({ type: 'missionTimeline', revision: 1, model: { mission: null, recovery: { ...recovery, status: 'forged' } } }), false);
  const html = renderToStaticMarkup(React.createElement(MissionTimeline, { mission: null, recovery }));
  assert.match(html, /role="status" aria-live="polite"/);
  assert.match(html, /Confirm Safe Recovery/);
});

test('workspace transition clears stale projections and detaches one active bounded lease once', async () => {
  const published = [];
  let disposed = 0;
  let release;
  const pending = new Promise((resolve) => { release = resolve; });
  let now = 0;
  const bridge = new MissionActionBridge(
    { showMissionTimeline(model) { published.push(model); return published.length; } },
    new MissionReviewService(), new MissionExecutionEngine(),
    { create: () => ({ context: { clock: { now: () => (now += 10) }, executor: { execute: async () => { await pending; return { summary: 'detached' }; } } }, dispose: () => { disposed++; } }) }
  );
  const current = mission();
  bridge.publishAuthoritative({ mission: current, review: new MissionReviewService().review(current) });
  bridge.publishRepositoryIntelligence(snapshot, architecture);
  await bridge.handle({ action: 'approve', revision: bridge.currentRevision });
  const execution = bridge.handle({ action: 'start', revision: bridge.currentRevision });
  await new Promise((resolve) => setImmediate(resolve));
  bridge.workspaceTransition();
  bridge.workspaceTransition();
  assert.equal(disposed, 1);
  assert.equal(published.at(-1).repositoryIntelligence, undefined);
  assert.equal(published.at(-1).architecture, undefined);
  release();
  await execution;
  assert.equal(disposed, 1);
});

test('recovery storage uses the fixed key and rejects oversized data without parsing it into runtime state', () => {
  const storage = new MemoryMemento('x'.repeat(MISSION_RECOVERY_MAX_BYTES + 1));
  assert.deepEqual(new VsCodeMissionRecoveryRepository(storage).read(), { kind: 'invalid', reason: 'oversized' });
  assert.equal(MISSION_RECOVERY_STORAGE_KEY, 'jarvis.missionRecovery');
});

test('expires stale recovery snapshots without restoring them', async () => {
  const storage = new MemoryMemento();
  const first = createHarness(storage);
  await first.bridge.handle({ action: 'approve', revision: first.bridge.currentRevision });
  const recovery = new VsCodeMissionRecoveryRepository(storage, { now: () => MISSION_RECOVERY_MAX_AGE_MS + 11 });
  assert.deepEqual(recovery.read(), { kind: 'invalid', reason: 'expired' });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(storage.value, undefined);
});

test('controller publication failure is contained without changing the host revision or execution state', () => {
  const bridge = new MissionActionBridge(
    { showMissionTimeline() { throw new Error('private provider failure'); } },
    new MissionReviewService(), new MissionExecutionEngine(), { create() { throw new Error('unused'); } }
  );
  assert.doesNotThrow(() => bridge.publishAuthoritative({ mission: null }));
  assert.equal(bridge.currentRevision, 0);
});

test('manifest exposes only the four fixed recovery commands and keeps the package version stable', () => {
  const manifest = require('../package.json');
  const commands = manifest.contributes.commands.map((item) => item.command);
  for (const command of ['jarvis.reviewRecoverableWork', 'jarvis.confirmSafeRecovery', 'jarvis.abandonRecovery', 'jarvis.clearInvalidRecoveryState']) {
    assert.equal(commands.filter((item) => item === command).length, 1);
  }
  assert.equal(manifest.version, '0.6.0');
});

test('mission cancellation clears the safe recovery checkpoint without executing another step', async () => {
  const storage = new MemoryMemento();
  const { bridge, executor } = createHarness(storage);
  await bridge.handle({ action: 'approve', revision: bridge.currentRevision });
  await bridge.handle({ action: 'start', revision: bridge.currentRevision });
  assert.equal(executor.calls, 1);
  assert.equal(storage.value?.payload?.phase, 'ready');
  await bridge.handle({ action: 'cancel', revision: bridge.currentRevision });
  assert.equal(storage.value, undefined);
  assert.equal(executor.calls, 1);
});
