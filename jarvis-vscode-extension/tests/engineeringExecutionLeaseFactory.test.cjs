const assert = require('node:assert/strict');
const test = require('node:test');
const Module = require('node:module');

const vscode = { Uri: { file: (fsPath) => ({ fsPath }) } };
const originalLoad = Module._load;
Module._load = function(request, parent, isMain) {
  if (request === 'vscode') return vscode;
  return originalLoad.call(this, request, parent, isMain);
};
const { EngineeringExecutionLeaseFactory } = require('../out/ui/EngineeringExecutionLeaseFactory');
const { MissionActionBridge } = require('../out/ui/MissionActionBridge');
const { MissionReviewService } = require('../out/review/MissionReviewService');
const { MissionExecutionEngine } = require('../out/execution/MissionExecutionEngine');
Module._load = originalLoad;

test('webview action reaches MissionExecutionEngine, production registry, and EngineeringExecutor exactly once', async () => {
  const calls = { context: 0, proposal: 0, apply: 0, verify: 0, verificationCancel: 0, dispose: 0, legacyApply: 0 };
  const plannedMission = {
    id: 'production-chain', title: 'Production chain', objective: 'Execute through EngineeringExecutor',
    createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z', status: 'ready',
    currentStepId: 'engineering', metadata: {},
    steps: [{ id: 'engineering', title: 'Engineering', description: '', status: 'pending', order: 1, dependsOn: [], startedAt: null, completedAt: null, failureReason: null, metadata: { capability: 'engineering' } }],
    analysis: { missionType: 'feature', complexity: 'low', risk: 'low', estimatedStepCount: 1, planningConfidence: 100, executionReady: true, notReadyReason: null },
  };
  const engineeringMission = {
    id: plannedMission.id, title: plannedMission.title, objective: plannedMission.objective, state: 'awaiting_approval',
    startedAt: plannedMission.createdAt, proposals: [], errors: [], warnings: [],
    plan: { summary: 'Plan', risk: 'low', files: [{ path: 'src/a.ts', action: 'modify', reason: 'Change' }], steps: ['Change'], warnings: [] },
    context: { repositoryContext: 'context', activeFile: null, selectedText: null, relevantSearchResults: [], workspace: { root: 'C:/workspace', name: 'workspace', gitRoot: null, topLevelFolders: [], packageManager: 'npm', frameworks: ['typescript'] } },
  };
  const safeEdit = {
    async generateProposals() { calls.proposal++; return [{ path: 'src/a.ts', action: 'modify', originalContent: 'a', proposedContent: 'b' }]; },
    async apply() { calls.apply++; },
    dispose() { calls.dispose++; },
  };
  const verification = {
    async verify() { calls.verify++; return { status: 'passed', checks: [], warnings: [], errors: [], logs: [], duration: 1, startedAt: '', completedAt: '' }; },
    cancel() { calls.verificationCancel++; },
  };
  let time = 0;
  let bridge;
  const factory = new EngineeringExecutionLeaseFactory({
    missionSource: { getCurrentMission: () => engineeringMission },
    repositoryContext: { async getModelContext() { calls.context++; return { repositoryContext: 'authoritative context', activeFile: null, selectedText: null, relevantSearchResults: [], warnings: [] }; } },
    client: {}, verification, clock: { now: () => (time += 10) },
    createSafeEdit: () => safeEdit,
    executionEvents: { emit: (event) => bridge.publishExecutionEvent(event) },
  });
  const published = [];
  bridge = new MissionActionBridge(
    { showMissionTimeline: (model) => { published.push(model); return published.length; } },
    new MissionReviewService(), new MissionExecutionEngine(), factory
  );
  bridge.publishAuthoritative({ mission: plannedMission, review: new MissionReviewService().review(plannedMission) });
  await bridge.handle({ action: 'approve', revision: 1 });
  await bridge.handle({ action: 'execute_next', revision: 2 });
  assert.deepEqual(calls, { context: 1, proposal: 1, apply: 1, verify: 1, verificationCancel: 1, dispose: 1, legacyApply: 0 });
  assert.equal(published.at(-1).mission.status, 'completed');
  assert.equal(published.at(-1).stepResults.engineering.status, 'completed');
  assert.deepEqual(
    published.at(-1).executionEvents.map((event) => event.phase),
    ['analyzing', 'proposing', 'applying', 'verifying', 'completed']
  );
  assert.equal(published.at(-1).executionEvents.every((event, index) => event.sequence === index + 1), true);
});
