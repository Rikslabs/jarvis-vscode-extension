const assert = require('node:assert/strict');
const test = require('node:test');
const { MissionExecutionEngine } = require('../out/execution/MissionExecutionEngine');
const { VerificationExecutor } = require('../out/execution/VerificationExecutor');
const { MissionPlannerService } = require('../out/planner/MissionPlannerService');
const { createMissionStep, MissionStatus, MissionStepStatus } = require(
  '../out/planner/domain/Mission'
);
const { MissionReviewService } = require('../out/review/MissionReviewService');

const planner = new MissionPlannerService('2026-07-22T12:00:00.000Z');
const reviewer = new MissionReviewService();

function mission() {
  const planned = planner.plan('Update documentation');
  const verify = createMissionStep({ id: 'verify', title: 'Verify change', order: 1 });
  const next = createMissionStep({
    id: 'next',
    title: 'Next step',
    order: 2,
    dependsOn: ['verify'],
  });
  return { ...planned, steps: [verify, next], currentStepId: verify.id };
}

function report(overrides = {}) {
  return {
    status: 'passed',
    duration: 0.2,
    checks: [{
      name: 'Tests',
      status: 'passed',
      command: 'npm test',
      duration: 0.2,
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
  const values = [2_000, 2_300];
  return { now: () => values.shift() };
}

test('executes one successful verification and returns its result', async () => {
  const calls = [];
  const verificationReport = report({ warnings: ['Informational warning'] });
  const executor = new VerificationExecutor({
    async verify(...args) {
      calls.push(args);
      return verificationReport;
    },
  }, {
    affectedPaths: ['src/example.ts'],
    workspaceRoot: 'C:/workspace/project',
    frameworks: ['TypeScript'],
  });
  const current = mission();
  const result = await new MissionExecutionEngine().executeOne(
    reviewer.approve(current, true),
    current,
    { clock: clock(), executor }
  );

  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0], [
    ['src/example.ts'],
    'C:/workspace/project',
    ['TypeScript'],
  ]);
  assert.equal(result.stepResult.status, MissionStepStatus.Completed);
  assert.equal(result.stepResult.summary, 'Verification passed with 1 check(s).');
  assert.deepEqual(result.stepResult.diagnostics, ['Informational warning']);
  assert.equal(result.stepResult.outputs.verificationStatus, 'passed');
});

test('turns one failed verification report into a failed step without retry', async () => {
  let calls = 0;
  const executor = new VerificationExecutor({
    async verify() {
      calls++;
      return report({
        status: 'failed',
        checks: [],
        errors: ['Tests failed.'],
      });
    },
  });
  const current = mission();
  const result = await new MissionExecutionEngine().executeOne(
    reviewer.approve(current, true),
    current,
    { clock: clock(), executor }
  );

  assert.equal(calls, 1);
  assert.equal(result.stepResult.status, MissionStepStatus.Failed);
  assert.equal(result.stepResult.error, 'Tests failed.');
  assert.equal(result.mission.steps[0].failureReason, 'Tests failed.');
  assert.equal(result.mission.status, MissionStatus.Running);
});

test('does not automatically verify or continue to the next mission step', async () => {
  let calls = 0;
  const executor = new VerificationExecutor({
    async verify() {
      calls++;
      return report();
    },
  });
  const current = mission();
  const result = await new MissionExecutionEngine().executeOne(
    reviewer.approve(current, true),
    current,
    { clock: clock(), executor }
  );

  assert.equal(calls, 1);
  assert.equal(result.mission.steps[0].status, MissionStepStatus.Completed);
  assert.equal(result.mission.steps[1].status, MissionStepStatus.Pending);
  assert.equal(result.mission.currentStepId, 'next');
  assert.equal(result.mission.status, MissionStatus.Running);
});
