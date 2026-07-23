const assert = require('node:assert/strict');
const test = require('node:test');
const { EventEmitter } = require('node:events');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');

let trusted = true;
let approval = 'Run Verification';
let approvalRequests = 0;
let verificationSpawns = 0;
let mode = 'success';
let activeVerificationChild;

function childProcess() {
  const child = new EventEmitter();
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.pid = 4242;
  child.kill = () => { queueMicrotask(() => child.emit('close', null)); return true; };
  child.unref = () => {};
  return child;
}

const childProcessMock = {
  spawn(executable) {
    const child = childProcess();
    if (executable === 'taskkill') {
      queueMicrotask(() => {
        activeVerificationChild?.emit('close', null);
        child.emit('close', 0);
      });
      return child;
    }
    verificationSpawns++;
    activeVerificationChild = child;
    if (mode === 'success') queueMicrotask(() => child.emit('close', 0));
    if (mode === 'large-failure') queueMicrotask(() => {
      child.stderr.emit('data', Buffer.alloc(2_100_000, 120));
      child.emit('close', 1);
    });
    return child;
  },
};

const output = { clear() {}, appendLine() {}, show() {}, dispose() {} };
const vscode = {
  window: {
    createOutputChannel: () => output,
    showWarningMessage: async () => { approvalRequests++; return approval; },
    activeTextEditor: undefined,
  },
  workspace: {
    get isTrusted() { return trusted; },
    findFiles: async () => [],
  },
};

const originalLoad = Module._load;
Module._load = function(request, parent, isMain) {
  if (request === 'vscode') return vscode;
  if (request === 'child_process') return childProcessMock;
  return originalLoad.call(this, request, parent, isMain);
};
const { VerificationService } = require('../out/services/VerificationService');
Module._load = originalLoad;

async function project() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'jarvis-verification-test-'));
  await fs.writeFile(path.join(root, 'package.json'), JSON.stringify({ scripts: { test: 'node test.js' } }));
  return root;
}

function repository(root) {
  return {
    getWorkspaceInfo: async () => ({ root, name: 'test', gitRoot: root, topLevelFolders: [], packageManager: 'npm', frameworks: ['Node'] }),
    getActiveFile: () => null,
  };
}

function reset() {
  trusted = true;
  approval = 'Run Verification';
  approvalRequests = 0;
  verificationSpawns = 0;
  mode = 'success';
  activeVerificationChild = undefined;
}

test('untrusted workspaces return a structured blocked report without approval or spawn', async () => {
  reset();
  trusted = false;
  const root = await project();
  try {
    const report = await new VerificationService(repository(root)).verify();
    assert.equal(report.status, 'blocked');
    assert.equal(report.execution.status, 'blocked');
    assert.match(report.errors.join(' '), /Workspace Trust|not trusted/i);
    assert.equal(approvalRequests, 0);
    assert.equal(verificationSpawns, 0);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('trusted workspaces execute only after approval', async () => {
  reset();
  const root = await project();
  try {
    const report = await new VerificationService(repository(root)).verify();
    assert.equal(report.status, 'passed');
    assert.equal(report.execution.status, 'completed');
    assert.equal(approvalRequests, 1);
    assert.equal(verificationSpawns, 1);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('declined verification approval cancels before any process starts', async () => {
  reset();
  approval = 'Cancel';
  const root = await project();
  try {
    const report = await new VerificationService(repository(root)).verify();
    assert.equal(report.status, 'cancelled');
    assert.equal(report.execution.status, 'declined');
    assert.equal(verificationSpawns, 0);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('trust revoked during approval blocks execution before spawn', async () => {
  reset();
  vscode.window.showWarningMessage = async () => {
    approvalRequests++;
    trusted = false;
    return 'Run Verification';
  };
  const root = await project();
  try {
    const report = await new VerificationService(repository(root)).verify();
    assert.equal(report.status, 'blocked');
    assert.equal(report.execution.status, 'blocked');
    assert.equal(verificationSpawns, 0);
  } finally {
    vscode.window.showWarningMessage = async () => { approvalRequests++; return approval; };
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('workspace approval can be remembered in memory for subsequent runs', async () => {
  reset();
  approval = 'Always Allow in This Workspace';
  const root = await project();
  try {
    const service = new VerificationService(repository(root));
    assert.equal((await service.verify()).status, 'passed');
    approval = 'Cancel';
    assert.equal((await service.verify()).status, 'passed');
    assert.equal(approvalRequests, 1);
    assert.equal(verificationSpawns, 2);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('timeout termination and output capture limits remain enforced', async () => {
  reset();
  const root = await project();
  try {
    mode = 'hang';
    const timed = await new VerificationService(repository(root), 10).verify();
    assert.equal(timed.status, 'timed_out');
    mode = 'large-failure';
    const large = await new VerificationService(repository(root)).verify();
    assert.equal(large.status, 'failed');
    assert.equal(large.logs[0].truncated, true);
    assert.ok(large.logs[0].stderr.length <= 2_000_000);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('disposing verification cancels an active child and cannot report success', async () => {
  reset();
  mode = 'hang';
  const root = await project();
  const service = new VerificationService(repository(root));
  try {
    const running = service.verify();
    for (let attempt = 0; attempt < 100 && !activeVerificationChild; attempt++) await new Promise((resolve) => setImmediate(resolve));
    assert.ok(activeVerificationChild);
    service.dispose();
    const report = await running;
    assert.equal(report.status, 'cancelled');
    assert.notEqual(report.status, 'passed');
    await assert.rejects(service.verify(), /disposed/i);
  } finally {
    service.dispose();
    await fs.rm(root, { recursive: true, force: true });
  }
});
