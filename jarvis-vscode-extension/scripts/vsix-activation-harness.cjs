const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const { performance } = require('node:perf_hooks');
const yauzl = require('yauzl');

const projectRoot = path.resolve(__dirname, '..');
const manifest = require(path.join(projectRoot, 'package.json'));
const vsixPath = path.join(projectRoot, `${manifest.name}-${manifest.version}.vsix`);

async function withActivatedVsix(run = async () => undefined) {
  const target = await fsp.mkdtemp(path.join(os.tmpdir(), 'jarvis-vsix-activation-'));
  const metrics = { activeDisposables: 0, activeListeners: 0, webviewProvider: undefined };
  try {
    await extract(vsixPath, target);
    const extensionRoot = path.join(target, 'extension');
    const entry = path.join(extensionRoot, 'out', 'extension.js');
    await fsp.access(entry);
    const originalLoad = Module._load;
    const vscode = createVscodeStub(metrics);
    Module._load = function(request, parent, isMain) { return request === 'vscode' ? vscode : originalLoad.call(this, request, parent, isMain); };
    try {
      const started = performance.now();
      const extension = require(entry);
      if (typeof extension.activate !== 'function' || typeof extension.deactivate !== 'function') throw new Error('Packaged extension does not export the VS Code activation contract.');
      const context = { extensionUri: { fsPath: extensionRoot, path: extensionRoot }, subscriptions: [], globalState: { get: () => undefined, update: async () => undefined } };
      let activationMs;
      let result;
      let beforeDispose;
      try {
        extension.activate(context);
        await new Promise((resolve) => setImmediate(resolve));
        activationMs = performance.now() - started;
        result = await run({ context, extension, extensionRoot, metrics, vscode, activationMs, vsixPath });
        beforeDispose = { activeDisposables: metrics.activeDisposables, activeListeners: metrics.activeListeners };
      } finally {
        for (const disposable of context.subscriptions.reverse()) disposable?.dispose?.();
        extension.deactivate();
      }
      const afterDispose = { activeDisposables: metrics.activeDisposables, activeListeners: metrics.activeListeners };
      return { activationMs, beforeDispose, afterDispose, result, vsixPath };
    } finally { Module._load = originalLoad; }
  } finally { await fsp.rm(target, { recursive: true, force: true }); }
}

function createVscodeStub(metrics) {
  const disposable = (dispose = () => undefined) => {
    metrics.activeDisposables++;
    let active = true;
    return { dispose() { if (!active) return; active = false; metrics.activeDisposables--; dispose(); } };
  };
  const eventRegistration = () => (listener) => {
    metrics.activeListeners++;
    return disposable(() => { metrics.activeListeners--; void listener; });
  };
  class EventEmitter {
    constructor() { this.listeners = new Set(); this.event = (listener) => { this.listeners.add(listener); metrics.activeListeners++; return disposable(() => { if (this.listeners.delete(listener)) metrics.activeListeners--; }); }; }
    fire(value) { for (const listener of this.listeners) listener(value); }
    dispose() { metrics.activeListeners -= this.listeners.size; this.listeners.clear(); }
  }
  return {
    EventEmitter,
    Uri: { file: (fsPath) => ({ fsPath, path: fsPath, toString: () => fsPath }), joinPath: (base, ...parts) => ({ fsPath: path.join(base.fsPath, ...parts), path: path.join(base.path, ...parts) }) },
    window: {
      createOutputChannel: () => { const resource = disposable(); return { appendLine() {}, show() {}, dispose: () => resource.dispose() }; },
      registerWebviewViewProvider: (_type, provider) => { metrics.webviewProvider = provider; return disposable(); },
      showInputBox: async () => undefined, showWarningMessage: async () => undefined, showInformationMessage: async () => undefined,
      activeTextEditor: undefined, onDidChangeActiveTextEditor: eventRegistration(),
    },
    workspace: {
      getConfiguration: () => ({ get: (_key, fallback) => fallback }), registerTextDocumentContentProvider: () => disposable(),
      workspaceFolders: [], isTrusted: true,
      onDidSaveTextDocument: eventRegistration(), onDidCreateFiles: eventRegistration(), onDidDeleteFiles: eventRegistration(), onDidRenameFiles: eventRegistration(), onDidChangeWorkspaceFolders: eventRegistration(),
      onDidChangeConfiguration: eventRegistration(),
    },
    commands: { registerCommand: () => disposable(), executeCommand: async () => undefined },
    env: { clipboard: { writeText: async () => undefined } },
  };
}

function createWebviewView(extensionRoot, metrics) {
  const listeners = new Set();
  const disposeListeners = new Set();
  const webview = {
    options: undefined, html: '', cspSource: 'vscode-webview://performance',
    asWebviewUri: (uri) => `webview:${uri.path}`,
    postMessage: async () => true,
    onDidReceiveMessage: (listener) => { listeners.add(listener); metrics.activeListeners++; return { dispose() { if (listeners.delete(listener)) metrics.activeListeners--; } }; },
  };
  const view = {
    webview,
    onDidDispose(listener) {
      disposeListeners.add(listener);
      metrics.activeListeners++;
      return { dispose() { if (disposeListeners.delete(listener)) metrics.activeListeners--; } };
    },
  };
  return {
    view,
    dispose() {
      for (const listener of disposeListeners) listener();
      metrics.activeListeners -= listeners.size + disposeListeners.size;
      listeners.clear();
      disposeListeners.clear();
    },
    extensionRoot,
  };
}

function extract(archive, target) {
  return new Promise((resolve, reject) => {
    yauzl.open(archive, { lazyEntries: true }, (openError, zip) => {
      if (openError || !zip) return reject(openError ?? new Error('Unable to open VSIX.'));
      zip.on('error', reject); zip.on('end', resolve);
      zip.on('entry', (entry) => {
        const normalized = entry.fileName.replace(/\\/g, '/');
        const destination = path.resolve(target, ...normalized.split('/'));
        if (destination !== target && !destination.startsWith(`${target}${path.sep}`)) { zip.close(); reject(new Error(`Unsafe VSIX entry: ${entry.fileName}`)); return; }
        if (normalized.endsWith('/')) { fsp.mkdir(destination, { recursive: true }).then(() => zip.readEntry(), reject); return; }
        fsp.mkdir(path.dirname(destination), { recursive: true }).then(() => new Promise((entryResolve, entryReject) => {
          zip.openReadStream(entry, (streamError, stream) => {
            if (streamError || !stream) return entryReject(streamError ?? new Error('Unable to read VSIX entry.'));
            const output = fs.createWriteStream(destination); stream.on('error', entryReject); output.on('error', entryReject); output.on('finish', entryResolve); stream.pipe(output);
          });
        })).then(() => zip.readEntry(), reject);
      });
      zip.readEntry();
    });
  });
}

module.exports = { createWebviewView, projectRoot, vsixPath, withActivatedVsix };
