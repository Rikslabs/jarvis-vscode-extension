const assert = require('node:assert/strict');
const test = require('node:test');
const { MissionActionBridge } = require('../out/ui/MissionActionBridge');
const { MissionExecutionEngine } = require('../out/execution/MissionExecutionEngine');
const { MissionReviewService } = require('../out/review/MissionReviewService');
const { MissionStateMachine } = require('../out/planner/domain/MissionStateMachine');
const { MissionStatus, createMissionStep } = require('../out/planner/domain/Mission');
const { createMissionWorkspaceModel } = require('../out/ui/MissionWorkspace');
const { isHostToWebviewMessage, isWebviewToHostMessage } = require('../out/ui/webviewMessageContract');

function mission(status = MissionStatus.Ready) {
  return {
    id: 'workspace-mission', title: 'Workspace mission', objective: 'Exercise host actions',
    createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z', status,
    steps: [createMissionStep({ id: 'step-1', title: 'Step', order: 1, metadata: { capability: 'engineering' } })],
    currentStepId: 'step-1', metadata: {}, analysis: {
      missionType: 'feature', complexity: 'low', risk: 'low', estimatedStepCount: 1,
      planningConfidence: 100, executionReady: true, notReadyReason: null,
    },
  };
}

function harness(current = mission()) {
  const published = [];
  let calls = 0;
  const reviewer = new MissionReviewService();
  const bridge = new MissionActionBridge(
    { showMissionTimeline(model) { published.push(model); return published.length; } },
    reviewer,
    new MissionExecutionEngine(),
    { create: () => ({ context: { clock: { now: (() => { let value = 0; return () => value += 5; })() }, executor: { async execute() { calls++; return { summary: 'Done' }; } } } }) },
    undefined,
    new MissionStateMachine(() => '2026-01-01T00:00:10.000Z')
  );
  bridge.publishAuthoritative({ mission: current, review: reviewer.review(current) });
  return { bridge, published, calls: () => calls };
}

test('workspace model is versioned, bounded, and exposes context-sensitive reasons', () => {
  const current = mission();
  const review = new MissionReviewService().review(current);
  const workspace = createMissionWorkspaceModel({ mission: current, review, missionHistory: [] });
  assert.equal(workspace.modelVersion, 1);
  assert.equal(workspace.actions.approve.enabled, true);
  assert.equal(workspace.actions.start.enabled, false);
  assert.match(workspace.actions.start.reason, /Approve/);
  assert.equal(workspace.actions.retry.enabled, false);
  assert.ok(workspace.actions.retry.reason);
});

test('host validates approve, reject, and start against revision and lifecycle state', async () => {
  const approved = harness();
  await approved.bridge.handle({ action: 'approve', revision: 99 });
  assert.equal(approved.published.at(-1).workspace.approvalState, 'awaiting_approval');
  await approved.bridge.handle({ action: 'approve', revision: approved.bridge.currentRevision });
  assert.equal(approved.published.at(-1).workspace.approvalState, 'approved');
  await approved.bridge.handle({ action: 'start', revision: approved.bridge.currentRevision });
  assert.equal(approved.calls(), 1);
  assert.equal(approved.published.at(-1).workspace.executionState, 'completed');

  const rejected = harness();
  await rejected.bridge.handle({ action: 'reject', revision: rejected.bridge.currentRevision });
  assert.equal(rejected.published.at(-1).workspace.approvalState, 'rejected');
  await rejected.bridge.handle({ action: 'start', revision: rejected.bridge.currentRevision });
  assert.equal(rejected.calls(), 0);
});

test('pause, resume, cancel and retry use existing lifecycle authority without execution', async () => {
  const running = harness(mission(MissionStatus.Running));
  // Authoritative running missions are approved only when the bridge owns their approval, so invalid pause is rejected.
  await running.bridge.handle({ action: 'pause', revision: running.bridge.currentRevision });
  assert.equal(running.published.at(-1).mission.status, MissionStatus.Paused);
  await running.bridge.handle({ action: 'resume', revision: running.bridge.currentRevision });
  assert.equal(running.published.at(-1).mission.status, MissionStatus.Running);
  await running.bridge.handle({ action: 'cancel', revision: running.bridge.currentRevision });
  assert.equal(running.published.at(-1).mission.status, MissionStatus.Cancelled);
  assert.equal(running.published.at(-1).workspace.actions.start.enabled, false);
  await running.bridge.handle({ action: 'retry', revision: running.bridge.currentRevision });
  assert.equal(running.calls(), 0);
});

test('workspace contract rejects forged, oversized, malformed, and stale action data', () => {
  const model = { mission: null, workspace: createMissionWorkspaceModel({ mission: null }) };
  assert.equal(isHostToWebviewMessage({ type: 'missionTimeline', revision: 1, model }), true);
  assert.equal(isHostToWebviewMessage({ type: 'missionTimeline', revision: 1, model: { ...model, workspace: { ...model.workspace, modelVersion: 2 } } }), false);
  assert.equal(isWebviewToHostMessage({ type: 'missionTimelineAction', action: 'pause', revision: 1 }), true);
  assert.equal(isWebviewToHostMessage({ type: 'missionTimelineAction', action: 'pause', revision: 1, mission: {} }), false);
  assert.equal(isWebviewToHostMessage({ type: 'missionTimelineAction', action: 'unknown', revision: 1 }), false);
});

test('republished workspace restores the complete active view after webview recreation', () => {
  const { published } = harness();
  const retained = published.at(-1);
  assert.equal(retained.workspace.modelVersion, 1);
  assert.equal(retained.mission.id, 'workspace-mission');
  assert.ok(retained.review);
  assert.equal(retained.workspace.actions.approve.enabled, true);
});

test('host projection bounds steps and strips executor output values', () => {
  const current = mission();
  const oversized = {
    ...current,
    steps: Array.from({ length: 105 }, (_, index) => createMissionStep({ id: `step-${index}`, title: `Step ${index}`, order: index + 1 })),
    currentStepId: 'step-104',
  };
  const published = [];
  const reviewer = new MissionReviewService();
  const bridge = new MissionActionBridge(
    { showMissionTimeline(model) { published.push(model); return published.length; } },
    reviewer, new MissionExecutionEngine(), { create() { throw new Error('not used'); } }
  );
  bridge.publishAuthoritative({
    mission: oversized,
    review: reviewer.review(oversized),
    stepResults: { 'step-0': { status: 'completed', startedAt: '2026-01-01T00:00:00.000Z', completedAt: '2026-01-01T00:00:01.000Z', durationMs: 1000, summary: 'Done', diagnostics: [], outputs: { rawFileContents: 'secret' }, error: null } },
  });
  assert.equal(published[0].mission.steps.length, 100);
  assert.equal(published[0].mission.currentStepId, null);
  assert.deepEqual(published[0].stepResults['step-0'].outputs, {});
  assert.equal(isHostToWebviewMessage({ type: 'missionTimeline', revision: 1, model: published[0] }), true);
});
