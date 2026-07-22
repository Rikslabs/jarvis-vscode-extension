const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');

class EventEmitter {
  constructor() {
    this.listeners = new Set();
    this.event = (listener) => {
      this.listeners.add(listener);
      return { dispose: () => this.listeners.delete(listener) };
    };
  }
  fire(value) { for (const listener of this.listeners) listener(value); }
  dispose() { this.listeners.clear(); }
}

class Uri {
  constructor(scheme, fsPath, uriPath = fsPath, query = '') {
    this.scheme = scheme;
    this.fsPath = fsPath;
    this.path = uriPath;
    this.query = query;
  }
  static file(filePath) { return new Uri('file', path.resolve(filePath)); }
  static from(parts) { return new Uri(parts.scheme, parts.path, parts.path, parts.query ?? ''); }
  toString() { return `${this.scheme}:${this.path}?${this.query}`; }
}

class Position {
  constructor(line, character) { this.line = line; this.character = character; }
}

class Range {
  constructor(start, end) { this.start = start; this.end = end; }
}

class WorkspaceEdit {
  constructor() { this.operations = []; }
  createFile(uri, options) { this.operations.push({ type: 'create', uri, options }); }
  insert(uri, position, content) { this.operations.push({ type: 'insert', uri, position, content }); }
  replace(uri, range, content) { this.operations.push({ type: 'replace', uri, range, content }); }
}

let appliedEdits;
let applyResult;
let diffCalls;
let dirtyDocuments;
let readFailures;
let realpathOverrides;

async function documentFor(uri) {
  const text = await fs.readFile(uri.fsPath, 'utf8');
  return {
    uri,
    isDirty: false,
    getText: () => text,
    positionAt: (offset) => ({ offset }),
  };
}

const vscode = {
  EventEmitter,
  Uri,
  Position,
  Range,
  WorkspaceEdit,
  FileType: { File: 1, Directory: 2 },
  commands: {
    async executeCommand(...args) { diffCalls.push(args); },
  },
  workspace: {
    textDocuments: [],
    registerTextDocumentContentProvider() { return { dispose() {} }; },
    fs: {
      async stat(uri) {
        const value = await fs.stat(uri.fsPath);
        return {
          type: value.isDirectory() ? vscode.FileType.Directory : vscode.FileType.File,
          size: value.size,
        };
      },
      async readFile(uri) {
        if (readFailures.has(path.resolve(uri.fsPath))) throw new Error('Access denied');
        return fs.readFile(uri.fsPath);
      },
    },
    openTextDocument: documentFor,
    async applyEdit(edit) {
      appliedEdits.push(edit);
      if (!applyResult) return false;
      for (const operation of edit.operations) {
        if (operation.type === 'create') await fs.writeFile(operation.uri.fsPath, '');
        if (operation.type === 'insert') await fs.writeFile(operation.uri.fsPath, operation.content);
        if (operation.type === 'replace') await fs.writeFile(operation.uri.fsPath, operation.content);
      }
      return true;
    },
    getConfiguration() { return { get: (_key, fallback) => fallback }; },
  },
};

Object.defineProperty(vscode.workspace, 'textDocuments', {
  get: () => dirtyDocuments,
});

const originalLoad = Module._load;
Module._load = function(request, parent, isMain) {
  if (request === 'vscode') return vscode;
  if (request === 'fs/promises') {
    return {
      ...require('node:fs/promises'),
      realpath: async (target) => realpathOverrides.get(path.resolve(target)) ?? fs.realpath(target),
    };
  }
  return originalLoad.call(this, request, parent, isMain);
};
const { SafeEditService } = require('../out/services/SafeEditService');
Module._load = originalLoad;

const modifyPlan = (file = 'src/example.ts') => ({
  summary: 'Modify file',
  risk: 'low',
  files: [{ path: file, action: 'modify', reason: 'Test change' }],
  steps: ['Modify file'],
  warnings: [],
});

const proposal = (file = 'src/example.ts', originalContent = 'old', proposedContent = 'new') => ({
  path: file,
  action: 'modify',
  originalContent,
  proposedContent,
});

async function withWorkspace(run) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'jarvis-safe-edit-'));
  await fs.mkdir(path.join(root, 'src'));
  appliedEdits = [];
  applyResult = true;
  diffCalls = [];
  dirtyDocuments = [];
  readFailures = new Set();
  realpathOverrides = new Map();
  const clients = [];
  const createService = (responses = []) => {
    const client = {
      calls: [],
      async chat(messages) {
        this.calls.push(messages);
        const response = responses.shift();
        return response ?? JSON.stringify({ content: 'new' });
      },
    };
    clients.push(client);
    return { service: new SafeEditService(client, Uri.file(root), null), client };
  };
  try {
    await run({ root, createService, clients });
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
}

test('rejects traversal and absolute paths while accepting workspace-relative paths', async () => {
  await withWorkspace(async ({ root, createService }) => {
    const { service } = createService();
    for (const unsafe of [
      '../escape.ts',
      'src/../../escape.ts',
      '..\\escape.ts',
      'src\\..\\..\\escape.ts',
      'C:\\outside\\file.ts',
      'C:/outside/file.ts',
      '/outside/file.ts',
      '\\\\server\\share\\file.ts',
    ]) {
      assert.throws(() => service.validateRelativePath(unsafe, 'edit file'), /Unsafe path|traversal|outside/i, unsafe);
    }
    const encoded = service.validateRelativePath('%2e%2e/literal.ts', 'edit file');
    assert.equal(encoded.fsPath, path.join(root, '%2e%2e', 'literal.ts'));
    const valid = service.validateRelativePath('src/example.ts', 'edit file');
    assert.equal(valid.fsPath, path.join(root, 'src', 'example.ts'));
    service.dispose();
  });
});

test('rejects canonical paths escaping through a symlink and accepts canonical paths inside the workspace', async () => {
  await withWorkspace(async ({ root, createService }) => {
    const outside = await fs.mkdtemp(path.join(os.tmpdir(), 'jarvis-safe-edit-outside-'));
    try {
      const escape = path.join(root, 'src', 'escape.ts');
      const inside = path.join(root, 'src', 'inside.ts');
      await fs.writeFile(escape, 'old');
      await fs.writeFile(inside, 'old');
      realpathOverrides.set(path.resolve(escape), path.join(outside, 'escape.ts'));
      realpathOverrides.set(path.resolve(inside), path.join(root, 'canonical', 'inside.ts'));
      const { service } = createService();
      await assert.rejects(() => service.revalidate([proposal('src/escape.ts')], 'edit'), /Symlinked path escapes/);
      await service.revalidate([proposal('src/inside.ts')], 'edit');
      assert.equal(appliedEdits.length, 0);
      service.dispose();
    } finally {
      await fs.rm(outside, { recursive: true, force: true });
    }
  });
});

test('rejects binary, invalid UTF-8, oversized existing files, and binary extensions', async () => {
  await withWorkspace(async ({ root, createService }) => {
    await fs.writeFile(path.join(root, 'src', 'binary.dat'), Buffer.from([65, 0, 66]));
    await fs.writeFile(path.join(root, 'src', 'invalid.txt'), Buffer.from([0xc3, 0x28]));
    await fs.writeFile(path.join(root, 'src', 'large.txt'), Buffer.alloc(1_000_001, 120));
    await fs.writeFile(path.join(root, 'src', 'image.png'), 'not actually an image');
    const { service } = createService();
    await assert.rejects(() => service.generateProposals(modifyPlan('src/binary.dat'), '', 'edit'), /Binary file rejected/);
    await assert.rejects(() => service.generateProposals(modifyPlan('src/invalid.txt'), '', 'edit'), /encoded data was not valid|UTF-8/i);
    await assert.rejects(() => service.generateProposals(modifyPlan('src/large.txt'), '', 'edit'), /exceeds the 1 MB/);
    await assert.rejects(() => service.generateProposals(modifyPlan('src/image.png'), '', 'edit'), /Binary file type/);
    assert.equal(appliedEdits.length, 0);
    service.dispose();
  });
});

test('rejects oversized proposed content and accepts ordinary text', async () => {
  await withWorkspace(async ({ root, createService }) => {
    await fs.writeFile(path.join(root, 'src', 'example.ts'), 'old');
    const oversized = JSON.stringify({ content: 'x'.repeat(1_000_001) });
    const first = createService([oversized]);
    await assert.rejects(() => first.service.generateProposals(modifyPlan(), 'context', 'edit'), /Proposed content.*exceeds the 1 MB/);
    first.service.dispose();

    const second = createService([JSON.stringify({ content: 'export const value = 1;\n' })]);
    const proposals = await second.service.generateProposals(modifyPlan(), 'context', 'edit');
    assert.equal(proposals[0].originalContent, 'old');
    assert.equal(proposals[0].proposedContent, 'export const value = 1;\n');
    second.service.dispose();
  });
});

test('dirty documents block proposal generation and apply before WorkspaceEdit', async () => {
  await withWorkspace(async ({ root, createService }) => {
    const target = path.join(root, 'src', 'example.ts');
    await fs.writeFile(target, 'old');
    dirtyDocuments = [{ uri: Uri.file(target), isDirty: true }];
    const { service, client } = createService();
    await assert.rejects(() => service.generateProposals(modifyPlan(), '', 'edit'), /Unsaved changes conflict/);
    await assert.rejects(() => service.apply([proposal()], 'edit'), /Unsaved changes conflict/);
    assert.equal(client.calls.length, 0);
    assert.equal(appliedEdits.length, 0);
    assert.equal(await fs.readFile(target, 'utf8'), 'old');
    service.dispose();
  });
});

test('apply-time snapshot validation rejects disk and editor changes without stale writes', async () => {
  await withWorkspace(async ({ root, createService }) => {
    const target = path.join(root, 'src', 'example.ts');
    await fs.writeFile(target, 'old');
    const { service } = createService([JSON.stringify({ content: 'proposed' })]);
    const proposals = await service.generateProposals(modifyPlan(), '', 'edit');
    await fs.writeFile(target, 'newer-on-disk');
    await assert.rejects(() => service.apply(proposals, 'edit'), /changed since proposal generation/);
    assert.equal(appliedEdits.length, 0);
    assert.equal(await fs.readFile(target, 'utf8'), 'newer-on-disk');

    await fs.writeFile(target, 'old');
    dirtyDocuments = [{ uri: Uri.file(target), isDirty: true }];
    await assert.rejects(() => service.apply(proposals, 'edit'), /Unsaved changes conflict/);
    assert.equal(appliedEdits.length, 0);
    service.dispose();
  });
});

test('rejects deletion and malformed model proposals while treating empty content as modification', async () => {
  await withWorkspace(async ({ root, createService }) => {
    const target = path.join(root, 'src', 'example.ts');
    await fs.writeFile(target, 'old');
    const deletion = { ...modifyPlan(), files: [{ path: 'src/example.ts', action: 'delete', reason: 'remove' }] };
    const first = createService();
    await assert.rejects(() => first.service.generateProposals(deletion, '', 'delete'), /Deletion is not supported/);
    first.service.dispose();

    const second = createService([JSON.stringify({ wrong: 'shape' })]);
    await assert.rejects(() => second.service.generateProposals(modifyPlan(), '', 'edit'), /malformed proposed-content JSON/);
    second.service.dispose();

    const third = createService([JSON.stringify({ content: '' })]);
    const proposals = await third.service.generateProposals(modifyPlan(), '', 'empty file');
    assert.equal(proposals[0].action, 'modify');
    assert.equal(proposals[0].proposedContent, '');
    third.service.dispose();
  });
});

test('preview is read-only and denied continuation prevents apply', async () => {
  await withWorkspace(async ({ root, createService }) => {
    const target = path.join(root, 'src', 'example.ts');
    await fs.writeFile(target, 'old');
    const { service } = createService();
    const proposed = [proposal()];
    await service.preview(proposed, 'edit');
    assert.equal(await fs.readFile(target, 'utf8'), 'old');
    assert.equal(appliedEdits.length, 0);
    assert.equal(diffCalls.length, 1);
    assert.equal(diffCalls[0][0], 'vscode.diff');

    await assert.rejects(() => service.apply(proposed, 'edit', () => false), /cancelled before changes were applied/);
    assert.equal(appliedEdits.length, 0);
    assert.equal(await fs.readFile(target, 'utf8'), 'old');
    service.dispose();
  });
});

test('applies approved multi-file changes through one bounded WorkspaceEdit', async () => {
  await withWorkspace(async ({ root, createService }) => {
    const first = path.join(root, 'src', 'first.ts');
    const second = path.join(root, 'src', 'second.ts');
    const unrelated = path.join(root, 'src', 'unrelated.ts');
    await fs.writeFile(first, 'one');
    await fs.writeFile(second, 'two');
    await fs.writeFile(unrelated, 'untouched');
    const { service } = createService();
    await service.apply([
      proposal('src/first.ts', 'one', 'ONE'),
      proposal('src/second.ts', 'two', 'TWO'),
    ], 'edit approved files', () => true);
    assert.equal(appliedEdits.length, 1);
    assert.ok(appliedEdits[0] instanceof WorkspaceEdit);
    assert.deepEqual(
      appliedEdits[0].operations.map((item) => item.uri.fsPath).sort(),
      [first, second].sort()
    );
    assert.equal(await fs.readFile(first, 'utf8'), 'ONE');
    assert.equal(await fs.readFile(second, 'utf8'), 'TWO');
    assert.equal(await fs.readFile(unrelated, 'utf8'), 'untouched');
    service.dispose();
  });
});

test('reports WorkspaceEdit rejection and does not report or simulate success', async () => {
  await withWorkspace(async ({ root, createService }) => {
    const target = path.join(root, 'src', 'example.ts');
    await fs.writeFile(target, 'old');
    applyResult = false;
    const { service } = createService();
    await assert.rejects(() => service.apply([proposal()], 'edit', () => true), /VS Code rejected the WorkspaceEdit/);
    assert.equal(appliedEdits.length, 1);
    assert.equal(await fs.readFile(target, 'utf8'), 'old');
    service.dispose();
  });
});

test('refuses missing, unreadable, escaped, and sensitive targets before model transmission or writes', async () => {
  await withWorkspace(async ({ root, createService }) => {
    const unreadable = path.join(root, 'src', 'unreadable.ts');
    const sensitive = path.join(root, 'src', '.env');
    await fs.writeFile(unreadable, 'old');
    await fs.writeFile(sensitive, 'DOCKER_AUTH=raw-secret-value');
    readFailures.add(path.resolve(unreadable));
    const { service, client } = createService();
    await assert.rejects(() => service.generateProposals(modifyPlan('src/missing.ts'), '', 'edit'), /does not exist/);
    await assert.rejects(() => service.generateProposals(modifyPlan('src/unreadable.ts'), '', 'edit'), /Access denied/);
    await assert.rejects(() => service.generateProposals(modifyPlan('src/.env'), '', 'edit'), /Potential secret-bearing file/);
    assert.equal(client.calls.length, 0);
    assert.equal(appliedEdits.length, 0);
    service.dispose();
  });
});

test('redacts request and repository secrets at the SafeEditService model boundary', async () => {
  await withWorkspace(async ({ root, createService }) => {
    await fs.writeFile(path.join(root, 'src', 'example.ts'), 'export const safe = true;');
    const requestSecret = 'request-secret-value';
    const contextSecret = 'context-secret-value';
    const { service, client } = createService([JSON.stringify({ content: 'export const safe = false;' })]);
    await service.generateProposals(
      modifyPlan(),
      `API_KEY=${contextSecret}`,
      `password=${requestSecret}`
    );
    const prompt = client.calls[0][1].content;
    assert.doesNotMatch(prompt, new RegExp(`${requestSecret}|${contextSecret}`));
    assert.match(prompt, /REDACTED/);
    service.dispose();
  });
});

