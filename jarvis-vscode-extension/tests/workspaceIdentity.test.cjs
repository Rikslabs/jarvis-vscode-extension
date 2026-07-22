const assert = require('node:assert/strict');
const test = require('node:test');
const Module = require('node:module');

const first = { name: 'first-workspace', uri: { fsPath: 'C:\\workspaces\\first' } };
const active = { name: 'active-workspace', uri: { fsPath: 'C:\\workspaces\\active' } };
let activeTextEditor;

const vscode = {
  window: {
    get activeTextEditor() { return activeTextEditor; },
  },
  workspace: {
    workspaceFolders: [first, active],
    getWorkspaceFolder: (uri) => uri.workspaceFolder,
    getConfiguration: () => ({ get: (_key, fallback) => fallback }),
  },
};

const originalLoad = Module._load;
Module._load = function(request, parent, isMain) {
  if (request === 'vscode') return vscode;
  return originalLoad.call(this, request, parent, isMain);
};
const { OllamaClient } = require('../out/ollamaClient');
const { getAuthoritativeWorkspaceFolder } = require('../out/services/RepositoryContextService');
Module._load = originalLoad;

test('system prompt and repository context prefer the active editor workspace', async () => {
  activeTextEditor = { document: { uri: { workspaceFolder: active } } };
  assert.equal(getAuthoritativeWorkspaceFolder(), active);
  const prompt = await new OllamaClient().getSystemPrompt();
  assert.match(prompt, /active-workspace/);
  assert.match(prompt, /C:\\workspaces\\active/);
  assert.doesNotMatch(prompt, /first-workspace|C:\\workspaces\\first/);
});

test('single-root and editor-less workspaces retain first-folder fallback behavior', async () => {
  activeTextEditor = undefined;
  vscode.workspace.workspaceFolders = [first];
  assert.equal(getAuthoritativeWorkspaceFolder(), first);
  const prompt = await new OllamaClient().getSystemPrompt();
  assert.match(prompt, /first-workspace/);
  assert.match(prompt, /C:\\workspaces\\first/);
});

