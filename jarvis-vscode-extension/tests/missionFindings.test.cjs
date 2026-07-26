const assert = require('node:assert/strict');
const test = require('node:test');
const { validateMissionFindings } = require('../out/planner/domain/MissionFindings');
const { createMission } = require('../out/planner/domain/Mission');
const { validateMission } = require('../out/planner/domain/MissionValidation');

const findings = { summary: 'Entry points identified.', findings: [{ title: 'Extension entry', detail: 'The extension activates from the manifest.', severity: 'info', file: 'src/extension.ts', line: 25 }], recommendations: ['Review activation boundaries.'] };

test('analysis findings parse and validate', () => assert.equal(validateMissionFindings(findings), true));
test('malformed and oversized findings are rejected', () => {
  assert.equal(validateMissionFindings({ summary: 'x', findings: [{ title: 'x', detail: 'x', severity: 'unknown' }] }), false);
  assert.equal(validateMissionFindings({ summary: 'x'.repeat(501), findings: [] }), false);
  assert.equal(validateMissionFindings({ summary: 'x', findings: Array(51).fill({ title: 'x', detail: 'x' }) }), false);
});
test('finding file references remain workspace-relative', () => {
  assert.equal(validateMissionFindings({ summary: 'x', findings: [{ title: 'x', detail: 'x', file: '../secret' }] }), false);
  assert.equal(validateMissionFindings({ summary: 'x', findings: [{ title: 'x', detail: 'x', file: 'C:/secret' }] }), false);
});
test('findings survive mission serialization shape validation', () => {
  const mission = createMission({ id: 'analysis', title: 'Analysis', objective: 'Inspect', missionType: 'analysis', findings });
  assert.deepEqual(validateMission(mission), { valid: true, errors: [] });
});
