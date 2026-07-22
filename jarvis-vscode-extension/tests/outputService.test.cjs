const assert = require('node:assert/strict');
const test = require('node:test');
const Module = require('node:module');

const lines = [];
let disposed = false;
let channelName;
const vscode = {
  window: {
    createOutputChannel(name) {
      channelName = name;
      return {
        appendLine(message) { lines.push(message); },
        dispose() { disposed = true; },
      };
    },
  },
};

const originalLoad = Module._load;
Module._load = function(request, parent, isMain) {
  if (request === 'vscode') return vscode;
  return originalLoad.call(this, request, parent, isMain);
};
const { JarvisOutputService } = require('../out/services/JarvisOutputService');
Module._load = originalLoad;

test('output service initializes one named channel and delegates diagnostics', () => {
  const output = new JarvisOutputService();
  output.info('Extension activated.');
  output.dispose();

  assert.equal(channelName, 'JARVIS');
  assert.deepEqual(lines, ['Extension activated.']);
  assert.equal(disposed, true);
});
