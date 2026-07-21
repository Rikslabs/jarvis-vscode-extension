const assert = require('node:assert/strict');
const test = require('node:test');

const { MissionMemoryService } = require('../out/services/MissionMemoryService');

class MemoryMemento {
  constructor() { this.values = new Map(); }
  get(key, fallback) { return this.values.has(key) ? this.values.get(key) : fallback; }
  async update(key, value) { this.values.set(key, value); }
}

function entry(id, objective = `Objective ${id}`) {
  return {
    missionId: id,
    title: `Mission ${id}`,
    objective,
    finalState: 'completed',
    filesChanged: ['src/example.ts'],
    verificationResult: 'passed',
    startedAt: '2026-07-21T00:00:00.000Z',
    completedAt: '2026-07-21T00:01:00.000Z',
  };
}

test('mission memory persists, retrieves, and clears summaries', async () => {
  const storage = new MemoryMemento();
  const first = new MissionMemoryService(storage, 5);
  await first.add(entry('one'));
  const reloaded = new MissionMemoryService(storage, 5);
  assert.equal(reloaded.get('one').title, 'Mission one');
  assert.equal(reloaded.list().length, 1);
  await reloaded.clear();
  assert.deepEqual(reloaded.list(), []);
});

test('mission memory enforces the configured history limit', async () => {
  const storage = new MemoryMemento();
  const memory = new MissionMemoryService(storage, 2);
  await memory.add(entry('one'));
  await memory.add(entry('two'));
  await memory.add(entry('three'));
  assert.deepEqual(memory.list().map((item) => item.missionId), ['three', 'two']);
});

test('mission memory redacts secrets and stores no source or prompt fields', async () => {
  const storage = new MemoryMemento();
  const memory = new MissionMemoryService(storage, 5);
  await memory.add({
    ...entry('secret', 'Set API_KEY=supersecret and Authorization: Bearer abc.def.ghi'),
    failureSummary: 'password="hunter2"\n-----BEGIN RSA PRIVATE KEY-----\nprivate-data\n-----END RSA PRIVATE KEY-----',
  });
  const stored = memory.get('secret');
  const serialized = JSON.stringify(stored);
  assert.doesNotMatch(serialized, /supersecret|abc\.def\.ghi|hunter2|private-data/);
  assert.match(serialized, /REDACTED/);
  assert.equal('source' in stored, false);
  assert.equal('prompt' in stored, false);
});

