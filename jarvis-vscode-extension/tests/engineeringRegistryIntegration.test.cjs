const assert = require('node:assert/strict');
const test = require('node:test');
const { ExecutorRegistry, ExecutorRegistryError } = require(
  '../out/execution/ExecutorRegistry'
);
const {
  ExecutorCompositionError,
  createExecutorRegistry,
} = require('../out/execution/ExecutorRegistryComposition');
const {
  MissionExecutionEngine,
  MissionExecutionError,
} = require('../out/execution/MissionExecutionEngine');
const { MissionPlannerService } = require('../out/planner/MissionPlannerService');
const { createMissionStep, MissionStatus, MissionStepStatus } = require(
  '../out/planner/domain/Mission'
);
const { MissionReviewService } = require('../out/review/MissionReviewService');

const planner = new MissionPlannerService('2026-07-22T12:00:00.000Z');
const reviewer = new MissionReviewService();
const PLAN = {
  summary: 'Implement change',
  risk: 'low',
  files: [{ path: 'src/change.ts', action: 'modify', reason: 'Approved change' }],
  steps: ['Implement change'],
  warnings: [],
};
const PROPOSALS = [{
  path: 'src/change.ts',
  action: 'modify',
  originalContent: 'before',
  proposedContent: 'after',
}];

function mission() {
  const planned = planner.plan('Update documentation');
  const engineering = createMissionStep({
    id: 'engineering',
    title: 'Execute engineering change',
    order: 1,
    metadata: { capability: 'engineering' },
  });
  const next = createMissionStep({
    id: 'next',
    title: 'Next step',
    order: 2,
    dependsOn: [engineering.id],
    metadata: { capability: 'verification' },
  });
  return { ...planned, steps: [engineering, next], currentStepId: engineering.id };
}

function report(overrides = {}) {
  return {
    status: 'passed',
    duration: 0.1,
    checks: [],
    warnings: [],
    errors: [],
    logs: [],
    execution: { kind: 'process', status: 'completed' },
    ...overrides,
  };
}

function runtime(options = {}) {
  const counts = { context: 0, proposals: 0, safeEdit: 0, verification: 0 };
  const sequence = [];
  const repositoryContext = {
    async getModelContext() {
      counts.context++;
      sequence.push('context');
      return {
        repositoryContext: 'sanitized context',
        activeFile: null,
        selectedText: null,
        relevantSearchResults: [],
        warnings: [],
      };
    },
  };
  const safeEdit = {
    async generateProposals() {
      counts.proposals++;
      sequence.push('proposals');
      return PROPOSALS;
    },
    async apply() {
      counts.safeEdit++;
      sequence.push('safe_edit');
      if (options.safeEditFailure) throw new Error('SafeEdit failed.');
    },
  };
  const verification = {
    async verify() {
      counts.verification++;
      sequence.push('verification');
      return options.verificationReport ?? report();
    },
  };
  const registry = createExecutorRegistry({
    safeEdit,
    safeEditRequest: { proposals: PROPOSALS, userRequest: 'Implement change' },
    verification,
    engineering: { repositoryContext, safeEdit, verification },
    engineeringRequest: {
      userRequest: 'Implement change',
      plan: PLAN,
      verificationWorkspaceRoot: 'C:/workspace/project',
      verificationFrameworks: ['TypeScript'],
    },
  });
  return { counts, registry, sequence };
}

function clock() {
  const values = [5_000, 5_250];
  return { now: () => values.shift() };
}

async function execute(registry, approvalOverride) {
  const current = mission();
  const approval = approvalOverride ?? reviewer.approve(current, true);
  return new MissionExecutionEngine().executeOne(
    approval,
    current,
    { clock: clock(), executor: registry }
  );
}

test('runs the complete engineering path once through production composition', async () => {
  const composed = runtime();
  const result = await execute(composed.registry);

  assert.deepEqual(composed.sequence, ['context', 'proposals', 'safe_edit', 'verification']);
  assert.deepEqual(composed.counts, {
    context: 1, proposals: 1, safeEdit: 1, verification: 1,
  });
  assert.equal(result.stepResult.status, MissionStepStatus.Completed);
  assert.equal(result.mission.steps[1].status, MissionStepStatus.Pending);
  assert.equal(result.mission.currentStepId, 'next');
  assert.equal(result.mission.status, MissionStatus.Running);
});

test('rejects approval before repository context analysis', async () => {
  const composed = runtime();
  const current = mission();
  const denied = { ...reviewer.approve(current, true), explicitlyApproved: false };
  await assert.rejects(
    () => new MissionExecutionEngine().executeOne(
      denied,
      current,
      { clock: clock(), executor: composed.registry }
    ),
    (error) => error instanceof MissionExecutionError &&
      error.code === 'MISSION_NOT_APPROVED'
  );
  assert.deepEqual(composed.counts, {
    context: 0, proposals: 0, safeEdit: 0, verification: 0,
  });
});

test('SafeEdit failure stops the registry path before verification', async () => {
  const composed = runtime({ safeEditFailure: true });
  const result = await execute(composed.registry);

  assert.deepEqual(composed.counts, {
    context: 1, proposals: 1, safeEdit: 1, verification: 0,
  });
  assert.equal(result.stepResult.status, MissionStepStatus.Failed);
  assert.equal(result.stepResult.error, 'SafeEdit failed.');
});

test('verification failure returns a failed step through the registry path', async () => {
  const composed = runtime({
    verificationReport: report({ status: 'failed', errors: ['Verification failed.'] }),
  });
  const result = await execute(composed.registry);

  assert.deepEqual(composed.counts, {
    context: 1, proposals: 1, safeEdit: 1, verification: 1,
  });
  assert.equal(result.stepResult.status, MissionStepStatus.Failed);
  assert.equal(result.stepResult.error, 'Verification failed.');
});

test('missing engineering registration returns a structured registry error', () => {
  const current = mission();
  assert.throws(() => new ExecutorRegistry().resolve(current.steps[0]), (error) => {
    assert.ok(error instanceof ExecutorRegistryError);
    assert.equal(error.code, 'EXECUTOR_NOT_FOUND');
    assert.equal(error.executorType, 'engineering');
    return true;
  });
});

test('missing engineering dependencies return a structured composition error', () => {
  assert.throws(() => createExecutorRegistry({}), (error) => {
    assert.ok(error instanceof ExecutorCompositionError);
    assert.equal(error.code, 'MISSING_ENGINEERING_DEPENDENCIES');
    return true;
  });
});
