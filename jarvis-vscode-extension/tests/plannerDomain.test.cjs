const assert = require('node:assert/strict');
const test = require('node:test');
const {
  MissionStatus,
  MissionStepStatus,
  createMission,
  createMissionStep,
} = require('../out/planner/domain/Mission');
const {
  MissionValidationError,
  validateMission,
  validateMissionIds,
} = require('../out/planner/domain/MissionValidation');
const { MissionStateMachine } = require('../out/planner/domain/MissionStateMachine');

const CREATED_AT = '2026-07-22T00:00:00.000Z';
const TRANSITIONED_AT = '2026-07-22T00:01:00.000Z';

function step(overrides = {}) {
  return createMissionStep({
    id: 'step-1',
    title: 'First step',
    description: 'Prepare the plan',
    order: 1,
    metadata: { owner: 'planner' },
    ...overrides,
  });
}

function mission(overrides = {}) {
  return {
    ...createMission({
      id: 'mission-1',
      title: 'Plan a mission',
      objective: 'Create a validated multi-step plan',
      createdAt: CREATED_AT,
      steps: [step()],
      metadata: { source: 'test' },
    }),
    ...overrides,
  };
}

function assertValidationError(action, code) {
  assert.throws(action, (error) => {
    assert.ok(error instanceof MissionValidationError);
    assert.equal(error.issue.code, code);
    assert.equal(error.message, error.issue.message);
    return true;
  });
}

test('creates a draft mission with copied steps, metadata, and timestamps', () => {
  const steps = [step()];
  const metadata = { source: 'command' };
  const created = createMission({
    id: 'mission-create',
    title: 'Create mission',
    objective: 'Verify mission creation',
    createdAt: CREATED_AT,
    steps,
    metadata,
  });

  assert.equal(created.status, MissionStatus.Draft);
  assert.equal(created.createdAt, CREATED_AT);
  assert.equal(created.updatedAt, CREATED_AT);
  assert.equal(created.currentStepId, null);
  assert.deepEqual(created.steps, steps);
  assert.notEqual(created.steps, steps);
  assert.deepEqual(created.metadata, metadata);
  assert.notEqual(created.metadata, metadata);
});

test('creates a pending mission step with safe defaults and copied inputs', () => {
  const dependencies = ['step-0'];
  const metadata = { capability: 'planning' };
  const created = step({ id: 'step-create', dependsOn: dependencies, metadata });

  assert.equal(created.status, MissionStepStatus.Pending);
  assert.equal(created.startedAt, null);
  assert.equal(created.completedAt, null);
  assert.equal(created.failureReason, null);
  assert.deepEqual(created.dependsOn, dependencies);
  assert.notEqual(created.dependsOn, dependencies);
  assert.deepEqual(created.metadata, metadata);
  assert.notEqual(created.metadata, metadata);
});

const legalMissionTransitions = [
  [MissionStatus.Draft, MissionStatus.Planning],
  [MissionStatus.Planning, MissionStatus.Ready],
  [MissionStatus.Ready, MissionStatus.Running],
  [MissionStatus.Running, MissionStatus.Paused],
  [MissionStatus.Paused, MissionStatus.Running],
  [MissionStatus.Running, MissionStatus.Completed],
  [MissionStatus.Running, MissionStatus.Failed],
  [MissionStatus.Running, MissionStatus.Cancelled],
  [MissionStatus.Paused, MissionStatus.Cancelled],
];

legalMissionTransitions.forEach(([from, to]) => {
  test(`allows mission transition ${from} -> ${to}`, () => {
    const original = mission({ status: from });
    const transitioned = new MissionStateMachine(() => TRANSITIONED_AT)
      .transitionMission(original, to);

    assert.equal(transitioned.status, to);
    assert.equal(transitioned.updatedAt, TRANSITIONED_AT);
    assert.equal(original.status, from);
    assert.equal(original.updatedAt, CREATED_AT);
    assert.notEqual(transitioned, original);
  });
});

test('rejects illegal mission transitions with a structured deterministic error', () => {
  assertValidationError(
    () => new MissionStateMachine().transitionMission(
      mission(),
      MissionStatus.Running
    ),
    'invalid_mission_transition'
  );
  assertValidationError(
    () => new MissionStateMachine().transitionMission(
      mission({ status: MissionStatus.Completed }),
      MissionStatus.Running
    ),
    'invalid_mission_transition'
  );
});

const legalStepTransitions = [
  [MissionStepStatus.Pending, MissionStepStatus.Active],
  [MissionStepStatus.Active, MissionStepStatus.Completed],
  [MissionStepStatus.Active, MissionStepStatus.Failed],
  [MissionStepStatus.Pending, MissionStepStatus.Blocked],
  [MissionStepStatus.Blocked, MissionStepStatus.Pending],
  [MissionStepStatus.Pending, MissionStepStatus.Skipped],
];

legalStepTransitions.forEach(([from, to]) => {
  test(`allows mission step transition ${from} -> ${to}`, () => {
    const original = { ...step(), status: from };
    const transitioned = new MissionStateMachine(() => TRANSITIONED_AT)
      .transitionStep(original, to, { failureReason: 'Deterministic failure' });

    assert.equal(transitioned.status, to);
    assert.equal(original.status, from);
    assert.notEqual(transitioned, original);
    assert.equal(
      transitioned.startedAt,
      to === MissionStepStatus.Active ? TRANSITIONED_AT : original.startedAt
    );
    assert.equal(
      transitioned.completedAt,
      [MissionStepStatus.Completed, MissionStepStatus.Failed, MissionStepStatus.Skipped].includes(to)
        ? TRANSITIONED_AT
        : null
    );
    assert.equal(
      transitioned.failureReason,
      to === MissionStepStatus.Failed ? 'Deterministic failure' : null
    );
  });
});

test('rejects illegal step transitions with a structured deterministic error', () => {
  assertValidationError(
    () => new MissionStateMachine().transitionStep(
      step(),
      MissionStepStatus.Completed
    ),
    'invalid_step_transition'
  );
  assertValidationError(
    () => new MissionStateMachine().transitionStep(
      { ...step(), status: MissionStepStatus.Completed },
      MissionStepStatus.Active
    ),
    'invalid_step_transition'
  );
});

test('reports empty mission and step ids and titles as structured validation errors', () => {
  const invalid = mission({
    id: ' ',
    title: '',
    objective: ' ',
    steps: [step({ id: '', title: ' ' })],
  });
  const validation = validateMission(invalid);

  assert.equal(validation.valid, false);
  assert.deepEqual(validation.errors.map((error) => error.code), [
    'empty_mission_id',
    'empty_mission_title',
    'empty_mission_objective',
    'empty_step_id',
    'empty_step_title',
  ]);
});

test('reports duplicate mission and step ids', () => {
  const first = mission();
  const duplicateMissions = validateMissionIds([first, { ...first }]);
  const duplicateSteps = validateMission(mission({
    steps: [step(), step({ title: 'Duplicate step', order: 2 })],
  }));

  assert.equal(duplicateMissions.valid, false);
  assert.equal(duplicateMissions.errors[0].code, 'duplicate_mission_id');
  assert.equal(duplicateSteps.valid, false);
  assert.ok(duplicateSteps.errors.some((error) => error.code === 'duplicate_step_id'));
});

test('reports unknown and self dependency references', () => {
  const invalid = validateMission(mission({
    steps: [
      step({ id: 'self', dependsOn: ['self'] }),
      step({ id: 'unknown', order: 2, dependsOn: ['missing'] }),
    ],
  }));

  assert.equal(invalid.valid, false);
  assert.ok(invalid.errors.some((error) => error.code === 'self_dependency'));
  assert.ok(invalid.errors.some((error) => error.code === 'invalid_dependency'));
});

test('detects dependency cycles and returns the deterministic cycle path', () => {
  const invalid = validateMission(mission({
    steps: [
      step({ id: 'a', dependsOn: ['b'] }),
      step({ id: 'b', order: 2, dependsOn: ['c'] }),
      step({ id: 'c', order: 3, dependsOn: ['a'] }),
    ],
  }));
  const cycle = invalid.errors.find((error) => error.code === 'cyclic_dependency');

  assert.equal(invalid.valid, false);
  assert.deepEqual(cycle?.cycle, ['a', 'b', 'c', 'a']);
  assert.equal(cycle?.message, 'Mission step dependency cycle detected: a -> b -> c -> a.');
});

test('accepts a valid acyclic dependency graph', () => {
  const valid = validateMission(mission({
    steps: [
      step({ id: 'prepare' }),
      step({ id: 'plan', order: 2, dependsOn: ['prepare'] }),
      step({ id: 'review', order: 3, dependsOn: ['prepare', 'plan'] }),
    ],
  }));

  assert.deepEqual(valid, { valid: true, errors: [] });
});
