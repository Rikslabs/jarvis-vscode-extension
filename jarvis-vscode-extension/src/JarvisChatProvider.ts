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
  private _planEngineeringMissionHandler?: (objective: string) => Promise<string>;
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
    private readonly _promptSecurity = new PromptSecurityService(),
    private readonly _logger?: { readonly info: (message: string) => void }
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
    this._planEngineeringMissionHandler = undefined;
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

  /**
   * Registers the future engineering-mission planning entry point.
   * The chat path intentionally does not invoke it yet.
   */
  public setPlanEngineeringMissionHandler(handler: (objective: string) => Promise<string>): void {
    this._planEngineeringMissionHandler = handler;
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
        case 'composerMessage':
          await this._handleSendMessage(data.text, data.mode);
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
        case 'engineeringMemoryUse':
          if (data.revision === this._timelineRevision) {
            const summary = this._promptSecurity.sanitizeText(data.summary, { maxLines: 8, maxBytes: 500 }).value.trim();
            if (summary) {
              const prefix = data.intent === 'plan'
                ? 'Prepare a plan using this repository memory as context:'
                : data.intent === 'act'
                  ? 'Prepare an actionable change using this repository memory as context:'
                  : 'Use this repository memory as context:';
              this._postMessage({ type: 'composerDraft', text: `${prefix}\n\n“${summary}”`, sourceType: 'memory', sourceTitle: summary });
            }
          }
          break;
        case 'historyContinue':
          if (data.revision === this._timelineRevision) {
            const title = this._promptSecurity.sanitizeText(data.title, { maxLines: 4, maxBytes: 160 }).value.trim();
            const summary = this._promptSecurity.sanitizeText(data.stepSummary, { maxLines: 8, maxBytes: 500 }).value.trim();
            const diagnostics = data.diagnostics
              .map((item) => this._promptSecurity.sanitizeText(item, { maxLines: 4, maxBytes: 500 }).value.trim())
              .filter(Boolean).join('\n- ');
            if (title && summary) this._postMessage({ type: 'composerDraft', text: `Continue this previous mission using the current repository state.\n\nOriginal objective:\n“${title}”\n\nPrevious summary:\n“${summary}”${diagnostics ? `\n\nPrevious findings:\n- ${diagnostics}` : ''}\n\nRe-evaluate previous findings and create a new plan before any action.`, sourceType: 'history', sourceTitle: title });
          }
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

  private async _handleSendMessage(text: string, mode?: 'send' | 'plan' | 'act'): Promise<void> {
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
    const operation = this._executeSendMessage(text, generation, controller, mode);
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
    controller: AbortController,
    mode?: 'send' | 'plan' | 'act'
  ): Promise<void> {
    const started = Date.now();
    const timing = (stage: string): void => this._logger?.info(`[ChatTiming] ${stage}: ${Date.now() - started} ms`);
    timing('request received');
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
      if (this._planEngineeringMissionHandler && (mode === 'plan' || mode === 'act' || (mode === undefined && isEngineeringRequest(safeUserText)))) {
        await this._planEngineeringMissionHandler(safeUserText);
        if (generation !== this._conversationGeneration) return;

        const acknowledgement: ChatMessage = {
          id: Date.now().toString(),
          role: 'assistant',
          content: 'Mission planned. Review it in Mission Control.',
          timestamp: Date.now(),
        };
        this._messages.push(acknowledgement);
        this._postMessage({ type: 'streamComplete', message: acknowledgement });
        this._status = 'ready';
        this._postMessage({ type: 'updateStatus', status: this._status });
        return;
      }

      const systemPrompt = await this._client.getSystemPrompt();
      timing('routing complete');
      const casualChat = isCasualChatRequest(safeUserText);
      const repositoryContext = casualChat
        ? ''
        : await this._repositoryContext.buildRepositoryContext(safeUserText);
      timing('context collection complete');
      const recentMessages = this._messages.slice(-12);
      const ollamaMessages = [
        { role: 'system' as const, content: systemPrompt },
        ...(repositoryContext ? [{ role: 'system' as const, content: repositoryContext }] : []),
        ...recentMessages.map((m) => ({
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
      }, controller.signal, mode === 'plan' || mode === 'act'
        ? undefined
        : { numPredict: casualChat ? 192 : 768 });
      timing('provider response complete');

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
      timing('response published');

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
       --bg-primary: var(--vscode-sideBar-background, #07111d);
       --bg-secondary: var(--vscode-editor-background, #0d1724);
       --text-primary: var(--vscode-editor-foreground, #dbeaff);
       --text-secondary: var(--vscode-descriptionForeground, #8296ad);
       --accent: var(--vscode-focusBorder, #43d9ff);
       --accent-blue: #6c7dff;
       --border: var(--vscode-panel-border, #23364f);
       --user-bubble: #1d3970;
       --assistant-bubble: rgba(13, 24, 40, .92);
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
       background: radial-gradient(circle at 10% 0%, rgba(67,217,255,.07), transparent 34%), var(--bg-primary);
      color: var(--text-primary);
      height: 100vh;
      display: flex;
      flex-direction: column;
      overflow: hidden;
    }

    .header {
       padding: 16px 18px 13px;
       border-bottom: 1px solid rgba(67,217,255,.16);
       background: rgba(8, 17, 30, .72);
       box-shadow: 0 8px 24px rgba(0,0,0,.16);
      flex-shrink: 0;
    }

    .header h1 {
      font-size: 16px;
      font-weight: 600;
       color: var(--accent);
       text-shadow: 0 0 18px rgba(67,217,255,.38);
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
       padding: 7px 18px;
      font-size: 11px;
       border-bottom: 1px solid rgba(67,217,255,.1);
       background: rgba(4, 10, 18, .42);
      flex-shrink: 0;
    }

    .status-indicator {
      width: 8px;
      height: 8px;
      border-radius: 50%;
      flex-shrink: 0;
    }

     .status-indicator.ready { background-color: var(--success-color); box-shadow: 0 0 10px rgba(78,201,176,.7); }
     .status-indicator.thinking { background-color: var(--warning-color); animation: pulse 1s infinite; box-shadow: 0 0 10px rgba(255,193,92,.55); }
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
      flex: 1 1 50%;
      min-height: 0;
      overflow-y: auto;
       padding: 18px 18px 28px;
      display: flex;
      flex-direction: column;
       gap: 16px;
       scroll-behavior: smooth;
    }

    .message {
       max-width: min(92%, 720px);
       padding: 13px 15px;
       border-radius: 12px;
      line-height: 1.5;
      word-wrap: break-word;
      white-space: pre-wrap;
    }

    .message.user {
       background: linear-gradient(135deg, #294ca2, #17306c);
       border: 1px solid rgba(123,163,255,.42);
       border-bottom-right-radius: 4px;
       box-shadow: 0 8px 22px rgba(0,0,0,.18);
      align-self: flex-end;
    }

    .message.assistant {
       background: linear-gradient(145deg, rgba(17,32,52,.96), rgba(9,19,33,.96));
       border: 1px solid rgba(67,217,255,.16);
       border-left: 2px solid rgba(67,217,255,.72);
       border-bottom-left-radius: 4px;
       box-shadow: 0 10px 26px rgba(0,0,0,.2);
      align-self: flex-start;
    }

    .message .role-label {
      font-size: 10px;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.5px;
       color: var(--accent);
       letter-spacing: .12em;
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
       background: #050c16;
       border: 1px solid rgba(67,217,255,.12);
      padding: 1px 4px;
      border-radius: 3px;
    }

    .message .content pre {
      background-color: var(--bg-primary);
       padding: 13px;
       border-radius: 9px;
      overflow-x: auto;
       margin: 10px 0;
       box-shadow: inset 0 1px rgba(255,255,255,.03);
    }

    .message .content pre code {
      background: none;
      padding: 0;
    }

    .input-area {
       padding: 14px 18px 16px;
       border-top: 1px solid rgba(67,217,255,.16);
       background: rgba(7, 16, 28, .88);
       box-shadow: 0 -10px 28px rgba(0,0,0,.2);
      flex-shrink: 0;
      display: flex;
      gap: 8px;
      align-items: flex-end;
      flex-wrap: wrap;
    }

    #missionTimelineRoot {
      flex: 1 1 50%;
      min-height: 0;
      overflow-y: auto;
      overflow-x: hidden;
    }

    #missionTimelineRoot > * {
      min-width: 0;
    }

    .input-area textarea {
      flex: 1;
      min-width: 120px;
       background: rgba(13, 27, 45, .92);
      color: var(--text-primary);
       border: 1px solid #29425f;
       border-radius: 10px;
       padding: 10px 13px;
       box-shadow: inset 0 1px rgba(255,255,255,.03);
      font-family: var(--vscode-font-family, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif);
      font-size: var(--vscode-font-size, 13px);
      resize: none;
      min-height: 36px;
      max-height: 120px;
      outline: none;
    }

    .composer-source {
      flex: 0 0 100%;
      display: none;
      min-width: 0;
      margin: 0 0 6px;
      padding: 5px 8px;
      border-left: 2px solid var(--accent);
      color: var(--text-secondary);
      font-size: 11px;
      overflow: hidden;
    }

    .composer-source.visible { display: block; }
    .composer-source strong { color: var(--text-primary); margin-right: 6px; }
    .composer-source span { display: inline-block; max-width: 100%; overflow: hidden; text-overflow: ellipsis; vertical-align: bottom; white-space: nowrap; }

    .input-area textarea:focus {
       border-color: var(--accent);
       box-shadow: 0 0 0 2px rgba(67,217,255,.12), 0 0 20px rgba(67,217,255,.1);
    }

    .input-area textarea::placeholder {
       color: #66809c;
    }

    .input-area button {
       background: linear-gradient(135deg, var(--accent-blue), #26b9e8);
      color: #ffffff;
      border: none;
       border-radius: 9px;
       padding: 9px 14px;
       font-weight: 600;
      font-size: 13px;
      cursor: pointer;
      white-space: nowrap;
      height: 36px;
      display: flex;
      align-items: center;
      gap: 4px;
      flex: 0 0 auto;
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
       background: rgba(67,217,255,.08);
       border-color: rgba(67,217,255,.35);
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
       background: rgba(244, 135, 113, 0.08);
       border: 1px solid rgba(244,135,113,.2);
       border-left: 2px solid var(--error-color);
       border-radius: 8px;
       box-shadow: 0 6px 16px rgba(0,0,0,.14);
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
    <div id="composerSource" class="composer-source" aria-live="polite"><strong></strong><span></span></div>
    <textarea id="promptInput" placeholder="Ask JARVIS..." rows="1"></textarea>
    <button id="sendBtn" title="Send">Send</button>
    <button id="planBtn" class="secondary" title="Plan">Plan</button>
    <button id="actBtn" class="secondary" title="Act">Act</button>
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
      const composerSource = document.getElementById('composerSource');
      const sendBtn = document.getElementById('sendBtn');
      const planBtn = document.getElementById('planBtn');
      const actBtn = document.getElementById('actBtn');
      const newMissionBtn = document.getElementById('newMissionBtn');
      const statusIndicator = document.getElementById('statusIndicator');
      const statusText = document.getElementById('statusText');

      let isProcessing = false;
      let currentAssistantMessage = null;
      let composerDraftSource = { sourceType: 'manual', sourceTitle: '' };

      function updateComposerSource(sourceType, sourceTitle) {
        composerDraftSource = { sourceType: sourceType || 'manual', sourceTitle: sourceTitle || '' };
        const label = composerDraftSource.sourceType === 'history' ? 'History' : composerDraftSource.sourceType === 'memory' ? 'Memory' : '';
        composerSource.classList.toggle('visible', Boolean(label && composerDraftSource.sourceTitle && promptInput.value));
        composerSource.querySelector('strong').textContent = label;
        composerSource.querySelector('span').textContent = composerDraftSource.sourceTitle;
      }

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

      function setComposerDraft(text) {
        promptInput.value = text;
        promptInput.rows = Math.min(6, Math.max(1, Math.ceil(promptInput.scrollHeight / 20)));
        promptInput.focus();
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
        updateComposerSource('manual', '');
        promptInput.value = '';
        updateInputState();
      }

      function updateInputState() {
        promptInput.disabled = isProcessing;
        sendBtn.disabled = isProcessing || !promptInput.value.trim();
      }

      function sendMessage(mode) {
        const text = promptInput.value.trim();
        if (!text || isProcessing) return;

        promptInput.value = '';
        promptInput.rows = 1;
        isProcessing = true;
        updateInputState();

        vscode.postMessage({ type: 'composerMessage', mode, text });
      }

      // Auto-resize textarea
      promptInput.addEventListener('input', function() {
        this.rows = 1;
        this.rows = Math.min(6, Math.max(1, Math.ceil(this.scrollHeight / 20)));
        updateInputState();
        if (!this.value.trim()) updateComposerSource('manual', '');
      });

      promptInput.addEventListener('keydown', function(e) {
        if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault();
          sendMessage('send');
        }
      });

      sendBtn.addEventListener('click', () => sendMessage('send'));
      planBtn.addEventListener('click', () => sendMessage('plan'));
      actBtn.addEventListener('click', () => sendMessage('act'));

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
          case 'composerDraft':
            setComposerDraft(message.text);
            updateComposerSource(message.sourceType, message.sourceTitle);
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

export function isCasualChatRequest(value: string): boolean {
  const text = value.toLowerCase().replace(/[^a-z0-9? ]+/g, ' ').replace(/\s+/g, ' ').trim();
  return /^(hey(?: jarvis)?|hello(?: jarvis)?|hi(?: jarvis)?|how are you\??|what can you do\??|thanks|thank you)$/.test(text);
}

function isEngineeringRequest(value: string): boolean {
  const text = value.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  if (!text) return false;
  return [
    /\banaly[sz]e (?:this )?repository\b/,
    /\bidentify (?:the )?(?:main )?entry points?\b/,
    /\binspect (?:the )?(?:repository|architecture|dependencies)\b/,
    /\binvestigate (?:the )?(?:bug|issue)\b/,
    /\bdiagnose (?:the )?(?:bug|issue|problem)\b/,
    /\breview (?:the )?(?:repository|codebase|code)\b/,
    /\bplan (?:the )?(?:implementation|changes?)\b/,
    /\banaly[sz]e impact\b/,
    /\bdo not modify (?:any )?files?\b/,
  ].some((pattern) => pattern.test(text));
}
