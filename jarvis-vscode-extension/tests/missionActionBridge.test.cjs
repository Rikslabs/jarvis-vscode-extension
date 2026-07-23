const assert = require('node:assert/strict');
const test = require('node:test');
const { MissionActionBridge } = require('../out/ui/MissionActionBridge');
const { MissionReviewService } = require('../out/review/MissionReviewService');
const { MissionExecutionEngine } = require('../out/execution/MissionExecutionEngine');
const { MissionStatus, MissionStepStatus, createMissionStep } = require('../out/planner/domain/Mission');

function mission({ blocked = false, steps = 1 } = {}) {
  const missionSteps = Array.from({ length: steps }, (_, index) => createMissionStep({
    id: `step-${index + 1}`, title: `Step ${index + 1}`, order: index + 1,
    dependsOn: index ? [`step-${index}`] : [], metadata: { capability: 'engineering' },
  }));
  return {
    id: 'mission-action', title: 'Action mission', objective: 'Execute safely',
    createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
    status: MissionStatus.Ready, steps: missionSteps, currentStepId: 'step-1', metadata: {},
    analysis: {
      missionType: 'feature', complexity: 'low', risk: 'low', estimatedStepCount: steps,
      planningConfidence: 100, executionReady: !blocked,
      notReadyReason: blocked ? 'Required context is incomplete.' : null,
    },
  };
}

function harness({ currentMission = mission(), execute, history } = {}) {
  const published = [];
  let now = 0;
  const executor = { calls: 0, async execute(step, context) {
    this.calls++;
    return execute ? execute(step, context) : { summary: 'One step completed.' };
  } };
  const host = { showMissionTimeline: (model) => { published.push(model); return published.length; } };
  const bridge = new MissionActionBridge(
    host,
    new MissionReviewService(), new MissionExecutionEngine(),
    { create: () => ({ context: { clock: { now: () => (now += 10) }, executor } }) },
    history
  );
  const review = new MissionReviewService().review(currentMission);
  bridge.publishAuthoritative({ mission: currentMission, review, availableActions: [] });
  return { bridge, executor, published };
}

test('approves through MissionReviewService and republishes success', async () => {
  const { bridge, published } = harness();
  await bridge.handle({ action: 'approve', revision: 1 });
  assert.equal(published.length, 2);
  assert.equal(published.at(-1).approved, true);
  assert.equal(published.at(-1).actionFeedback.kind, 'success');
  assert.deepEqual(published.at(-1).availableActions, ['execute_next']);
});

test('uses the host-issued revision and reconciles deferred authoritative state', async () => {
  const currentMission = mission();
  const published = [];
  let hostRevision = 40;
  let release;
  const pending = new Promise((resolve) => { release = resolve; });
  const bridge = new MissionActionBridge(
    { showMissionTimeline: (model) => { published.push(model); return ++hostRevision; } },
    new MissionReviewService(), new MissionExecutionEngine(),
    { create: () => ({ context: {
      clock: { now: (() => { let value = 0; return () => (value += 10); })() },
      executor: { execute: async () => { await pending; return { summary: 'Executed', diagnostics: ['engine diagnostic'] }; } },
    } }) }
  );
  const review = new MissionReviewService().review(currentMission);
  bridge.publishAuthoritative({ mission: currentMission, review });
  assert.equal(bridge.currentRevision, 41);
  await bridge.handle({ action: 'approve', revision: 41 });
  assert.equal(bridge.currentRevision, 42);
  const execution = bridge.handle({ action: 'execute_next', revision: 42 });
  assert.equal(bridge.publishExecutionEvent({
    stepId: 'step-1', phase: 'analyzing', status: 'active',
    timestamp: '2026-01-01T00:00:00.000Z', details: 'Analyzing repository context.',
  }), true);
  const deferredMission = { ...currentMission, title: 'Authoritative final title' };
  bridge.publishAuthoritative({ mission: deferredMission, review, stepResults: {
    external: { status: 'completed', startedAt: 'a', completedAt: 'b', durationMs: 1, summary: 'Host final', diagnostics: ['host diagnostic'], outputs: {}, error: null },
  } });
  release();
  await execution;
  assert.equal(bridge.currentRevision, 45);
  assert.equal(published.at(-1).mission.title, 'Authoritative final title');
  assert.equal(published.at(-1).stepResults.external.summary, 'Host final');
  assert.equal(published.at(-1).stepResults['step-1'].summary, 'Executed');
  assert.deepEqual(published.at(-1).executionEvents.map((event) => event.phase), ['analyzing']);
});

test('blocked approval is rejected and republished as blocked', async () => {
  const { bridge, published } = harness({ currentMission: mission({ blocked: true }) });
  await bridge.handle({ action: 'approve', revision: 1 });
  assert.equal(published.length, 2);
  assert.equal(published.at(-1).approved, false);
  assert.equal(published.at(-1).actionFeedback.kind, 'blocked');
  assert.equal(published.at(-1).review.blockers.length, 1);
});

test('execute-next invokes the engine executor once and leaves the following step pending', async () => {
  const { bridge, executor, published } = harness({ currentMission: mission({ steps: 2 }) });
  await bridge.handle({ action: 'approve', revision: 1 });
  await bridge.handle({ action: 'execute_next', revision: 2 });
  assert.equal(executor.calls, 1);
  assert.equal(published.length, 4);
  assert.equal(published.at(-1).mission.steps[0].status, MissionStepStatus.Completed);
  assert.equal(published.at(-1).mission.steps[1].status, MissionStepStatus.Pending);
  assert.equal(published.at(-1).mission.currentStepId, 'step-2');
});

test('execution failure is stored and republished without retry or continuation', async () => {
  const { bridge, executor, published } = harness({
    currentMission: mission({ steps: 2 }),
    execute: async () => { throw new Error('SafeEdit failed'); },
  });
  await bridge.handle({ action: 'approve', revision: 1 });
  await bridge.handle({ action: 'execute_next', revision: 2 });
  assert.equal(executor.calls, 1);
  assert.equal(published.at(-1).mission.steps[0].status, MissionStepStatus.Failed);
  assert.equal(published.at(-1).mission.steps[1].status, MissionStepStatus.Pending);
  assert.equal(published.at(-1).actionFeedback.kind, 'failure');
});

test('suppresses duplicate clicks while one execution is running', async () => {
  let release;
  const blocked = new Promise((resolve) => { release = resolve; });
  const { bridge, executor, published } = harness({ execute: async () => { await blocked; return { summary: 'Done' }; } });
  await bridge.handle({ action: 'approve', revision: 1 });
  const first = bridge.handle({ action: 'execute_next', revision: 2 });
  await Promise.resolve();
  await bridge.handle({ action: 'execute_next', revision: 2 });
  assert.equal(executor.calls, 1);
  assert.equal(published.length, 3);
  release();
  await first;
  assert.equal(published.length, 4);
});

test('accepts only ordered real execution events and publishes controls as running', async () => {
  const currentMission = mission();
  const published = [];
  let release;
  const pending = new Promise((resolve) => { release = resolve; });
  const bridge = new MissionActionBridge(
    { showMissionTimeline: (model) => { published.push(model); return published.length; } },
    new MissionReviewService(), new MissionExecutionEngine(),
    { create: () => ({ context: {
      clock: { now: (() => { let value = 0; return () => (value += 10); })() },
      executor: { execute: async () => { await pending; return { summary: 'Done' }; } },
    } }) }
  );
  const review = new MissionReviewService().review(currentMission);
  bridge.publishAuthoritative({ mission: currentMission, review });
  await bridge.handle({ action: 'approve', revision: 1 });
  const execution = bridge.handle({ action: 'execute_next', revision: 2 });
  assert.equal(published.at(-1).actionRunning, true);
  assert.deepEqual(published.at(-1).availableActions, []);
  const signal = (phase, status, timestamp) => ({ stepId: 'step-1', phase, status, timestamp, details: `${phase} detail.` });
  assert.equal(bridge.publishExecutionEvent(signal('proposing', 'active', '2026-01-01T00:00:00.000Z')), false);
  assert.equal(bridge.publishExecutionEvent({ ...signal('analyzing', 'active', '2026-01-01T00:00:00.000Z'), extra: true }), false);
  assert.equal(bridge.publishExecutionEvent(signal('analyzing', 'active', '2026-01-01T00:00:00.000Z')), true);
  assert.equal(bridge.publishExecutionEvent(signal('analyzing', 'active', '2026-01-01T00:00:00.001Z')), false);
  assert.equal(bridge.publishExecutionEvent(signal('applying', 'active', '2026-01-01T00:00:00.002Z')), false);
  assert.equal(bridge.publishExecutionEvent(signal('proposing', 'active', '2025-12-31T23:59:59.000Z')), false);
  assert.equal(bridge.publishExecutionEvent(signal('proposing', 'active', '2026-01-01T00:00:00.002Z')), true);
  assert.deepEqual(published.at(-1).executionEvents.map((event) => event.sequence), [1, 2]);
  release();
  await execution;
  assert.equal(published.at(-1).actionRunning, false);
});

test('rejects invalid and stale actions without execution and republishes authoritative state', async () => {
  const { bridge, executor, published } = harness();
  await bridge.handle({ action: 'execute_next', revision: 1 });
  await bridge.handle({ action: 'approve', revision: 0 });
  await bridge.handle({ action: 'approve', revision: 99 });
  assert.equal(executor.calls, 0);
  assert.equal(published.length, 4);
  assert.equal(published.every((model) => model.mission.id === 'mission-action'), true);
});

test('persists a completed terminal mission exactly once and not an intermediate step', async () => {
  const saved = [];
  const history = { list: () => saved, async save(record) { saved.push(record); return saved; } };
  const intermediate = harness({ currentMission: mission({ steps: 2 }), history });
  await intermediate.bridge.handle({ action: 'approve', revision: 1 });
  await intermediate.bridge.handle({ action: 'execute_next', revision: 2 });
  assert.equal(saved.length, 0);

  const terminal = harness({ history });
  await terminal.bridge.handle({ action: 'approve', revision: 1 });
  await terminal.bridge.handle({ action: 'execute_next', revision: 2 });
  assert.equal(saved.length, 1);
  assert.equal(saved[0].outcome, 'completed');
  assert.equal(terminal.published.at(-1).missionHistory.length, 1);
  await terminal.bridge.handle({ action: 'execute_next', revision: terminal.bridge.currentRevision });
  assert.equal(saved.length, 1);
});

test('persists a failed step as a sanitized terminal summary without continuing', async () => {
  const saved = [];
  const history = { list: () => saved, async save(record) { saved.push(record); return saved; } };
  const { bridge, executor } = harness({
    currentMission: mission({ steps: 2 }), history,
    execute: async () => { throw new Error('Verification failed'); },
  });
  await bridge.handle({ action: 'approve', revision: 1 });
  await bridge.handle({ action: 'execute_next', revision: 2 });
  assert.equal(executor.calls, 1);
  assert.equal(saved.length, 1);
  assert.equal(saved[0].outcome, 'failed');
  assert.deepEqual(Object.keys(saved[0]).sort(), [
    'completedAt', 'diagnostics', 'durationMs', 'missionId', 'outcome', 'startedAt', 'stepSummary', 'title',
  ]);
});
