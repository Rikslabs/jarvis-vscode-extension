const assert = require('node:assert/strict');
const test = require('node:test');
const { ExecutorRegistry, ExecutorRegistryError } = require(
  '../out/execution/ExecutorRegistry'
);
const {
  createExecutorRegistry,
} = require('../out/execution/ExecutorRegistryComposition');
const { MissionExecutionEngine } = require('../out/execution/MissionExecutionEngine');
const { MissionPlannerService } = require('../out/planner/MissionPlannerService');
const { createMissionStep, MissionStatus, MissionStepStatus } = require(
  '../out/planner/domain/Mission'
);
const { MissionReviewService } = require('../out/review/MissionReviewService');

const planner = new MissionPlannerService('2026-07-22T12:00:00.000Z');
const reviewer = new MissionReviewService();

function mission() {
  const planned = planner.plan('Update documentation');
  const verification = createMissionStep({
    id: 'verify',
    title: 'Verify changes',
    order: 1,
    metadata: { capability: 'verification' },
  });
  const next = createMissionStep({
    id: 'next',
    title: 'Prepare report',
    order: 2,
    dependsOn: [verification.id],
    metadata: { capability: 'safe-edit' },
  });
  return {
    ...planned,
    steps: [verification, next],
    currentStepId: verification.id,
  };
}

function report(overrides = {}) {
  return {
    status: 'passed',
    duration: 0.1,
    checks: [{
      name: 'Tests',
      status: 'passed',
      command: 'npm test',
      duration: 0.1,
      exitCode: 0,
    }],
    warnings: [],
    errors: [],
    logs: [],
    execution: { kind: 'process', status: 'completed' },
    ...overrides,
  };
}

function clock() {
  const values = [3_000, 3_150];
  return { now: () => values.shift() };
}

function composition(verificationReport) {
  const calls = { safeEdit: 0, verification: 0 };
  const registry = createExecutorRegistry({
    safeEdit: {
      async apply() { calls.safeEdit++; },
    },
    safeEditRequest: { proposals: [], userRequest: 'Apply approved edits' },
    verification: {
      async verify() {
        calls.verification++;
        return verificationReport;
      },
    },
    verificationRequest: {
      affectedPaths: ['src/example.ts'],
      workspaceRoot: 'C:/workspace/project',
      frameworks: ['TypeScript'],
    },
    engineering: {
      repositoryContext: {
        async getModelContext() {
          return {
            repositoryContext: 'context', activeFile: null, selectedText: null,
            relevantSearchResults: [], warnings: [],
          };
        },
      },
      safeEdit: {
        async generateProposals() { return []; },
        async apply() {},
      },
      verification: { async verify() { return verificationReport; } },
    },
    engineeringRequest: {
      userRequest: 'Engineering request',
      plan: { summary: 'Plan', risk: 'low', files: [], steps: [], warnings: [] },
    },
  });
  return { calls, registry };
}

test('engine resolves one successful verification through runtime composition', async () => {
  const current = mission();
  const { calls, registry } = composition(report());
  const result = await new MissionExecutionEngine().executeOne(
    reviewer.approve(current, true),
    current,
    { clock: clock(), executor: registry }
  );

  assert.deepEqual(calls, { safeEdit: 0, verification: 1 });
  assert.equal(result.stepResult.status, MissionStepStatus.Completed);
  assert.equal(result.stepResult.outputs.verificationStatus, 'passed');
  assert.equal(result.mission.steps[0].status, MissionStepStatus.Completed);
  assert.equal(result.mission.steps[1].status, MissionStepStatus.Pending);
  assert.equal(result.mission.currentStepId, 'next');
  assert.equal(result.mission.status, MissionStatus.Running);
});

test('engine records one verification failure through the full registry path', async () => {
  const current = mission();
  const { calls, registry } = composition(report({
    status: 'failed',
    checks: [],
    errors: ['Verification checks failed.'],
  }));
  const result = await new MissionExecutionEngine().executeOne(
    reviewer.approve(current, true),
    current,
    { clock: clock(), executor: registry }
  );

  assert.deepEqual(calls, { safeEdit: 0, verification: 1 });
  assert.equal(result.stepResult.status, MissionStepStatus.Failed);
  assert.equal(result.stepResult.error, 'Verification checks failed.');
  assert.equal(result.mission.steps[1].status, MissionStepStatus.Pending);
  assert.equal(result.mission.status, MissionStatus.Running);
});

test('missing verification registration returns a structured registry failure', async () => {
  const current = mission();
  const registry = new ExecutorRegistry();
  assert.throws(() => registry.resolve(current.steps[0]), (error) => {
    assert.ok(error instanceof ExecutorRegistryError);
    assert.equal(error.code, 'EXECUTOR_NOT_FOUND');
    assert.equal(error.executorType, 'verification');
    assert.equal(error.stepId, 'verify');
    return true;
  });

  const result = await new MissionExecutionEngine().executeOne(
    reviewer.approve(current, true),
    current,
    { clock: clock(), executor: registry }
  );
  assert.equal(result.stepResult.status, MissionStepStatus.Failed);
  assert.match(result.stepResult.error, /No executor is registered for type "verification"/);
});
