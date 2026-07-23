const assert = require('node:assert/strict');
const test = require('node:test');
const {
  ENGINEERING_EXECUTION_EVENT_SINK,
  EngineeringExecutionError,
  EngineeringExecutor,
} = require('../out/execution/EngineeringExecutor');
const { MissionExecutionEngine } = require('../out/execution/MissionExecutionEngine');
const { MissionPlannerService } = require('../out/planner/MissionPlannerService');
const { createMissionStep, MissionStatus, MissionStepStatus } = require(
  '../out/planner/domain/Mission'
);
const { MissionReviewService } = require('../out/review/MissionReviewService');

const planner = new MissionPlannerService('2026-07-22T12:00:00.000Z');
const reviewer = new MissionReviewService();
const PLAN = {
  summary: 'Update example',
  risk: 'low',
  files: [{ path: 'src/example.ts', action: 'modify', reason: 'Implement change' }],
  steps: ['Update example'],
  warnings: [],
};
const PROPOSALS = [{
  path: 'src/example.ts',
  action: 'modify',
  originalContent: 'old',
  proposedContent: 'new',
}];

function mission() {
  const planned = planner.plan('Update documentation');
  const engineering = createMissionStep({
    id: 'engineering',
    title: 'Perform engineering change',
    order: 1,
    metadata: { capability: 'engineering' },
  });
  const next = createMissionStep({
    id: 'next',
    title: 'Next step',
    order: 2,
    dependsOn: [engineering.id],
  });
  return { ...planned, steps: [engineering, next], currentStepId: engineering.id };
}

function verificationReport(overrides = {}) {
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

function harness(overrides = {}) {
  const calls = { analysis: 0, proposal: 0, safeEdit: 0, verification: 0 };
  const sequence = [];
  const dependencies = {
    repositoryContext: {
      async getModelContext(request) {
        calls.analysis++;
        sequence.push('analysis');
        if (overrides.analysisError) throw overrides.analysisError;
        return overrides.analysis ?? {
          repositoryContext: 'sanitized repository context',
          activeFile: null,
          selectedText: null,
          relevantSearchResults: [],
          warnings: ['Context was bounded.'],
        };
      },
    },
    safeEdit: {
      async generateProposals(plan, repositoryContext, request) {
        calls.proposal++;
        sequence.push('proposal');
        assert.equal(plan, PLAN);
        assert.equal(repositoryContext, 'sanitized repository context');
        assert.equal(request, 'Implement the approved change');
        if (overrides.proposalError) throw overrides.proposalError;
        return PROPOSALS;
      },
      async apply(proposals, request, shouldContinue) {
        calls.safeEdit++;
        sequence.push('safe_edit');
        assert.equal(proposals, PROPOSALS);
        assert.equal(request, 'Implement the approved change');
        assert.equal(shouldContinue(), true);
        if (overrides.safeEditError) throw overrides.safeEditError;
      },
    },
    verification: {
      async verify(paths, root, frameworks) {
        calls.verification++;
        sequence.push('verification');
        assert.deepEqual(paths, ['src/example.ts']);
        assert.equal(root, 'C:/workspace/project');
        assert.deepEqual(frameworks, ['TypeScript']);
        if (overrides.verificationError) throw overrides.verificationError;
        return overrides.verification ?? verificationReport();
      },
    },
  };
  const executor = new EngineeringExecutor(dependencies, {
    userRequest: 'Implement the approved change',
    plan: PLAN,
    verificationWorkspaceRoot: 'C:/workspace/project',
    verificationFrameworks: ['TypeScript'],
  });
  return { calls, executor, sequence };
}

function clock() {
  const values = [4_000, 4_500];
  return { now: () => values.shift() };
}

async function execute(executor) {
  const current = mission();
  return new MissionExecutionEngine().executeOne(
    reviewer.approve(current, true),
    current,
    { clock: clock(), executor }
  );
}

test('executes one complete engineering step in the required sequence', async () => {
  const { calls, executor, sequence } = harness();
  const result = await execute(executor);

  assert.deepEqual(sequence, ['analysis', 'proposal', 'safe_edit', 'verification']);
  assert.deepEqual(calls, { analysis: 1, proposal: 1, safeEdit: 1, verification: 1 });
  assert.equal(result.stepResult.status, MissionStepStatus.Completed);
  assert.deepEqual(result.stepResult.diagnostics, ['Context was bounded.']);
  assert.deepEqual(result.stepResult.outputs.affectedPaths, ['src/example.ts']);
  assert.equal(result.stepResult.outputs.proposalCount, 1);
  assert.equal(result.stepResult.outputs.verificationStatus, 'passed');
  assert.equal(result.mission.steps[1].status, MissionStepStatus.Pending);
  assert.equal(result.mission.status, MissionStatus.Running);
});

test('stops immediately after repository analysis failure', async () => {
  const harnessed = harness({ analysisError: new Error('Analysis failed.') });
  const result = await execute(harnessed.executor);
  assert.deepEqual(harnessed.calls, {
    analysis: 1, proposal: 0, safeEdit: 0, verification: 0,
  });
  assert.equal(result.stepResult.status, MissionStepStatus.Failed);
  assert.equal(result.stepResult.error, 'Analysis failed.');
});

test('stops immediately after proposal generation failure', async () => {
  const harnessed = harness({ proposalError: new Error('Proposal failed.') });
  const result = await execute(harnessed.executor);
  assert.deepEqual(harnessed.calls, {
    analysis: 1, proposal: 1, safeEdit: 0, verification: 0,
  });
  assert.equal(result.stepResult.error, 'Proposal failed.');
});

test('stops after SafeEdit failure without invoking verification', async () => {
  const harnessed = harness({ safeEditError: new Error('SafeEdit failed.') });
  const result = await execute(harnessed.executor);
  assert.deepEqual(harnessed.calls, {
    analysis: 1, proposal: 1, safeEdit: 1, verification: 0,
  });
  assert.equal(result.stepResult.error, 'SafeEdit failed.');
});

test('records a non-passing verification as a failed engineering step', async () => {
  const harnessed = harness({
    verification: verificationReport({
      status: 'failed',
      checks: [],
      errors: ['Verification failed.'],
    }),
  });
  const result = await execute(harnessed.executor);
  assert.deepEqual(harnessed.calls, {
    analysis: 1, proposal: 1, safeEdit: 1, verification: 1,
  });
  assert.equal(result.stepResult.status, MissionStepStatus.Failed);
  assert.equal(result.stepResult.error, 'Verification failed.');
});

test('emits real ordered lifecycle events without exposing failure details', async () => {
  const success = harness();
  const successEvents = [];
  let now = 1_000;
  await success.executor.execute(mission().steps[0], {
    clock: { now: () => (now += 10) },
    data: { [ENGINEERING_EXECUTION_EVENT_SINK]: { emit: (event) => successEvents.push(event) } },
  });
  assert.deepEqual(successEvents.map((event) => [event.phase, event.status]), [
    ['analyzing', 'active'], ['proposing', 'active'], ['applying', 'active'],
    ['verifying', 'active'], ['completed', 'completed'],
  ]);

  const failure = harness({ proposalError: new Error('secret-token-should-not-stream') });
  const failureEvents = [];
  await assert.rejects(() => failure.executor.execute(mission().steps[0], {
    clock: { now: () => (now += 10) },
    data: { [ENGINEERING_EXECUTION_EVENT_SINK]: { emit: (event) => failureEvents.push(event) } },
  }), EngineeringExecutionError);
  assert.deepEqual(failureEvents.map((event) => event.phase), ['analyzing', 'proposing', 'failed']);
  assert.equal(JSON.stringify(failureEvents).includes('secret-token-should-not-stream'), false);
});

test('rejects missing context with a structured error before proposal generation', async () => {
  const harnessed = harness({
    analysis: {
      repositoryContext: '   ',
      activeFile: null,
      selectedText: null,
      relevantSearchResults: [],
      warnings: [],
    },
  });
  await assert.rejects(
    () => harnessed.executor.execute(mission().steps[0], { clock: clock() }),
    (error) => error instanceof EngineeringExecutionError &&
      error.code === 'MISSING_REPOSITORY_CONTEXT' &&
      error.stage === 'analysis'
  );
  assert.deepEqual(harnessed.calls, {
    analysis: 1, proposal: 0, safeEdit: 0, verification: 0,
  });
});

test('preserves service-owned context and SafeEdit security boundaries', async () => {
  const harnessed = harness();
  await execute(harnessed.executor);
  assert.deepEqual(harnessed.sequence, ['analysis', 'proposal', 'safe_edit', 'verification']);
  assert.equal(harnessed.calls.analysis, 1);
  assert.equal(harnessed.calls.proposal, 1);
  assert.equal(harnessed.calls.safeEdit, 1);
});
