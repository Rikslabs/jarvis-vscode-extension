import React from 'react';
import { createRoot } from 'react-dom/client';
import {
  MissionTimeline,
  MissionTimelineAction,
  MissionTimelineViewModel,
} from './mission/MissionTimeline';
import type { MissionHistoryRecord } from '../services/MissionHistoryRepository';
import { isFreshTimelineMessage, isHostToWebviewMessage } from './webviewMessageContract';
import './mission/MissionTimeline.css';

interface WebviewApi {
  postMessage(message: unknown): void;
}

declare global {
  interface Window {
    jarvisVscodeApi: WebviewApi;
    jarvisWebviewContract: { isHostMessage(value: unknown): boolean };
  }
}

const rootElement = document.getElementById('missionTimelineRoot');
if (rootElement) {
  const root = createRoot(rootElement);
  let lastRevision = -1;
  let userReducedMotion = false;
  const operatingSystemMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)');
  const applyMotionPreference = (): void => { document.documentElement.classList.toggle('jarvis-reduced-motion', userReducedMotion || Boolean(operatingSystemMotion?.matches)); };
  operatingSystemMotion?.addEventListener?.('change', applyMotionPreference);
  window.jarvisWebviewContract = { isHostMessage: isHostToWebviewMessage };
  const render = (model: MissionTimelineViewModel, revision = -1): void => {
    userReducedMotion = Boolean(model.settings?.reducedMotion);
    rootElement.classList.toggle('jarvis-compact', Boolean(model.settings?.compactInterface));
    applyMotionPreference();
    let submitted = false;
    const onAction = (action: MissionTimelineAction): void => {
      if (submitted || (action !== 'refresh_repository' && !model.availableActions?.includes(action))) return;
      submitted = true;
      window.jarvisVscodeApi.postMessage({ type: 'missionTimelineAction', action, revision });
      render({ ...model, availableActions: [] }, revision);
    };
    const onCodeReview = (selectedFiles: readonly string[]): void => window.jarvisVscodeApi.postMessage({ type: 'codeReviewRequest', selectedFiles, revision });
    const onExportCodeReview = (): void => window.jarvisVscodeApi.postMessage({ type: 'codeReviewExport', revision });
    const onAnalyzeImpact = (nodeId: string): void => window.jarvisVscodeApi.postMessage({ type: 'architectureImpactRequest', nodeId, revision });
    const onMemorySearch = (category: string | undefined, keyword: string): void => window.jarvisVscodeApi.postMessage({ type: 'engineeringMemorySearch', repositoryId: model.engineeringMemory?.repositoryId, repositoryFingerprint: model.engineeringMemory?.repositoryFingerprint, category, keyword, revision });
    const onMemoryStateChange = (id: string, state: 'active' | 'archived'): void => window.jarvisVscodeApi.postMessage({ type: 'engineeringMemoryState', repositoryId: model.engineeringMemory?.repositoryId, repositoryFingerprint: model.engineeringMemory?.repositoryFingerprint, id, state, revision });
    const onMemorySave = (category: 'architecture_decision' | 'preference', summary: string): void => window.jarvisVscodeApi.postMessage({ type: 'engineeringMemorySave', repositoryId: model.engineeringMemory?.repositoryId, repositoryFingerprint: model.engineeringMemory?.repositoryFingerprint, category, summary, revision });
    const onMemoryUse = (summary: string, intent: 'use' | 'plan' | 'act'): void => window.jarvisVscodeApi.postMessage({ type: 'engineeringMemoryUse', intent, summary, revision });
    const onHistoryContinue = (record: MissionHistoryRecord): void => window.jarvisVscodeApi.postMessage({ type: 'historyContinue', revision, title: record.title, stepSummary: record.stepSummary, diagnostics: record.diagnostics });
    const onRepositorySearch = (query: string, category?: string): void => window.jarvisVscodeApi.postMessage({ type: 'repositorySearch', repositoryId: model.repositoryIntelligence?.workspaceId, repositoryFingerprint: model.architecture?.snapshotKey, query, category, revision });
    const onRepositoryNavigate = (resultId: string): void => window.jarvisVscodeApi.postMessage({ type: 'repositoryNavigate', repositoryId: model.repositoryIntelligence?.workspaceId, repositoryFingerprint: model.architecture?.snapshotKey, resultId, revision });
    root.render(<MissionTimeline {...model} onAction={onAction} onCodeReview={onCodeReview} onHistoryContinue={onHistoryContinue} onMemorySearch={onMemorySearch} onMemoryStateChange={onMemoryStateChange} onMemorySave={onMemorySave} onMemoryUse={onMemoryUse} onRepositorySearch={onRepositorySearch} onRepositoryNavigate={onRepositoryNavigate} />);
  };
  render({ mission: null });
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    const section = (document.activeElement as HTMLElement | null)?.closest<HTMLElement>('section');
    const fallback = section?.querySelector<HTMLElement>('[aria-pressed="true"], input, button:not(:disabled)') ?? document.getElementById('missionWorkspace');
    fallback?.focus();
  });
  window.addEventListener('message', (event: MessageEvent) => {
    if (!isFreshTimelineMessage(event.data, lastRevision)) return;
    lastRevision = event.data.revision;
    render(event.data.model, event.data.revision);
  });
}
