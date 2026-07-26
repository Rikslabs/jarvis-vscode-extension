const assert = require('node:assert/strict');
const test = require('node:test');
const { createMission } = require('../out/planner/domain/Mission');
const { validateMission } = require('../out/planner/domain/MissionValidation');

function mission(overrides = {}) {
  return createMission({ id: 'mission-1', title: 'Mission', objective: 'Inspect the repository', ...overrides });
}

test('analysis mission parses and validates', () => {
  const value = mission({ missionType: 'analysis' });
  assert.equal(value.missionType, 'analysis');
  assert.deepEqual(validateMission(value), { valid: true, errors: [] });
});

test('execution is the safe default and remains valid', () => {
  const value = mission();
  assert.equal(value.missionType, 'execution');
  assert.deepEqual(validateMission(value), { valid: true, errors: [] });
});

test('unknown mission types are rejected', () => {
  const value = { ...mission(), missionType: 'unknown' };
  const result = validateMission(value);
  assert.equal(result.valid, false);
  assert.equal(result.errors.some((error) => error.code === 'invalid_mission_type'), true);
});
