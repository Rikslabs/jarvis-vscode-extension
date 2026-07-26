import * as vscode from 'vscode';
import { OllamaClient } from './ollamaClient';
import { RepositoryContextService } from './services/RepositoryContextService';
import { ChatMessage, StatusState } from './types';
import { PromptSecurityService } from './security/PromptSecurityService';
import type { MissionTimelineViewModel } from './ui/mission/MissionTimeline';
import {
  HostToWebviewMessage,
  isHostToWebviewMessage,
  isWebviewToHostMessage,
} from './ui/webviewMessageContract';
import { randomBytes } from 'node:crypto';
import type { EngineeringMemoryRequest, MissionActionRequest } from './ui/MissionActionBridge';
import type { RepositorySearchRequest } from './ui/RepositorySearchController';

export class JarvisChatProvider implements vscode.WebviewViewProvider, vscode.Disposable {
  public static readonly viewType = 'jarvis.chat';
  private _view?: vscode.WebviewView;
  private _messages: ChatMessage[] = [];
  private _status: StatusState = 'ready';
  private _activeRequest?: { controller: AbortController; promise: Promise<void> };
  private _conversationGeneration = 0;
  private _timelineRevision = 0;
  private _retainedTimeline?: Extract<HostToWebviewMessage, { type: 'missionTimeline' }>;
  private _missionActionHandler?: (request: MissionActionRequest) => Promise<void> | void;
  private _repositoryRefreshHandler?: (revision: number) => Promise<void> | void;
  private _codeReviewHandler?: (revision: number, selectedFiles: readonly string[]) => Promise<void> | void;
  private _codeReviewExportHandler?: (revision: number) => Promise<void> | void;
  private _impactAnalysisHandler?: (revision: number, nodeId: string) => Promise<void> | void;
  private _engineeringMemoryHandler?: (request: EngineeringMemoryRequest) => Promise<void> | void;
  private _repositorySearchHandler?: (request: RepositorySearchRequest) => Promise<void> | void;
  private _webviewReadyHandler?: () => void;
  private _disposed = false;
  private _viewGeneration = 0;

  constructor(
    private readonly _extensionUri: vscode.Uri,
    private readonly _client = new OllamaClient(),
    private readonly _repositoryContext = new RepositoryContextService(),
    private readonly _promptSecurity = new PromptSecurityService()
  ) {}

  public dispose(): void {
    if (this._disposed) return;
    this._disposed = true;
    this._viewGeneration++;
    this._conversationGeneration++;
    this._activeRequest?.controller.abort();
    this._activeRequest = undefined;
    this._view = undefined;
    this._missionActionHandler = undefined;
    this._repositoryRefreshHandler = undefined;
    this._codeReviewHandler = undefined;
    this._codeReviewExportHandler = undefined;
    this._impactAnalysisHandler = undefined;
    this._engineeringMemoryHandler = undefined;
    this._repositorySearchHandler = undefined;
  }

  public async sendPrompt(text: string): Promise<void> {
    if (this._disposed) return;
    await this._handleSendMessage(text);
  }

  public async startNewMission(): Promise<void> {
    if (this._disposed) return;
    this._conversationGeneration++;
    const active = this._activeRequest;
    if (active) {
      active.controller.abort();
      await active.promise.catch(() => undefined);
      if (this._activeRequest === active) this._activeRequest = undefined;
    }
    this._messages = [];
    this._postMessage({ type: 'clearMessages' });
    this._status = 'ready';
    this._postMessage({ type: 'updateStatus', status: this._status });
    await this._checkHealthAndUpdateStatus();
  }

  public showMissionResult(content: string): void {
    const message: ChatMessage = {
      id: Date.now().toString(),
      role: 'assistant',
      content,
      timestamp: Date.now(),
    };
    this._messages.push(message);
    this._postMessage({ type: 'addMessage', message });
  }

  public showMissionProgress(content: string): void {
    const message: ChatMessage = {
      id: Date.now().toString(),
      role: 'assistant',
      content,
      timestamp: Date.now(),
    };
    this._postMessage({ type: 'addMessage', message });
  }

  public showMissionError(error: unknown): void {
    void error;
    this._postMessage({ type: 'streamError', error: 'The mission could not complete safely. Review JARVIS status and try again.' });
  }

  public showMissionTimeline(model: MissionTimelineViewModel): number {
    const message = { type: 'missionTimeline' as const, revision: ++this._timelineRevision, model };
    this._retainedTimeline = message;
    this._postMessage(message);
    return message.revision;
  }

  public setMissionActionHandler(handler: (request: MissionActionRequest) => Promise<void> | void): void {
    this._missionActionHandler = handler;
  }

  public setRepositoryRefreshHandler(handler: (revision: number) => Promise<void> | void): void {
    this._repositoryRefreshHandler = handler;
  }

  public setCodeReviewHandlers(review: (revision: number, selectedFiles: readonly string[]) => Promise<void> | void, exportReport: (revision: number) => Promise<void> | void): void {
    this._codeReviewHandler = review;
    this._codeReviewExportHandler = exportReport;
  }

  public setImpactAnalysisHandler(handler: (revision: number, nodeId: string) => Promise<void> | void): void {
    this._impactAnalysisHandler = handler;
  }

  public setEngineeringMemoryHandler(handler: (request: EngineeringMemoryRequest) => Promise<void> | void): void {
    this._engineeringMemoryHandler = handler;
  }

  public setRepositorySearchHandler(handler: (request: RepositorySearchRequest) => Promise<void> | void): void {
    this._repositorySearchHandler = handler;
  }

  public setWebviewReadyHandler(handler: () => void): void {
    this._webviewReadyHandler = handler;
  }

  public resolveWebviewView(
    webviewView: vscode.WebviewView,
    _context: vscode.WebviewViewResolveContext,
    _token: vscode.CancellationToken
  ): void {
    if (this._disposed) return;
    const viewGeneration = ++this._viewGeneration;
    this._view = webviewView;
    webviewView.onDidDispose?.(() => {
      if (this._view === webviewView) {
        this._view = undefined;
        this._viewGeneration++;
      }
    });

    webviewView.onDidChangeVisibility?.(() => {
      if (this._disposed) return;
      if (webviewView.visible && this._retainedTimeline) {
        this._postMessage(this._retainedTimeline);
      }
    });

    webviewView.webview.options = {
      enableScripts: true,
      ...{ retainContextWhenHidden: true },
      localResourceRoots: [vscode.Uri.joinPath(this._extensionUri, 'media')],
    } as vscode.WebviewOptions;

    webviewView.webview.html = this._getHtmlContent(webviewView.webview);

    webviewView.webview.onDidReceiveMessage(async (data) => {
      if (this._disposed || viewGeneration !== this._viewGeneration || this._view !== webviewView) return;
      if (!isWebviewToHostMessage(data)) return;
      switch (data.type) {
        case 'sendMessage':
          await this._handleSendMessage(data.text);
          break;
        case 'newMission':
          await this.startNewMission();
          break;
        case 'checkHealth':
          await this._handleCheckHealth();
          break;
        case 'missionTimelineAction':
          if (data.action === 'refresh_repository') {
            if (data.revision === this._timelineRevision) await this._repositoryRefreshHandler?.(data.revision);
          } else {
            await this._missionActionHandler?.({ action: data.action, revision: data.revision });
          }
          break;
        case 'codeReviewRequest':
          if (data.revision === this._timelineRevision) await this._codeReviewHandler?.(data.revision, data.selectedFiles);
          break;
        case 'codeReviewExport':
          if (data.revision === this._timelineRevision) await this._codeReviewExportHandler?.(data.revision);
          break;
        case 'architectureImpactRequest':
          if (data.revision === this._timelineRevision) await this._impactAnalysisHandler?.(data.revision, data.nodeId);
          break;
        case 'engineeringMemorySearch':
          await this._engineeringMemoryHandler?.({ type: 'search', revision: data.revision, repositoryId: data.repositoryId, repositoryFingerprint: data.repositoryFingerprint, category: data.category, keyword: data.keyword });
          break;
        case 'engineeringMemoryState':
          await this._engineeringMemoryHandler?.({ type: 'state', revision: data.revision, repositoryId: data.repositoryId, repositoryFingerprint: data.repositoryFingerprint, id: data.id, state: data.state });
          break;
        case 'engineeringMemorySave':
          await this._engineeringMemoryHandler?.({ type: 'save', revision: data.revision, repositoryId: data.repositoryId, repositoryFingerprint: data.repositoryFingerprint, category: data.category, summary: data.summary });
          break;
        case 'repositorySearch':
          await this._repositorySearchHandler?.({ type: 'search', revision: data.revision, repositoryId: data.repositoryId, repositoryFingerprint: data.repositoryFingerprint, query: data.query, category: data.category });
          break;
        case 'repositoryNavigate':
          await this._repositorySearchHandler?.({ type: 'navigate', revision: data.revision, repositoryId: data.repositoryId, repositoryFingerprint: data.repositoryFingerprint, resultId: data.resultId });
          break;
      }
    });

    if (this._retainedTimeline) this._postMessage(this._retainedTimeline);

    // Notify the bridge that the webview is ready so it can republish
    this._webviewReadyHandler?.();

    // Initial health check
    this._checkHealthAndUpdateStatus();
  }

  private async _checkHealthAndUpdateStatus(): Promise<void> {
    let healthy = false;
    try { healthy = await this._client.checkHealth(); } catch { /* Provider failures map to the sanitized unavailable state. */ }
    if (this._activeRequest) return;
    this._status = healthy ? 'ready' : 'model_unavailable';
    this._postMessage({
      type: 'updateStatus',
      status: this._status,
    });
  }

  private async _handleCheckHealth(): Promise<void> {
    await this._checkHealthAndUpdateStatus();
  }

  private async _handleSendMessage(text: string): Promise<void> {
    if (!text.trim()) return;
    if (this._activeRequest) {
      this._postMessage({
        type: 'chatBusy',
        error: 'JARVIS is busy streaming another response. Wait for it to finish or start a new mission to cancel it.',
      });
      return;
    }
    const generation = this._conversationGeneration;
    const controller = new AbortController();
    const operation = this._executeSendMessage(text, generation, controller);
    const active = { controller, promise: operation };
    this._activeRequest = active;
    try {
      await operation;
    } finally {
      if (this._activeRequest === active) this._activeRequest = undefined;
    }
  }

  private async _executeSendMessage(
    text: string,
    generation: number,
    controller: AbortController
  ): Promise<void> {
    const safeUserText = this._promptSecurity.sanitizeText(text, {
      maxLines: 300,
      maxBytes: 100_000,
    }).value;

    const userMessage: ChatMessage = {
      id: Date.now().toString(),
      role: 'user',
      content: safeUserText,
      timestamp: Date.now(),
    };

    this._messages.push(userMessage);
    this._postMessage({
      type: 'addMessage',
      message: userMessage,
    });

    this._status = 'thinking';
    this._postMessage({ type: 'updateStatus', status: this._status });

    try {
      const systemPrompt = await this._client.getSystemPrompt();
      const repositoryContext =
        await this._repositoryContext.buildRepositoryContext(safeUserText);
      const ollamaMessages = [
        { role: 'system' as const, content: systemPrompt },
        { role: 'system' as const, content: repositoryContext },
        ...this._messages.map((m) => ({
          role: m.role as 'user' | 'assistant',
          content: this._promptSecurity.sanitizeText(m.content, {
            maxLines: 500,
            maxBytes: 200_000,
          }).value,
        })),
      ];

      let assistantContent = '';

      await this._client.chat(ollamaMessages, (token) => {
        if (generation !== this._conversationGeneration) return;
        assistantContent += token;
        this._postMessage({
          type: 'streamToken',
          token,
        });
      }, controller.signal);

      if (generation !== this._conversationGeneration) return;

      const assistantMessage: ChatMessage = {
        id: Date.now().toString(),
        role: 'assistant',
        content: assistantContent,
        timestamp: Date.now(),
      };

      this._messages.push(assistantMessage);
      this._postMessage({
        type: 'streamComplete',
        message: assistantMessage,
      });

      this._status = 'ready';
    } catch (error) {
      if (generation !== this._conversationGeneration || controller.signal.aborted) return;
      void error;
      this._postMessage({
        type: 'streamError',
        error: 'The request could not complete safely. No private error details were exposed.',
      });
      this._status = 'error';
    }

    if (generation === this._conversationGeneration) {
      this._postMessage({ type: 'updateStatus', status: this._status });
    }
  }

  private _postMessage(message: HostToWebviewMessage): void {
    if (!isHostToWebviewMessage(message)) return;
    this._view?.webview.postMessage(message);
  }

  private _getHtmlContent(webview: vscode.Webview): string {
    const nonce = this._getNonce();
    const timelineScript = webview.asWebviewUri(
      vscode.Uri.joinPath(this._extensionUri, 'media', 'missionTimeline.js')
    );
    const timelineStyle = webview.asWebviewUri(
      vscode.Uri.joinPath(this._extensionUri, 'media', 'missionTimeline.css')
    );

    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource} 'nonce-${nonce}'; script-src 'nonce-${nonce}';">
  <link rel="stylesheet" href="${timelineStyle}">
  <style nonce="${nonce}">
    :root {
      --bg-primary: var(--vscode-sideBar-background, #1e1e1e);
      --bg-secondary: var(--vscode-editor-background, #252526);
      --text-primary: var(--vscode-editor-foreground, #cccccc);
      --text-secondary: var(--vscode-descriptionForeground, #969696);
      --accent: var(--vscode-focusBorder, #007acc);
      --border: var(--vscode-panel-border, #3c3c3c);
      --user-bubble: var(--vscode-textBlockQuote-background, #2a2d2e);
      --assistant-bubble: var(--vscode-editor-background, #1e1e1e);
      --error-color: var(--vscode-errorForeground, #f48771);
      --success-color: #4ec9b0;
      --warning-color: #cca700;
    }

    * {
      margin: 0;
      padding: 0;
      box-sizing: border-box;
    }

    body {
      font-family: var(--vscode-font-family, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif);
      font-size: var(--vscode-font-size, 13px);
      background-color: var(--bg-primary);
      color: var(--text-primary);
      height: 100vh;
      display: flex;
      flex-direction: column;
      overflow: hidden;
    }

    .header {
      padding: 12px 16px;
      border-bottom: 1px solid var(--border);
      flex-shrink: 0;
    }

    .header h1 {
      font-size: 16px;
      font-weight: 600;
      color: var(--accent);
      letter-spacing: 0.5px;
    }

    .header .subtitle {
      font-size: 11px;
      color: var(--text-secondary);
      margin-top: 2px;
    }

    .status-bar {
      display: flex;
      align-items: center;
      gap: 6px;
      padding: 6px 16px;
      font-size: 11px;
      border-bottom: 1px solid var(--border);
      flex-shrink: 0;
    }

    .status-indicator {
      width: 8px;
      height: 8px;
      border-radius: 50%;
      flex-shrink: 0;
    }

    .status-indicator.ready { background-color: var(--success-color); }
    .status-indicator.thinking { background-color: var(--warning-color); animation: pulse 1s infinite; }
    .status-indicator.model_unavailable { background-color: var(--error-color); }
    .status-indicator.error { background-color: var(--error-color); }

    @keyframes pulse {
      0%, 100% { opacity: 1; }
      50% { opacity: 0.4; }
    }

    .status-text {
      color: var(--text-secondary);
    }

    .chat-container {
      flex: 1;
      overflow-y: auto;
      padding: 12px 16px;
      display: flex;
      flex-direction: column;
      gap: 12px;
    }

    .message {
      max-width: 100%;
      padding: 10px 14px;
      border-radius: 8px;
      line-height: 1.5;
      word-wrap: break-word;
      white-space: pre-wrap;
    }

    .message.user {
      background-color: var(--user-bubble);
      border: 1px solid var(--border);
      align-self: flex-end;
    }

    .message.assistant {
      background-color: var(--assistant-bubble);
      border: 1px solid var(--border);
      align-self: flex-start;
    }

    .message .role-label {
      font-size: 10px;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.5px;
      color: var(--text-secondary);
      margin-bottom: 4px;
    }

    .message .content {
      color: var(--text-primary);
    }

    .message .content p {
      margin-bottom: 8px;
    }

    .message .content p:last-child {
      margin-bottom: 0;
    }

    .message .content code {
      font-family: var(--vscode-editor-font-family, 'Consolas', 'Courier New', monospace);
      font-size: 12px;
      background-color: var(--bg-primary);
      padding: 1px 4px;
      border-radius: 3px;
    }

    .message .content pre {
      background-color: var(--bg-primary);
      padding: 10px;
      border-radius: 6px;
      overflow-x: auto;
      margin: 8px 0;
    }

    .message .content pre code {
      background: none;
      padding: 0;
    }

    .input-area {
      padding: 12px 16px;
      border-top: 1px solid var(--border);
      flex-shrink: 0;
      display: flex;
      gap: 8px;
      align-items: flex-end;
    }

    .input-area textarea {
      flex: 1;
      background-color: var(--bg-secondary);
      color: var(--text-primary);
      border: 1px solid var(--border);
      border-radius: 6px;
      padding: 8px 12px;
      font-family: var(--vscode-font-family, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif);
      font-size: var(--vscode-font-size, 13px);
      resize: none;
      min-height: 36px;
      max-height: 120px;
      outline: none;
    }

    .input-area textarea:focus {
      border-color: var(--accent);
    }

    .input-area textarea::placeholder {
      color: var(--text-secondary);
    }

    .input-area button {
      background-color: var(--accent);
      color: #ffffff;
      border: none;
      border-radius: 6px;
      padding: 8px 16px;
      font-size: 13px;
      cursor: pointer;
      white-space: nowrap;
      height: 36px;
      display: flex;
      align-items: center;
      gap: 4px;
    }

    .input-area button:hover {
      opacity: 0.9;
    }

    .input-area button:disabled {
      opacity: 0.5;
      cursor: not-allowed;
    }

    .input-area button.secondary {
      background-color: transparent;
      border: 1px solid var(--border);
      color: var(--text-primary);
    }

    .input-area button.secondary:hover {
      background-color: var(--user-bubble);
    }

    .welcome {
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      height: 100%;
      text-align: center;
      padding: 24px;
      color: var(--text-secondary);
    }

    .welcome.hidden {
      display: none;
    }

    .welcome h2 {
      font-size: 20px;
      color: var(--accent);
      margin-bottom: 8px;
    }

    .welcome p {
      font-size: 13px;
      line-height: 1.6;
      max-width: 280px;
    }

    .error-message {
      color: var(--error-color);
      padding: 8px 12px;
      background-color: rgba(244, 135, 113, 0.1);
      border-radius: 6px;
      font-size: 12px;
    }

    .typing-indicator {
      display: flex;
      gap: 4px;
      padding: 4px 0;
    }

    .typing-indicator span {
      width: 6px;
      height: 6px;
      border-radius: 50%;
      background-color: var(--text-secondary);
      animation: bounce 1.4s infinite ease-in-out;
    }

    .typing-indicator span:nth-child(2) { animation-delay: 0.2s; }
    .typing-indicator span:nth-child(3) { animation-delay: 0.4s; }

    @keyframes bounce {
      0%, 80%, 100% { transform: translateY(0); }
      40% { transform: translateY(-6px); }
    }
  </style>
</head>
<body>
  <div class="header">
    <h1>JARVIS</h1>
    <div class="subtitle">NightCode Local Intelligence</div>
  </div>

  <div class="status-bar">
    <div class="status-indicator ready" id="statusIndicator"></div>
    <span class="status-text" id="statusText">Local Intelligence ready</span>
  </div>

  <div id="missionTimelineRoot"></div>

  <div class="chat-container" id="chatContainer">
    <div class="welcome" id="welcome">
      <h2>JARVIS</h2>
      <p>NightCode Local Intelligence is ready. Ask me anything about your code.</p>
    </div>
  </div>

  <div class="input-area">
    <textarea id="promptInput" placeholder="Ask JARVIS..." rows="1"></textarea>
    <button id="sendBtn" title="Send">Send</button>
    <button id="newMissionBtn" class="secondary" title="New Mission">New</button>
  </div>

  <script nonce="${nonce}" src="${timelineScript}"></script>
  <script nonce="${nonce}">
    (function() {
      const vscode = acquireVsCodeApi();
      window.jarvisVscodeApi = vscode;
      const chatContainer = document.getElementById('chatContainer');
      const welcome = document.getElementById('welcome');
      const promptInput = document.getElementById('promptInput');
      const sendBtn = document.getElementById('sendBtn');
      const newMissionBtn = document.getElementById('newMissionBtn');
      const statusIndicator = document.getElementById('statusIndicator');
      const statusText = document.getElementById('statusText');

      let isProcessing = false;
      let currentAssistantMessage = null;

      function updateStatus(status) {
        statusIndicator.className = 'status-indicator ' + status;
        switch (status) {
          case 'ready':
            statusText.textContent = 'Local Intelligence ready';
            break;
          case 'thinking':
            statusText.textContent = 'Thinking...';
            break;
          case 'model_unavailable':
            statusText.textContent = 'Model unavailable';
            break;
          case 'error':
            statusText.textContent = 'Error';
            break;
        }
      }

      function addMessage(message) {
        welcome.classList.add('hidden');
        const div = document.createElement('div');
        div.className = 'message ' + message.role;
        div.id = 'msg-' + message.id;

        const roleLabel = document.createElement('div');
        roleLabel.className = 'role-label';
        roleLabel.textContent = message.role === 'user' ? 'You' : 'JARVIS';
        div.appendChild(roleLabel);

        const content = document.createElement('div');
        content.className = 'content';
        content.textContent = message.content;
        div.appendChild(content);

        chatContainer.appendChild(div);
        chatContainer.scrollTop = chatContainer.scrollHeight;
      }

      function streamToken(token) {
        if (!currentAssistantMessage) {
          const div = document.createElement('div');
          div.className = 'message assistant';
          div.id = 'msg-streaming';

          const roleLabel = document.createElement('div');
          roleLabel.className = 'role-label';
          roleLabel.textContent = 'JARVIS';
          div.appendChild(roleLabel);

          const content = document.createElement('div');
          content.className = 'content';
          content.textContent = '';
          div.appendChild(content);

          chatContainer.appendChild(div);
          currentAssistantMessage = content;
        }

        currentAssistantMessage.textContent += token;
        chatContainer.scrollTop = chatContainer.scrollHeight;
      }

      function streamComplete(message) {
        if (currentAssistantMessage) {
          const streamingDiv = document.getElementById('msg-streaming');
          if (streamingDiv) {
            streamingDiv.id = 'msg-' + message.id;
          }
          currentAssistantMessage = null;
        } else {
          addMessage(message);
        }
        isProcessing = false;
        updateInputState();
      }

      function streamError(error) {
        if (currentAssistantMessage) {
          const streamingDiv = document.getElementById('msg-streaming');
          if (streamingDiv) {
            streamingDiv.remove();
          }
          currentAssistantMessage = null;
        }

        const div = document.createElement('div');
        div.className = 'error-message';
        div.textContent = 'Error: ' + error;
        chatContainer.appendChild(div);
        chatContainer.scrollTop = chatContainer.scrollHeight;

        isProcessing = false;
        updateInputState();
      }

      function showBusy(error) {
        const div = document.createElement('div');
        div.className = 'error-message';
        div.textContent = error;
        chatContainer.appendChild(div);
        chatContainer.scrollTop = chatContainer.scrollHeight;
      }

      function clearMessages() {
        chatContainer.innerHTML = '';
        welcome.classList.remove('hidden');
        currentAssistantMessage = null;
        isProcessing = false;
        updateInputState();
      }

      function updateInputState() {
        promptInput.disabled = isProcessing;
        sendBtn.disabled = isProcessing || !promptInput.value.trim();
      }

      function sendMessage() {
        const text = promptInput.value.trim();
        if (!text || isProcessing) return;

        promptInput.value = '';
        promptInput.rows = 1;
        isProcessing = true;
        updateInputState();

        vscode.postMessage({ type: 'sendMessage', text });
      }

      // Auto-resize textarea
      promptInput.addEventListener('input', function() {
        this.rows = 1;
        this.rows = Math.min(6, Math.max(1, Math.ceil(this.scrollHeight / 20)));
        updateInputState();
      });

      promptInput.addEventListener('keydown', function(e) {
        if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault();
          sendMessage();
        }
      });

      sendBtn.addEventListener('click', sendMessage);

      newMissionBtn.addEventListener('click', function() {
        vscode.postMessage({ type: 'newMission' });
      });

      // Handle messages from extension
      window.addEventListener('message', function(event) {
        const message = event.data;
        if (!window.jarvisWebviewContract || !window.jarvisWebviewContract.isHostMessage(message)) return;
        switch (message.type) {
          case 'updateStatus':
            updateStatus(message.status);
            break;
          case 'addMessage':
            addMessage(message.message);
            break;
          case 'streamToken':
            streamToken(message.token);
            break;
          case 'streamComplete':
            streamComplete(message.message);
            break;
          case 'streamError':
            streamError(message.error);
            break;
          case 'chatBusy':
            showBusy(message.error);
            break;
          case 'clearMessages':
            clearMessages();
            break;
        }
      });

      // Initial health check
      vscode.postMessage({ type: 'checkHealth' });
    })();
  </script>
</body>
</html>`;
  }

  private _getNonce(): string {
    return randomBytes(32).toString('base64');
  }
}
