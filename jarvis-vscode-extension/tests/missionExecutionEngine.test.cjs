const assert = require('node:assert/strict');
const test = require('node:test');
const { MissionExecutionEngine, MissionExecutionError } = require(
  '../out/execution/MissionExecutionEngine'
);
const { MissionPlannerService } = require('../out/planner/MissionPlannerService');
const { createMissionStep, MissionStatus, MissionStepStatus } = require(
  '../out/planner/domain/Mission'
);
const { MissionReviewService } = require('../out/review/MissionReviewService');

const planner = new MissionPlannerService('2026-07-22T12:00:00.000Z');
const reviewer = new MissionReviewService();

function plannedMission(stepOverrides = [], missionOverrides = {}) {
  const base = planner.plan('Update documentation');
  const first = createMissionStep({ id: 'step-1', title: 'First', order: 1 });
  const second = createMissionStep({
    id: 'step-2',
    title: 'Second',
    order: 2,
    dependsOn: ['step-1'],
  });
  const steps = [first, second].map((step, index) => ({
    ...step,
    ...(stepOverrides[index] ?? {}),
  }));
  return {
    ...base,
    steps,
    currentStepId: steps[0].id,
    ...missionOverrides,
  };
}

function clock(...values) {
  let index = 0;
  return {
    calls: () => index,
    now: () => values[index++],
  };
}

function executionContext(options = {}) {
  const calls = [];
  const executionClock = options.clock ?? clock(1_000, 1_250);
  const executor = options.executor ?? {
    async execute(step, context) {
      calls.push({ step, context });
      return {
        summary: 'Step completed.',
        diagnostics: ['clean'],
        outputs: { artifact: 'result' },
      };
    },
  };
  return {
    context: { clock: executionClock, executor, logger: options.logger, data: { mode: 'test' } },
    calls,
    clock: executionClock,
  };
}

function approved(mission) {
  return reviewer.approve(mission, true);
}

async function expectExecutionError(action, code) {
  await assert.rejects(action, (error) => {
    assert.ok(error instanceof MissionExecutionError);
    assert.equal(error.code, code);
    return true;
  });
}

test('executes exactly one step successfully and selects the next step', async () => {
  const mission = plannedMission();
  const injected = executionContext();
  const result = await new MissionExecutionEngine().executeOne(
    approved(mission), mission, injected.context
  );

  assert.equal(injected.calls.length, 1);
  assert.equal(injected.calls[0].step.id, 'step-1');
  assert.equal(injected.calls[0].step.status, MissionStepStatus.Active);
  assert.equal(injected.calls[0].context.data.mode, 'test');
  assert.equal(result.mission.steps[0].status, MissionStepStatus.Completed);
  assert.equal(result.mission.steps[1].status, MissionStepStatus.Pending);
  assert.equal(result.mission.currentStepId, 'step-2');
  assert.equal(result.mission.status, MissionStatus.Running);
  assert.deepEqual(result.stepResult.outputs, { artifact: 'result' });
});

test('records one failed attempt without retrying, replanning, or continuing', async () => {
  const mission = plannedMission();
  let attempts = 0;
  const injected = executionContext({
    executor: {
      async execute() {
        attempts++;
        throw new Error('deterministic failure');
      },
    },
  });
  const result = await new MissionExecutionEngine().executeOne(
    approved(mission), mission, injected.context
  );

  assert.equal(attempts, 1);
  assert.equal(result.stepResult.status, MissionStepStatus.Failed);
  assert.equal(result.stepResult.error, 'deterministic failure');
  assert.equal(result.mission.steps[0].failureReason, 'deterministic failure');
  assert.equal(result.mission.steps[1].status, MissionStepStatus.Pending);
  assert.equal(result.mission.status, MissionStatus.Running);
  assert.equal(result.mission.analysis, mission.analysis);
});

test('rejects an incomplete dependency before calling the executor', async () => {
  const mission = plannedMission([], { currentStepId: 'step-2' });
  const injected = executionContext();
  await expectExecutionError(
    () => new MissionExecutionEngine().executeOne(approved(mission), mission, injected.context),
    'DEPENDENCY_INCOMPLETE'
  );
  assert.equal(injected.calls.length, 0);
});

const invalidStepStatuses = [
  [MissionStepStatus.Blocked, 'STEP_BLOCKED'],
  [MissionStepStatus.Completed, 'STEP_ALREADY_COMPLETED'],
  [MissionStepStatus.Active, 'STEP_ALREADY_ACTIVE'],
  [MissionStepStatus.Failed, 'STEP_ALREADY_FAILED'],
  [MissionStepStatus.Skipped, 'STEP_SKIPPED'],
];

invalidStepStatuses.forEach(([status, code]) => {
  test(`rejects a current ${status} step with a structured error`, async () => {
    const mission = plannedMission([{ status }]);
    const injected = executionContext();
    await expectExecutionError(
      () => new MissionExecutionEngine().executeOne(approved(mission), mission, injected.context),
      code
    );
    assert.equal(injected.calls.length, 0);
  });
});

test('completes the mission when its final pending step completes', async () => {
  const mission = plannedMission(
    [{ status: MissionStepStatus.Completed, completedAt: '1970-01-01T00:00:00.500Z' }],
    { currentStepId: 'step-2' }
  );
  const injected = executionContext();
  const result = await new MissionExecutionEngine().executeOne(
    approved(mission), mission, injected.context
  );

  assert.equal(result.mission.status, MissionStatus.Completed);
  assert.equal(result.mission.currentStepId, null);
  assert.ok(result.mission.steps.every((step) => step.status === MissionStepStatus.Completed));
});

test('uses only the injected clock and calculates duration', async () => {
  const mission = plannedMission();
  const injectedClock = clock(10_000, 10_875);
  const injected = executionContext({ clock: injectedClock });
  const result = await new MissionExecutionEngine().executeOne(
    approved(mission), mission, injected.context
  );

  assert.equal(injectedClock.calls(), 2);
  assert.equal(result.stepResult.startedAt, '1970-01-01T00:00:10.000Z');
  assert.equal(result.stepResult.completedAt, '1970-01-01T00:00:10.875Z');
  assert.equal(result.stepResult.durationMs, 875);
  assert.equal(result.mission.updatedAt, result.stepResult.completedAt);
});

test('uses the injected logger without requiring one', async () => {
  const messages = [];
  const mission = plannedMission();
  const injected = executionContext({ logger: { log: (message) => messages.push(message) } });
  await new MissionExecutionEngine().executeOne(approved(mission), mission, injected.context);
  assert.equal(messages.length, 2);
});

test('rejects missing current step, approval, review, and blocked review', async () => {
  const mission = plannedMission();
  const injected = executionContext();
  const engine = new MissionExecutionEngine();
  await expectExecutionError(
    () => engine.executeOne(approved({ ...mission, currentStepId: null }), { ...mission, currentStepId: null }, injected.context),
    'CURRENT_STEP_MISSING'
  );
  await expectExecutionError(
    () => engine.executeOne({ ...approved(mission), explicitlyApproved: false }, mission, injected.context),
    'MISSION_NOT_APPROVED'
  );
  await expectExecutionError(
    () => engine.executeOne({ mission, explicitlyApproved: true }, mission, injected.context),
    'REVIEW_MISSING'
  );
  const approval = approved(mission);
  await expectExecutionError(
    () => engine.executeOne({
      ...approval,
      review: { ...approval.review, status: 'blocked', blockers: [{ code: 'MISSING_CONTEXT', message: 'Missing.' }] },
    }, mission, injected.context),
    'MISSION_BLOCKED'
  );
});

for (const status of [MissionStatus.Completed, MissionStatus.Failed, MissionStatus.Cancelled, MissionStatus.Paused]) {
  test(`rejects mission status ${status} before acquiring step execution`, async () => {
    const mission = plannedMission([], { status });
    const injected = executionContext();
    await expectExecutionError(
      () => new MissionExecutionEngine().executeOne(approved(mission), mission, injected.context),
      'MISSION_NOT_EXECUTABLE'
    );
    assert.equal(injected.calls.length, 0);
  });
}
