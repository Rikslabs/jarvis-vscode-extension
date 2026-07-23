const assert = require('node:assert/strict');
const test = require('node:test');
const { ExecutorRegistry, ExecutorRegistryError } = require(
  '../out/execution/ExecutorRegistry'
);
const { SafeEditExecutor } = require('../out/execution/SafeEditExecutor');
const { VerificationExecutor } = require('../out/execution/VerificationExecutor');
const { MissionExecutionEngine } = require('../out/execution/MissionExecutionEngine');
const { MissionPlannerService } = require('../out/planner/MissionPlannerService');
const { createMissionStep, MissionStepStatus } = require('../out/planner/domain/Mission');
const { MissionReviewService } = require('../out/review/MissionReviewService');

function step(metadata = {}) {
  return createMissionStep({
    id: 'step-1',
    title: 'Execute capability',
    order: 1,
    metadata,
  });
}

const context = { clock: { now: () => 1_000 } };

test('registers and resolves an executor by normalized capability', () => {
  const executor = { async execute() { return { summary: 'done' }; } };
  const registry = new ExecutorRegistry();
  registry.register(' Safe-Edit ', executor);

  assert.equal(registry.resolve(step({ capability: 'SAFE-EDIT' })), executor);
});

test('resolves by step type when capability is absent and delegates once', async () => {
  let calls = 0;
  const executor = {
    async execute(executedStep, executionContext) {
      calls++;
      assert.equal(executedStep.id, 'step-1');
      assert.equal(executionContext, context);
      return { summary: 'verified' };
    },
  };
  const registry = new ExecutorRegistry([{ type: 'verification', executor }]);

  assert.deepEqual(await registry.execute(step({ type: 'verification' }), context), {
    summary: 'verified',
  });
  assert.equal(calls, 1);
});

test('returns a structured error when no executor is registered', () => {
  const registry = new ExecutorRegistry();
  assert.throws(() => registry.resolve(step({ capability: 'unknown' })), (error) => {
    assert.ok(error instanceof ExecutorRegistryError);
    assert.equal(error.code, 'EXECUTOR_NOT_FOUND');
    assert.equal(error.executorType, 'unknown');
    assert.equal(error.stepId, 'step-1');
    return true;
  });
});

test('returns structured errors for missing types and duplicate registrations', () => {
  const executor = { async execute() { return { summary: 'done' }; } };
  const registry = new ExecutorRegistry([{ type: 'verification', executor }]);
  assert.throws(
    () => registry.resolve(step()),
    (error) => error instanceof ExecutorRegistryError &&
      error.code === 'STEP_EXECUTOR_TYPE_MISSING'
  );
  assert.throws(
    () => registry.register('VERIFICATION', executor),
    (error) => error instanceof ExecutorRegistryError &&
      error.code === 'EXECUTOR_ALREADY_REGISTERED'
  );
});

test('resolves an injected SafeEditExecutor', () => {
  const safeEdit = new SafeEditExecutor(
    { async apply() {} },
    { proposals: [], userRequest: 'Apply safe edit' }
  );
  const registry = new ExecutorRegistry([{ type: 'safe-edit', executor: safeEdit }]);

  assert.equal(registry.resolve(step({ capability: 'safe-edit' })), safeEdit);
});

test('resolves an injected VerificationExecutor', () => {
  const verification = new VerificationExecutor({
    async verify() {
      return {
        status: 'passed',
        duration: 0,
        checks: [],
        warnings: [],
        errors: [],
        logs: [],
        execution: { kind: 'static', status: 'not_required' },
      };
    },
  });
  const registry = new ExecutorRegistry([
    { type: 'verification', executor: verification },
  ]);

  assert.equal(registry.resolve(step({ type: 'verification' })), verification);
});

test('lets the execution engine discover and invoke only the current capability', async () => {
  let safeEditCalls = 0;
  let verificationCalls = 0;
  const registry = new ExecutorRegistry([
    {
      type: 'safe-edit',
      executor: { async execute() { safeEditCalls++; return { summary: 'edited' }; } },
    },
    {
      type: 'verification',
      executor: { async execute() { verificationCalls++; return { summary: 'verified' }; } },
    },
  ]);
  const base = new MissionPlannerService('2026-07-22T12:00:00.000Z')
    .plan('Update documentation');
  const edit = step({ capability: 'safe-edit' });
  const verify = createMissionStep({
    id: 'step-2',
    title: 'Verify',
    order: 2,
    dependsOn: [edit.id],
    metadata: { capability: 'verification' },
  });
  const mission = { ...base, steps: [edit, verify], currentStepId: edit.id };
  const approval = new MissionReviewService().approve(mission, true);
  const times = [1_000, 1_100];

  const result = await new MissionExecutionEngine().executeOne(
    approval,
    mission,
    { executor: registry, clock: { now: () => times.shift() } }
  );

  assert.equal(safeEditCalls, 1);
  assert.equal(verificationCalls, 0);
  assert.equal(result.mission.steps[0].status, MissionStepStatus.Completed);
  assert.equal(result.mission.steps[1].status, MissionStepStatus.Pending);
});
