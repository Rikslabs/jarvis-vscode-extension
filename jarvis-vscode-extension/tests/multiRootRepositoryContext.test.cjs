const assert = require('node:assert/strict');
const test = require('node:test');
const path = require('node:path');
const Module = require('node:module');

class RelativePattern {
  constructor(base, pattern) {
    this.base = base;
    this.pattern = pattern;
  }
}

function uri(fsPath) {
  return { scheme: 'file', fsPath };
}

const rootA = { name: 'workspace-a', uri: uri(path.resolve('C:/workspace-a')) };
const rootB = { name: 'workspace-b', uri: uri(path.resolve('C:/workspace-b')) };
const activeUri = uri(path.join(rootA.uri.fsPath, 'src', 'active.ts'));
const patterns = [];
let textSearchOptions;

const packageContent = Buffer.from(JSON.stringify({
  dependencies: { react: '^18.0.0' },
  devDependencies: { typescript: '^5.0.0' },
}));

const vscode = {
  FileType: { File: 1, Directory: 2 },
  RelativePattern,
  Uri: {
    file: (filePath) => uri(filePath),
    joinPath: (base, ...parts) => uri(path.join(base.fsPath, ...parts)),
  },
  window: {
    activeTextEditor: {
      document: {
        uri: activeUri,
        fileName: activeUri.fsPath,
        languageId: 'typescript',
        getText: () => 'export const active = true;',
      },
      selection: { isEmpty: true },
    },
  },
  workspace: {
    workspaceFolders: [rootA, rootB],
    getWorkspaceFolder: (documentUri) => documentUri.fsPath.startsWith(rootA.uri.fsPath) ? rootA : rootB,
    async findFiles(include, exclude) {
      patterns.push(include, exclude);
      assert.ok(include instanceof RelativePattern);
      assert.ok(exclude instanceof RelativePattern);
      if (include.pattern === '**/package.json') {
        return [uri(path.join(include.base, 'package.json'))];
      }
      if (include.pattern.includes('Needle')) {
        return [uri(path.join(include.base, 'src', 'Needle.ts'))];
      }
      return [];
    },
    async findTextInFiles(_query, options, callback) {
      textSearchOptions = options;
      callback({
        uri: uri(path.join(options.include.base, 'src', 'active.ts')),
        ranges: { start: { line: 3 } },
        preview: { text: 'const Needle = true;' },
      });
    },
    fs: {
      async readDirectory() { return [['src', 2]]; },
      async readFile(fileUri) {
        if (fileUri.fsPath.endsWith('package.json')) return packageContent;
        throw new Error('not found');
      },
      async stat(fileUri) {
        if (fileUri.fsPath.endsWith('package-lock.json') || fileUri.fsPath.endsWith('tsconfig.json')) return {};
        throw new Error('not found');
      },
    },
  },
};

const originalLoad = Module._load;
Module._load = function(request, parent, isMain) {
  if (request === 'vscode') return vscode;
  return originalLoad.call(this, request, parent, isMain);
};
const { RepositoryContextService } = require('../out/services/RepositoryContextService');
Module._load = originalLoad;

test('repository discovery, framework detection, and search share the active workspace root', async () => {
  const repository = new RepositoryContextService();
  const info = await repository.getWorkspaceInfo();
  const results = await repository.searchWorkspace('Needle');

  assert.equal(info.root, rootA.uri.fsPath);
  assert.equal(info.name, rootA.name);
  assert.equal(info.packageManager, 'npm');
  assert.deepEqual(info.frameworks.sort(), ['Node', 'React', 'TypeScript']);
  assert.ok(results.length > 0);
  assert.ok(results.every((result) => result.path.startsWith(rootA.uri.fsPath)));
  assert.ok(patterns.length > 0);
  assert.ok(patterns.every((pattern) => pattern.base === rootA.uri.fsPath));
  assert.equal(textSearchOptions.include.base, rootA.uri.fsPath);
  assert.equal(textSearchOptions.exclude.base, rootA.uri.fsPath);
});
