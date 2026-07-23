const assert = require('node:assert/strict');
const test = require('node:test');
const Module = require('node:module');

const originalLoad = Module._load;
Module._load = function(request, parent, isMain) { return request === 'vscode' ? {} : originalLoad.call(this, request, parent, isMain); };
const { VsCodeMissionHistoryRepository } = require('../out/services/MissionHistoryRepository');
const { VsCodeEngineeringMemoryRepository } = require('../out/services/EngineeringMemoryRepository');
const { MissionMemoryService } = require('../out/services/MissionMemoryService');
Module._load = originalLoad;
const { createPersistedRecord, readPersistedRecord } = require('../out/services/persistence/PersistedRecord');

function storage(initial) {
  let value = initial;
  return { get(_key, fallback) { return value === undefined ? fallback : value; }, async update(_key, next) { value = structuredClone(next); }, value: () => value };
}

const historyRecord = {
  missionId: 'mission-1', title: 'Migrated mission', outcome: 'completed',
  startedAt: '2026-01-01T00:00:00.000Z', completedAt: '2026-01-01T00:00:01.000Z',
  durationMs: 1000, stepSummary: 'Completed.', diagnostics: ['Passed.'],
};
const repositoryId = '111111111111111111111111';
const fingerprint = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const memoryInput = {
  repositoryId, repositoryFingerprint: fingerprint, category: 'preference', confidence: 'high',
  evidence: ['Explicit preference'], source: 'user_preference', summary: 'Prefer deterministic tests.',
  why: 'Explicitly retained.', stableKey: 'deterministic-tests',
};

test('shared envelope wraps legacy payloads and rejects unknown schemas and versions', () => {
  const definition = { schema: 'jarvis.test', version: 1, isPayload: (value) => Array.isArray(value) && value.every((item) => typeof item === 'string') };
  const legacy = readPersistedRecord(['one'], definition, 10);
  assert.deepEqual(legacy, { schema: 'jarvis.test', version: 1, createdAt: 10, updatedAt: 10, payload: ['one'] });
  const envelope = createPersistedRecord(['two'], definition, 20, legacy);
  assert.deepEqual(Object.keys(envelope), ['schema', 'version', 'createdAt', 'updatedAt', 'payload']);
  assert.equal(envelope.createdAt, 10);
  assert.equal(envelope.updatedAt, 20);
  assert.equal(readPersistedRecord({ ...envelope, schema: 'unknown' }, definition, 30), undefined);
  assert.equal(readPersistedRecord({ ...envelope, version: 2 }, definition, 30), undefined);
  assert.equal(readPersistedRecord({ ...envelope, payload: [42] }, definition, 30), undefined);
});

test('Mission History transparently reads legacy and envelope records and saves only envelopes', async () => {
  const legacyStorage = storage([historyRecord]);
  const clock = { now: () => 100 };
  const legacyRepository = new VsCodeMissionHistoryRepository(legacyStorage, undefined, clock);
  assert.equal(legacyRepository.list()[0].missionId, 'mission-1');
  await legacyRepository.save(historyRecord);
  const migrated = legacyStorage.value();
  assert.equal(migrated.schema, 'jarvis.mission-history');
  assert.equal(migrated.version, 1);
  assert.deepEqual(migrated.payload.map((item) => item.missionId), ['mission-1']);
  assert.deepEqual(new VsCodeMissionHistoryRepository(storage(migrated), undefined, clock).list(), legacyRepository.list());
  assert.deepEqual(new VsCodeMissionHistoryRepository(storage({ ...migrated, schema: 'forged' }), undefined, clock).list(), []);
  assert.deepEqual(new VsCodeMissionHistoryRepository(storage({ ...migrated, version: 99 }), undefined, clock).list(), []);
});

test('Engineering Memory transparently migrates legacy arrays while preserving stable IDs', async () => {
  let time = 1_000;
  const clock = { now: () => time++ };
  const initialStorage = storage([]);
  const initial = new VsCodeEngineeringMemoryRepository(initialStorage, clock);
  await initial.save(memoryInput);
  const generatedEnvelope = initialStorage.value();
  const stableId = generatedEnvelope.payload[0].id;

  const legacyStorage = storage(generatedEnvelope.payload);
  const migratedRepository = new VsCodeEngineeringMemoryRepository(legacyStorage, clock);
  assert.equal(migratedRepository.list(repositoryId)[0].id, stableId);
  await migratedRepository.save(memoryInput);
  const migrated = legacyStorage.value();
  assert.equal(migrated.schema, 'jarvis.engineering-memory');
  assert.equal(migrated.version, 1);
  assert.equal(migrated.payload[0].id, stableId);
  assert.equal(new VsCodeEngineeringMemoryRepository(storage(migrated), clock).list(repositoryId)[0].id, stableId);
  assert.deepEqual(new VsCodeEngineeringMemoryRepository(storage({ ...migrated, schema: 'unknown' }), clock).list(repositoryId), []);
  assert.deepEqual(new VsCodeEngineeringMemoryRepository(storage({ ...migrated, payload: [{ corrupt: true }] }), clock).list(repositoryId), []);
});

test('legacy EngineeringAgent mission summaries use the same envelope without changing their storage behavior', async () => {
  const legacy = [{
    missionId: 'legacy-agent', title: 'Legacy agent mission', objective: 'Preserve compatibility', finalState: 'completed',
    filesChanged: ['src/example.ts'], verificationResult: 'passed', startedAt: '2026-01-01T00:00:00.000Z', completedAt: '2026-01-01T00:00:01.000Z',
  }];
  const state = storage(legacy);
  const clock = { now: () => 500 };
  const repository = new MissionMemoryService(state, 20, undefined, clock);
  assert.equal(repository.list()[0].missionId, 'legacy-agent');
  await repository.add(legacy[0]);
  assert.equal(state.value().schema, 'jarvis.engineering-mission-history');
  assert.equal(state.value().version, 1);
  assert.equal(state.value().payload[0].missionId, 'legacy-agent');
  const restored = new MissionMemoryService(storage(state.value()), 20, undefined, clock);
  assert.equal(restored.get('legacy-agent').title, 'Legacy agent mission');
});
