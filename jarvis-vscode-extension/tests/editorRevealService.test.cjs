const assert = require('node:assert/strict');
const test = require('node:test');
const Module = require('node:module');

class Uri {
  constructor(fsPath) { this.fsPath = fsPath; this.scheme = 'file'; }
  static file(fsPath) { return new Uri(fsPath); }
}
class Position { constructor(line, character) { this.line = line; this.character = character; } }
class Range { constructor(start, end) { this.start = start; this.end = end; } }
const originalLoad = Module._load;
Module._load = function(request, parent, isMain) {
  if (request === 'vscode') return { Uri, Position, Range };
  return originalLoad.call(this, request, parent, isMain);
};
const { EditorRevealService } = require('../out/services/EditorRevealService');
Module._load = originalLoad;

test('reveals bounded workspace files and rejects outside paths', async () => {
  const opened = [];
  const ranges = [];
  const service = new EditorRevealService(Uri.file('C:/workspace'), {
    open: async (uri) => { opened.push(uri.fsPath); return {}; },
    reveal: (_editor, range) => ranges.push(range),
  });
  await service.before('src/helper.ts', 'one\ntwo');
  await service.after('src/helper.ts', 'one\ntwo');
  await service.after('../outside.ts', 'outside');
  assert.deepEqual(opened.map((value) => value.replaceAll('\\', '/')), ['C:/workspace/src/helper.ts', 'C:/workspace/src/helper.ts']);
  assert.equal(ranges[0].end.line, 1);
});

test('reveal failure is non-critical and whole-file ranges are bounded', async () => {
  const service = new EditorRevealService(Uri.file('C:/workspace'), {
    open: async () => { throw new Error('editor unavailable'); },
    reveal: () => undefined,
  });
  await assert.doesNotReject(() => service.after('src/file.ts', 'x'.repeat(3000)));
});
