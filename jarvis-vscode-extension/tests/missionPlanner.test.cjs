const assert = require('node:assert/strict');
const test = require('node:test');
const Module = require('node:module');

const originalLoad = Module._load;
Module._load = function(request, parent, isMain) {
  if (request === 'vscode') return { workspace: { getConfiguration: () => ({}) } };
  return originalLoad.call(this, request, parent, isMain);
};
const { MissionPlanner } = require('../out/services/MissionPlanner');
Module._load = originalLoad;

function planner(response) {
  return new MissionPlanner({ chat: async () => JSON.stringify(response) }, () => {});
}

function planWithFiles(files) {
  return planner({ summary: 'Plan', risk: 'low', files, steps: [], warnings: [] })
    .validatePlan({ summary: 'Plan', risk: 'low', files, steps: [], warnings: [] }, 'request');
}

test('accepts valid modify, create, and delete actions', () => {
  const plan = planWithFiles([
    { path: 'src/a.ts', action: 'modify', reason: 'Update' },
    { path: 'src/b.ts', action: 'create', reason: 'Add' },
    { path: 'src/c.ts', action: 'delete', reason: 'Remove' },
  ]);
  assert.deepEqual(plan.files.map((file) => file.action), ['modify', 'create', 'delete']);
});

test('rejects combined action strings', () => {
  assert.throws(
    () => planWithFiles([{ path: 'src/a.ts', action: 'modify/create/delete', reason: 'Ambiguous' }]),
    /Mission file entry 1 is malformed/
  );
});

test('rejects malformed file entries safely', () => {
  assert.throws(
    () => planWithFiles([{ path: 'src/a.ts', action: 'modify' }]),
    /Mission file entry 1 is malformed/
  );
});

test('read-only analysis returns no edit entries and prompt instructs that shape', async () => {
  let messages;
  const client = {
    chat: async (input) => {
      messages = input;
      return JSON.stringify({ summary: 'Identify entry points', risk: 'low', files: [], steps: ['Analyze'], warnings: [] });
    },
  };
  const result = await new MissionPlanner(client, () => {}).plan({
    userRequest: 'Analyze this repository and identify its main entry points. Do not modify any files.',
    repositoryContext: 'sanitized context',
  });
  assert.deepEqual(result.files, []);
  assert.match(messages[1].content, /analysis-only or read-only requests, return "files": \[\]/i);
});
