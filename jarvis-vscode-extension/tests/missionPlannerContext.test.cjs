const assert = require('node:assert/strict');
const test = require('node:test');
const Module = require('node:module');

const originalLoad = Module._load;
Module._load = function(request, parent, isMain) {
  if (request === 'vscode') return {};
  return originalLoad.call(this, request, parent, isMain);
};
const { MissionPlanner } = require('../out/services/MissionPlanner');
Module._load = originalLoad;

test('planner reuses sanitized repository context without duplicating raw selection or search data', async () => {
  let messages;
  const client = {
    chat: async (input) => {
      messages = input;
      return JSON.stringify({ summary: 'Plan', risk: 'low', files: [], steps: [], warnings: [] });
    },
  };
  const planner = new MissionPlanner(client, () => {});
  await planner.plan({
    userRequest: 'Plan safely',
    repositoryContext: 'Repository Context\nSelected: Lines 1-1\nSANITIZED_SELECTION\nRelevant Search Results:\n- SANITIZED_RESULT',
    activeFile: { filename: '.env', absolutePath: '/workspace/.env', language: 'dotenv', contents: 'RAW_ACTIVE_SECRET' },
    selectedText: { text: 'RAW_SELECTION_SECRET', startLine: 1, endLine: 1 },
    relevantSearchResults: [{ filename: '.env', path: '/workspace/.env', matchingLine: 1, preview: 'RAW_SEARCH_SECRET' }],
  });
  const prompt = messages[1].content;
  assert.equal((prompt.match(/SANITIZED_SELECTION/g) ?? []).length, 1);
  assert.equal((prompt.match(/SANITIZED_RESULT/g) ?? []).length, 1);
  assert.doesNotMatch(prompt, /RAW_ACTIVE_SECRET|RAW_SELECTION_SECRET|RAW_SEARCH_SECRET/);
  assert.equal((prompt.match(/Selected:/g) ?? []).length, 1);
});
