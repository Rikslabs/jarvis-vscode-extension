const assert = require('node:assert/strict');
const test = require('node:test');
const Module = require('node:module');

const originalLoad = Module._load;
Module._load = function(request, parent, isMain) {
  if (request === 'vscode') return {};
  return originalLoad.call(this, request, parent, isMain);
};
const { MISSION_HISTORY_LIMIT, VsCodeMissionHistoryRepository } = require('../out/services/MissionHistoryRepository');
Module._load = originalLoad;

function record(id, completed = 1, overrides = {}) {
  return {
    missionId: id,
    title: `Mission ${id}`,
    outcome: 'completed',
    startedAt: '2026-07-22T00:00:00.000Z',
    completedAt: new Date(Date.UTC(2026, 6, 22, 0, 0, completed)).toISOString(),
    durationMs: completed * 1000,
    stepSummary: 'Step completed safely.',
    diagnostics: ['Verification passed.'],
    ...overrides,
  };
}

function storage(initial = []) {
  let value = initial;
  return {
    get(_key, fallback) { return value === undefined ? fallback : value; },
    async update(_key, next) { value = next; this.updates++; },
    updates: 0,
    value: () => value,
  };
}

test('persists restart-safe summaries and deduplicates atomic writes by mission ID', async () => {
  const memento = storage();
  const repository = new VsCodeMissionHistoryRepository(memento);
  await Promise.all([
    repository.save(record('one', 1)),
    repository.save(record('two', 2)),
  ]);
  await repository.save(record('one', 3, { title: 'Updated mission' }));
  assert.equal(repository.list().length, 2);
  assert.equal(repository.list()[0].title, 'Updated mission');
  assert.equal(repository.list().filter((item) => item.missionId === 'one').length, 1);
  const restarted = new VsCodeMissionHistoryRepository(memento);
  assert.deepEqual(restarted.list(), repository.list());
});

test('retains only the latest 50 immutable summary records', async () => {
  const repository = new VsCodeMissionHistoryRepository(storage());
  for (let index = 1; index <= MISSION_HISTORY_LIMIT + 5; index++) {
    await repository.save(record(`mission-${index}`, index));
  }
  const history = repository.list();
  assert.equal(history.length, MISSION_HISTORY_LIMIT);
  assert.equal(history[0].missionId, 'mission-55');
  assert.equal(history.at(-1).missionId, 'mission-6');
  assert.equal(Object.isFrozen(history[0]), true);
  assert.deepEqual(Object.keys(history[0]).sort(), [
    'completedAt', 'diagnostics', 'durationMs', 'missionId', 'outcome', 'startedAt', 'stepSummary', 'title',
  ]);
});

test('ignores corrupt stored entries and sanitizes sensitive summaries', async () => {
  const memento = storage([record('valid'), { missionId: 'corrupt' }, 'invalid']);
  const repository = new VsCodeMissionHistoryRepository(memento);
  assert.deepEqual(repository.list().map((item) => item.missionId), ['valid']);
  await repository.save(record('safe', 2, {
    title: 'api_key=super-secret',
    stepSummary: 'Bearer abc.def.ghi',
    diagnostics: ['-----BEGIN PRIVATE KEY----- raw material'],
  }));
  const serialized = JSON.stringify(repository.list());
  assert.doesNotMatch(serialized, /super-secret|abc\.def\.ghi|raw material/);
});
