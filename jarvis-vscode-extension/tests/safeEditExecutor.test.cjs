const assert = require('node:assert/strict');
const test = require('node:test');
const { MissionExecutionEngine } = require('../out/execution/MissionExecutionEngine');
const { SafeEditExecutor } = require('../out/execution/SafeEditExecutor');
const { MissionPlannerService } = require('../out/planner/MissionPlannerService');
const { createMissionStep, MissionStatus, MissionStepStatus } = require(
  '../out/planner/domain/Mission'
);
const { MissionReviewService } = require('../out/review/MissionReviewService');

const planner = new MissionPlannerService('2026-07-22T12:00:00.000Z');
const reviewer = new MissionReviewService();

function mission() {
  const planned = planner.plan('Update documentation');
  const first = createMissionStep({ id: 'safe-edit', title: 'Apply safe edit', order: 1 });
  const second = createMissionStep({
    id: 'follow-up',
    title: 'Follow-up step',
    order: 2,
    dependsOn: ['safe-edit'],
  });
  return { ...planned, steps: [first, second], currentStepId: first.id };
}

function proposal() {
  return {
    path: 'src/example.ts',
    action: 'modify',
    originalContent: 'old',
    proposedContent: 'new',
  };
}

function clock() {
  const values = [1_000, 1_200];
  return { now: () => values.shift() };
}

test('executes one successful SafeEdit action and returns its step result', async () => {
  const calls = [];
  const safeEdit = {
    async apply(...args) { calls.push(args); },
  };
  const executor = new SafeEditExecutor(safeEdit, {
    proposals: [proposal()],
    userRequest: 'Update the example safely',
  });
  const current = mission();
  const result = await new MissionExecutionEngine().executeOne(
    reviewer.approve(current, true),
    current,
    { clock: clock(), executor }
  );

  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].slice(0, 2), [[proposal()], 'Update the example safely']);
  assert.equal(calls[0][2](), true);
  assert.equal(result.stepResult.status, MissionStepStatus.Completed);
  assert.equal(result.stepResult.summary, 'Applied 1 SafeEdit proposal(s).');
  assert.deepEqual(result.stepResult.outputs, { affectedFileCount: 1 });
});

test('turns one SafeEdit failure into a failed step without retry', async () => {
  let calls = 0;
  const executor = new SafeEditExecutor({
    async apply() {
      calls++;
      throw new Error('SafeEdit rejected the proposal');
    },
  }, { proposals: [proposal()], userRequest: 'Update safely' });
  const current = mission();
  const result = await new MissionExecutionEngine().executeOne(
    reviewer.approve(current, true),
    current,
    { clock: clock(), executor }
  );

  assert.equal(calls, 1);
  assert.equal(result.stepResult.status, MissionStepStatus.Failed);
  assert.equal(result.stepResult.error, 'SafeEdit rejected the proposal');
  assert.equal(result.mission.steps[0].failureReason, 'SafeEdit rejected the proposal');
  assert.equal(result.mission.status, MissionStatus.Running);
});

test('does not automatically execute or continue to the next mission step', async () => {
  let calls = 0;
  const executor = new SafeEditExecutor({
    async apply() { calls++; },
  }, { proposals: [proposal()], userRequest: 'Update safely' });
  const current = mission();
  const result = await new MissionExecutionEngine().executeOne(
    reviewer.approve(current, true),
    current,
    { clock: clock(), executor }
  );

  assert.equal(calls, 1);
  assert.equal(result.mission.steps[0].status, MissionStepStatus.Completed);
  assert.equal(result.mission.steps[1].status, MissionStepStatus.Pending);
  assert.equal(result.mission.currentStepId, 'follow-up');
  assert.equal(result.mission.status, MissionStatus.Running);
});
