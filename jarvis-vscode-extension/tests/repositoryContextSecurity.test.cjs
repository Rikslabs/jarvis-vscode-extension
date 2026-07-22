const assert = require('node:assert/strict');
const test = require('node:test');
const Module = require('node:module');

let document;
let selection;
const vscode = {
  FileType: { File: 1, Directory: 2 },
  window: {
    get activeTextEditor() {
      return document ? { document, selection } : undefined;
    },
  },
  workspace: {
    workspaceFolders: [],
    getWorkspaceFolder: () => undefined,
    findFiles: async () => [],
    fs: {},
  },
};
const originalLoad = Module._load;
Module._load = function(request, parent, isMain) {
  if (request === 'vscode') return vscode;
  return originalLoad.call(this, request, parent, isMain);
};
const { RepositoryContextService } = require('../out/services/RepositoryContextService');
Module._load = originalLoad;

const workspace = {
  root: '/workspace', name: 'test', gitRoot: '/workspace', topLevelFolders: ['src'], packageManager: 'npm', frameworks: ['TypeScript'],
};

function editor(fileName, contents, selectedText = '') {
  document = {
    uri: { scheme: 'file', fsPath: fileName },
    fileName,
    languageId: 'typescript',
    getText: (range) => range ? selectedText : contents,
  };
  selection = {
    isEmpty: !selectedText,
    start: { line: 0 },
    end: { line: 0 },
  };
}

test('repository model context omits sensitive active files and selections', async () => {
  editor('/workspace/.env', 'API_KEY=raw-env-secret', 'API_KEY=selected-env-secret');
  const context = await new RepositoryContextService().getModelContext('Explain this', [], workspace);
  const serialized = JSON.stringify(context);
  assert.doesNotMatch(serialized, /raw-env-secret|selected-env-secret/);
  assert.equal(context.activeFile, null);
  assert.equal(context.selectedText, null);
  assert.match(context.repositoryContext, /OMITTED BY CONTEXT SECURITY/);
});

test('repository model context redacts source and search-preview secrets', async () => {
  editor('/workspace/src/config.ts', 'const key = "safe";\nAPI_KEY="source-secret"');
  const context = await new RepositoryContextService().getModelContext(
    'Search config',
    [{ filename: 'config.ts', path: '/workspace/src/config.ts', matchingLine: 2, preview: 'Bearer search.secret.token' }],
    workspace
  );
  const serialized = JSON.stringify(context);
  assert.doesNotMatch(serialized, /source-secret|search\.secret\.token/);
  assert.match(serialized, /REDACTED/);
});
