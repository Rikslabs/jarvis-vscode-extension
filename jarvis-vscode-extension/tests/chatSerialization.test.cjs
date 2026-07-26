const assert = require('node:assert/strict');
const test = require('node:test');
const Module = require('node:module');

const vscode = {};
const originalLoad = Module._load;
Module._load = function(request, parent, isMain) {
  if (request === 'vscode') return vscode;
  return originalLoad.call(this, request, parent, isMain);
};
const { JarvisChatProvider, isCasualChatRequest } = require('../out/JarvisChatProvider');
const { PromptSecurityService } = require('../out/security/PromptSecurityService');
Module._load = originalLoad;

class ControlledClient {
  constructor() { this.calls = []; this.healthy = true; }
  async getSystemPrompt() { return 'System'; }
  async checkHealth() { return this.healthy; }
  chat(messages, onToken, signal, requestOptions) {
    return new Promise((resolve, reject) => {
      const call = { messages, onToken, signal, requestOptions, resolve, reject };
      this.calls.push(call);
      if (signal.aborted) {
        reject(new Error('aborted'));
        return;
      }
      signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
    });
  }
  complete(index, tokens) {
    const call = this.calls[index];
    for (const token of tokens) call.onToken(token);
    call.resolve(tokens.join(''));
  }
}

test('classifies only explicit short greetings as casual chat', () => {
  assert.equal(isCasualChatRequest('Hey Jarvis'), true);
  assert.equal(isCasualChatRequest('What can you do?'), true);
  assert.equal(isCasualChatRequest('Explain src/extension.ts'), false);
});

function harness() {
  const client = new ControlledClient();
  const repository = { buildRepositoryContext: async () => 'Repository Context' };
  const provider = new JarvisChatProvider({}, client, repository, new PromptSecurityService());
  const posted = [];
  provider._view = { webview: { postMessage: (message) => { posted.push(message); return Promise.resolve(true); } } };
  return { client, provider, posted };
}

async function waitForCalls(client, count) {
  for (let attempt = 0; attempt < 10 && client.calls.length < count; attempt++) {
    await Promise.resolve();
  }
  assert.equal(client.calls.length, count);
}

test('rejects a concurrent send without starting or corrupting another stream', async () => {
  const { client, provider, posted } = harness();
  const first = provider.sendPrompt('first');
  await provider.sendPrompt('second');
  assert.equal(client.calls.length, 1);
  assert.equal(posted.filter((item) => item.type === 'chatBusy').length, 1);
  assert.deepEqual(provider._messages.map((item) => item.content), ['first']);
  client.complete(0, ['A', 'B']);
  await first;
  assert.deepEqual(provider._messages.map((item) => item.content), ['first', 'AB']);
  assert.equal(posted.filter((item) => item.type === 'streamComplete').length, 1);
});

test('new mission cancels the active request, clears state, and emits no stale error', async () => {
  const { client, provider, posted } = harness();
  const active = provider.sendPrompt('cancel me');
  await provider.startNewMission();
  await active;
  assert.equal(client.calls[0].signal.aborted, true);
  assert.deepEqual(provider._messages, []);
  assert.equal(provider._status, 'ready');
  assert.equal(posted.some((item) => item.type === 'clearMessages'), true);
  assert.equal(posted.some((item) => item.type === 'streamError'), false);
  const statuses = posted.filter((item) => item.type === 'updateStatus').map((item) => item.status);
  assert.deepEqual(statuses, ['thinking', 'ready', 'ready']);
});

test('failed requests reset the controller and allow a consistent subsequent response', async () => {
  const { client, provider, posted } = harness();
  const failed = provider.sendPrompt('fail');
  await waitForCalls(client, 1);
  client.calls[0].reject(new Error('model failed'));
  await failed;
  assert.equal(provider._status, 'error');
  const second = provider.sendPrompt('recover');
  await waitForCalls(client, 2);
  client.complete(1, ['ok']);
  await second;
  assert.equal(provider._status, 'ready');
  assert.deepEqual(provider._messages.map((item) => item.content), ['fail', 'recover', 'ok']);
  assert.equal(posted.filter((item) => item.type === 'streamError').length, 1);
});

test('disposed provider aborts ownership and ignores subsequent prompts', async () => {
  const { client, provider, posted } = harness();
  const active = provider.sendPrompt('active');
  await waitForCalls(client, 1);
  provider.dispose();
  await active;
  const count = posted.length;
  await provider.sendPrompt('ignored');
  assert.equal(client.calls.length, 1);
  assert.equal(client.calls[0].signal.aborted, true);
  assert.equal(posted.length, count);
});

test('engineering mission callback is optional and dormant while chat remains conversational', async () => {
  const { client, provider } = harness();
  let planned = 0;
  provider.setPlanEngineeringMissionHandler(async () => {
    planned += 1;
    return 'planned';
  });

  const response = provider.sendPrompt('Tell me about your capabilities.');
  await waitForCalls(client, 1);
  client.complete(0, ['chat response']);
  await response;

  assert.equal(client.calls.length, 1);
  assert.equal(planned, 0);
  assert.equal(provider._messages.at(-1).content, 'chat response');
});

test('provider works without an engineering mission callback', async () => {
  const { client, provider } = harness();
  const response = provider.sendPrompt('Hello JARVIS');
  await waitForCalls(client, 1);
  client.complete(0, ['hello']);
  await response;
  assert.equal(client.calls.length, 1);
  assert.equal(provider._messages.at(-1).content, 'hello');
});

test('engineering requests invoke the callback without invoking chat or execution', async () => {
  const { client, provider, posted } = harness();
  const requests = [];
  provider.setPlanEngineeringMissionHandler(async (request) => {
    requests.push(request);
    return 'planned';
  });

  await provider.sendPrompt('Analyze this repository and identify its main entry points. Do not modify any files.');

  assert.equal(client.calls.length, 0);
  assert.equal(requests.length, 1);
  assert.match(requests[0], /Analyze this repository/);
  assert.equal(provider._messages.at(-1).content, 'Mission planned. Review it in Mission Control.');
  assert.equal(posted.some((item) => item.type === 'streamError'), false);
  assert.equal(provider._activeRequest, undefined);
});

test('greetings and programming questions continue through Ollama chat', async () => {
  const cases = ['Hello JARVIS', 'How does dependency injection work in TypeScript?'];
  for (const prompt of cases) {
    const { client, provider } = harness();
    let planned = 0;
    provider.setPlanEngineeringMissionHandler(async () => { planned += 1; return 'planned'; });
    const response = provider.sendPrompt(prompt);
    await waitForCalls(client, 1);
    client.complete(0, ['chat']);
    await response;
    assert.equal(client.calls.length, 1);
    assert.equal(planned, 0);
  }
});

test('sanitized engineering request reaches the callback and planning failure is safe', async () => {
  const { client, provider, posted } = harness();
  let request;
  provider.setPlanEngineeringMissionHandler(async (value) => {
    request = value;
    throw new Error('planner failure');
  });

  await provider.sendPrompt('  Analyze this repository\r\n\r\nDo not modify any files.  ');

  assert.match(request, /Analyze this repository/);
  assert.match(request, /Do not modify any files/);
  assert.doesNotMatch(request, /<script>/i);
  assert.equal(client.calls.length, 0);
  assert.equal(posted.filter((item) => item.type === 'streamError').length, 1);
  assert.equal(provider._activeRequest, undefined);
});
