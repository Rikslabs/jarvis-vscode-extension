const assert = require('node:assert/strict');
const test = require('node:test');
const {
  MissionComplexity,
  MissionRisk,
  MissionType,
} = require('../out/planner/MissionAnalysis');
const {
  MissionPlannerError,
  MissionPlannerService,
} = require('../out/planner/MissionPlannerService');
const {
  MissionStatus,
  MissionStepStatus,
  createMission,
} = require('../out/planner/domain/Mission');
const { validateMission } = require('../out/planner/domain/MissionValidation');

const PLANNING_TIMESTAMP = '2026-07-22T12:00:00.000Z';

function planner() {
  return new MissionPlannerService(PLANNING_TIMESTAMP);
}

function assertPlan(objective, expectedType) {
  const planned = planner().plan(objective);
  assert.equal(planned.analysis.missionType, expectedType);
  assert.equal(planned.status, MissionStatus.Ready);
  assert.ok(planned.steps.length > 0);
  assert.equal(planned.currentStepId, planned.steps[0].id);
  assert.ok(planned.steps.every((step) => step.status === MissionStepStatus.Pending));
  assert.deepEqual(validateMission(planned), { valid: true, errors: [] });
  return planned;
}

test('plans a feature mission', () => {
  const planned = assertPlan('Add OAuth login', MissionType.Feature);
  assert.equal(planned.analysis.complexity, MissionComplexity.Medium);
  assert.equal(planned.analysis.risk, MissionRisk.Medium);
  assert.equal(planned.analysis.executionReady, true);
});

test('plans a bug-fix mission', () => {
  const planned = assertPlan('Fix memory leak', MissionType.BugFix);
  assert.equal(planned.analysis.risk, MissionRisk.Medium);
});

test('plans a refactor mission', () => {
  assertPlan('Refactor authentication', MissionType.Refactor);
});

test('plans a security mission with high risk', () => {
  const planned = assertPlan(
    'Harden token storage against credential theft',
    MissionType.Security
  );
  assert.equal(planned.analysis.complexity, MissionComplexity.High);
  assert.equal(planned.analysis.risk, MissionRisk.High);
});

test('plans research as not execution-ready with a reason', () => {
  const planned = assertPlan(
    'Investigate database options',
    MissionType.Research
  );
  assert.equal(planned.analysis.executionReady, false);
  assert.match(planned.analysis.notReadyReason, /Research findings/);
});

test('classifies objectives with multiple engineering concerns as mixed', () => {
  const planned = assertPlan(
    'Add caching and improve tests',
    MissionType.Mixed
  );
  assert.equal(planned.analysis.risk, MissionRisk.High);
  assert.equal(planned.analysis.executionReady, false);
  assert.match(planned.analysis.notReadyReason, /multiple engineering concerns/);
});

test('estimates all complexity levels and matching step counts', () => {
  const low = planner().plan('Update documentation');
  const medium = planner().plan('Add OAuth login');
  const high = planner().plan('Improve system performance');
  const veryHigh = planner().plan('Secure a system-wide data migration');

  assert.deepEqual(
    [low, medium, high, veryHigh].map((mission) => [
      mission.analysis.complexity,
      mission.analysis.estimatedStepCount,
    ]),
    [
      [MissionComplexity.Low, 5],
      [MissionComplexity.Medium, 7],
      [MissionComplexity.High, 8],
      [MissionComplexity.VeryHigh, 9],
    ]
  );
  assert.equal(veryHigh.analysis.executionReady, false);
});

test('raises risk for sensitive operational objectives', () => {
  assert.equal(planner().plan('Update documentation').analysis.risk, MissionRisk.Low);
  assert.equal(planner().plan('Add profile avatars').analysis.risk, MissionRisk.Medium);
  assert.equal(
    planner().plan('Add production payment support').analysis.risk,
    MissionRisk.High
  );
});

test('generates stable ordered ids and a valid dependency graph without orphans', () => {
  const planned = planner().plan('Add OAuth login');
  const ids = new Set(planned.steps.map((step) => step.id));

  assert.deepEqual(planned.steps.map((step) => step.order), [1, 2, 3, 4, 5, 6, 7]);
  assert.equal(ids.size, planned.steps.length);
  planned.steps.forEach((step, index) => {
    assert.match(step.id, new RegExp(`-step-${String(index + 1).padStart(2, '0')}-`));
    if (index === 0) assert.deepEqual(step.dependsOn, []);
    else assert.ok(step.dependsOn.length > 0);
    step.dependsOn.forEach((dependencyId) => assert.equal(ids.has(dependencyId), true));
  });
  assert.equal(validateMission(planned).valid, true);
});

test('produces deeply equal plans for repeated identical input', () => {
  const service = planner();
  const first = service.plan('  Add   OAuth login  ');
  const second = service.plan('Add OAuth login');

  assert.deepEqual(first, second);
  assert.equal(first.id, second.id);
  assert.deepEqual(
    first.steps.map((step) => step.id),
    second.steps.map((step) => step.id)
  );
});

test('populates deterministic planner and analysis metadata', () => {
  const planned = planner().plan('Improve tests');

  assert.equal(planned.metadata.analysisVersion, '1');
  assert.equal(planned.metadata.plannerVersion, '0.7.0-stage2');
  assert.equal(planned.metadata.createdBy, 'jarvis-mission-planner');
  assert.equal(planned.metadata.planningTimestamp, PLANNING_TIMESTAMP);
  assert.equal(planned.metadata.estimatedComplexity, planned.analysis.complexity);
  assert.equal(planned.metadata.estimatedRisk, planned.analysis.risk);
  assert.equal(planned.createdAt, PLANNING_TIMESTAMP);
  assert.equal(planned.updatedAt, PLANNING_TIMESTAMP);
  assert.ok(planned.analysis.planningConfidence >= 0);
  assert.ok(planned.analysis.planningConfidence <= 100);
});

test('rejects empty objectives with a structured planner error', () => {
  assert.throws(() => planner().plan('   '), (error) => {
    assert.ok(error instanceof MissionPlannerError);
    assert.equal(error.code, 'empty_objective');
    assert.deepEqual(error.validationErrors, []);
    return true;
  });
});

test('returns structured planner errors for invalid mission output', () => {
  const invalid = createMission({
    id: 'invalid-mission',
    title: '',
    objective: 'Validate an invalid plan',
    createdAt: PLANNING_TIMESTAMP,
  });

  assert.throws(() => planner().validatePlan(invalid), (error) => {
    assert.ok(error instanceof MissionPlannerError);
    assert.equal(error.code, 'invalid_plan');
    assert.equal(error.validationErrors[0].code, 'empty_mission_title');
    assert.match(error.message, /1 error/);
    return true;
  });
});
