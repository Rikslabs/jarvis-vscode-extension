const assert = require('node:assert/strict');
const test = require('node:test');
const Module = require('node:module');

const vscode = { workspace: { getConfiguration: () => ({ get: (_key, fallback) => fallback }), workspaceFolders: [] } };
const originalLoad = Module._load;
Module._load = function(request, parent, isMain) {
  if (request === 'vscode') return vscode;
  return originalLoad.call(this, request, parent, isMain);
};
const { OllamaClient, OllamaNdjsonParser } = require('../out/ollamaClient');
Module._load = originalLoad;

const encoder = new TextEncoder();
const record = (content) => JSON.stringify({
  model: 'test', created_at: 'now', message: { role: 'assistant', content }, done: false,
});
const contents = (records) => records.map((item) => item.message.content);

test('parses arbitrarily fragmented records exactly once and preserves ordering', () => {
  const parser = new OllamaNdjsonParser();
  const bytes = encoder.encode(`${record('A')}` + '\n' + `${record('😀')}` + '\n' + `${record('C')}`);
  const output = [];
  for (let index = 0; index < bytes.length; index++) {
    output.push(...parser.push(bytes.subarray(index, index + 1)));
  }
  output.push(...parser.finish());
  assert.deepEqual(contents(output), ['A', '😀', 'C']);
});

test('parses multiple records from one chunk and ignores empty chunks and lines', () => {
  const parser = new OllamaNdjsonParser();
  assert.deepEqual(parser.push(new Uint8Array()), []);
  const output = parser.push(encoder.encode(`${record('one')}\n\n${record('two')}\n`));
  assert.deepEqual(contents(output), ['one', 'two']);
  assert.deepEqual(parser.finish(), []);
});

test('preserves a partial record until completion', () => {
  const parser = new OllamaNdjsonParser();
  const value = record('complete');
  const split = Math.floor(value.length / 2);
  assert.deepEqual(parser.push(encoder.encode(value.slice(0, split))), []);
  assert.deepEqual(contents(parser.push(encoder.encode(`${value.slice(split)}\n`))), ['complete']);
});

test('flushes a valid final record without a trailing newline', () => {
  const parser = new OllamaNdjsonParser();
  parser.push(encoder.encode(record('final')));
  assert.deepEqual(contents(parser.finish()), ['final']);
});

test('rejects malformed completed and EOF records', () => {
  assert.throws(
    () => new OllamaNdjsonParser().push(encoder.encode('{bad}\n')),
    /malformed completed streaming record/
  );
  const parser = new OllamaNdjsonParser();
  parser.push(encoder.encode('{bad'));
  assert.throws(() => parser.finish(), /malformed completed streaming record/);
  assert.throws(
    () => new OllamaNdjsonParser().push(encoder.encode('{}\n')),
    /malformed completed streaming record/
  );
});

test('OllamaClient emits buffered tokens once in record order', async () => {
  const originalFetch = global.fetch;
  const payload = `${record('first')}` + '\n' + `${record('second')}`;
  const bytes = encoder.encode(payload);
  const chunks = [
    bytes.subarray(0, 7),
    new Uint8Array(),
    bytes.subarray(7, bytes.length - 5),
    bytes.subarray(bytes.length - 5),
  ];
  let index = 0;
  let released = false;
  global.fetch = async () => ({
    ok: true,
    body: {
      getReader: () => ({
        read: async () => index < chunks.length
          ? { done: false, value: chunks[index++] }
          : { done: true, value: undefined },
        releaseLock: () => { released = true; },
      }),
    },
  });
  try {
    const tokens = [];
    const result = await new OllamaClient().chat(
      [{ role: 'user', content: 'test' }],
      (token) => tokens.push(token)
    );
    assert.equal(result, 'firstsecond');
    assert.deepEqual(tokens, ['first', 'second']);
    assert.equal(released, true);
  } finally {
    global.fetch = originalFetch;
  }
});
