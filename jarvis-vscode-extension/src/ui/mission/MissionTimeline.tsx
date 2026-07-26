import React, { useEffect, useMemo, useRef } from 'react';
import type { PlannedMission } from '../../planner/MissionAnalysis';
import { MissionStatus, MissionStepStatus } from '../../planner/domain/Mission';
import type { MissionStepResult } from '../../execution/domain/MissionStepResult';
import type { MissionReview } from '../../review/domain/MissionReview';
import type { EngineeringExecutionEventPhase } from '../../execution/EngineeringExecutor';
import { ActivityConsole } from './ActivityConsole';
import { MissionHistory } from './MissionHistory';
import type { MissionHistoryRecord } from '../../services/MissionHistoryRepository';
import type { MissionFindings } from '../../planner/domain/MissionFindings';
import type { CodeReviewResult, RepositoryArchitectureGraph, RepositoryImpactAnalysis, RepositoryIntelligenceSnapshot } from '../../services/RepositoryIntelligenceService';
import { RepositoryIntelligence } from './RepositoryIntelligence';
import { SmartCodeReview } from './SmartCodeReview';
import { ArchitectureExplorer } from './ArchitectureExplorer';
import { ImpactAnalysis } from './ImpactAnalysis';
import type { MissionWorkspaceAction, MissionWorkspaceModel } from '../MissionWorkspace';
import { MISSION_WORKSPACE_STEP_LIMIT } from '../MissionWorkspace';
import { EngineeringMemory } from './EngineeringMemory';
import type { EngineeringMemoryViewModel } from './EngineeringMemory';
import type { EngineeringMemoryCategory } from '../../services/EngineeringMemoryRepository';
import { RepositorySearch } from './RepositorySearch';
import type { RepositorySearchCategory, RepositorySearchModel } from '../../services/RepositorySearchService';
import type { JarvisSettingsModel } from '../../services/JarvisSettingsService';
import { WorkspaceNavigation } from './WorkspaceNavigation';
import type { MissionRecoveryProjection } from '../../services/MissionRecoveryRepository';

export interface MissionTimelineExecutionEvent {
  readonly id: string;
  readonly sequence: number;
  readonly stepId: string;
  readonly timestamp: string;
  readonly phase: EngineeringExecutionEventPhase;
  readonly status: 'active' | 'completed' | 'failed';
  readonly details: string;
}

export interface MissionTimelineViewModel {
  readonly mission: PlannedMission | null;
  readonly review?: MissionReview;
  readonly approved?: boolean;
  readonly stepResults?: Readonly<Record<string, MissionStepResult>>;
  readonly availableActions?: readonly MissionTimelineAction[];
  readonly actionFeedback?: { readonly kind: 'success' | 'blocked' | 'failure'; readonly message: string };
  readonly executionEvents?: readonly MissionTimelineExecutionEvent[];
  readonly actionRunning?: boolean;
  readonly missionHistory?: readonly MissionHistoryRecord[];
  readonly repositoryIntelligence?: RepositoryIntelligenceSnapshot;
  readonly codeReview?: CodeReviewResult;
  readonly architecture?: RepositoryArchitectureGraph;
  readonly impactAnalysis?: RepositoryImpactAnalysis;
  readonly workspace?: MissionWorkspaceModel;
  readonly engineeringMemory?: EngineeringMemoryViewModel;
  readonly repositorySearch?: RepositorySearchModel;
  readonly settings?: JarvisSettingsModel;
  readonly focusRequest?: { readonly target: 'mission_workspace' | 'repository_search' | 'mission_history' | 'engineering_memory'; readonly requestId: number };
  readonly recovery?: MissionRecoveryProjection;
  readonly findings?: MissionFindings;
}

export type MissionTimelineAction = MissionWorkspaceAction | 'execute_next' | 'refresh_repository';

export interface MissionTimelineProps extends MissionTimelineViewModel {
  readonly onAction?: (action: MissionTimelineAction) => void;
  readonly onCodeReview?: (selectedFiles: readonly string[]) => void;
  readonly onExportCodeReview?: () => void;
  readonly onAnalyzeImpact?: (nodeId: string) => void;
  readonly onMemorySearch?: (category: EngineeringMemoryCategory | undefined, keyword: string) => void;
  readonly onMemoryStateChange?: (id: string, state: 'active' | 'archived') => void;
  readonly onMemorySave?: (category: 'architecture_decision' | 'preference', summary: string) => void;
  readonly onMemoryUse?: (summary: string, intent: 'use' | 'plan' | 'act') => void;
  readonly onHistoryContinue?: (record: MissionHistoryRecord) => void;
  readonly onRepositorySearch?: (query: string, category?: RepositorySearchCategory) => void;
  readonly onRepositoryNavigate?: (resultId: string) => void;
}

export function timelineScrollBehavior(reducedMotion: boolean): ScrollBehavior {
  return reducedMotion ? 'auto' : 'smooth';
}

const LIFECYCLE = ['Planning', 'Review', 'Approved', 'Executing', 'Completed'] as const;

export function MissionTimeline({
  mission,
  review,
  approved = false,
  stepResults = {},
  availableActions = [],
  actionFeedback,
  executionEvents = [],
  actionRunning = false,
  missionHistory = [],
  repositoryIntelligence,
  codeReview,
  architecture,
  impactAnalysis,
  workspace,
  engineeringMemory,
  repositorySearch,
  settings,
  focusRequest,
  recovery,
  findings,
  onAction,
  onCodeReview,
  onExportCodeReview,
  onAnalyzeImpact,
  onMemorySearch,
  onMemoryStateChange,
  onMemorySave,
  onMemoryUse,
  onHistoryContinue,
  onRepositorySearch,
  onRepositoryNavigate,
}: MissionTimelineProps): React.JSX.Element {
  const activeRef = useRef<HTMLLIElement>(null);
  useEffect(() => {
    const reducedMotion = Boolean(settings?.reducedMotion) || (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false);
    activeRef.current?.scrollIntoView({ behavior: timelineScrollBehavior(reducedMotion), block: 'nearest' });
  }, [mission?.currentStepId, settings?.reducedMotion]);

  useEffect(() => {
    if (!focusRequest) return;
    document.getElementById(FOCUS_TARGET_IDS[focusRequest.target])?.focus();
  }, [focusRequest?.requestId, repositoryIntelligence?.workspaceId, architecture?.snapshotKey, missionHistory.length, engineeringMemory]);

  const state = lifecycleState(mission, review, approved);
  const progress = useMemo(() => progressOf(mission), [mission]);
  const duration = Object.values(stepResults).reduce(
    (total, result) => total + result.durationMs,
    0
  );

  if (!mission) {
    return (
      <>
        <WorkspaceNavigation activeTarget={focusRequest ? FOCUS_TARGET_IDS[focusRequest.target] : undefined} availability={{ repositorySearch: Boolean(repositoryIntelligence && architecture), missionHistory: missionHistory.length > 0, engineeringMemory: Boolean(engineeringMemory) }} />
        <RecoveryStatus recovery={recovery} />
        <section id="missionWorkspace" tabIndex={-1} className="mission-timeline mission-timeline--empty" aria-label="Mission workspace">
          <div className="mission-empty-orbit" aria-hidden="true" />
          <p className="mission-eyebrow">MISSION CONTROL</p>
          <h2>No active mission</h2>
          <p>Plan a mission to see its review, execution steps, and diagnostics.</p>
        </section>
        <Indicator label={`Repository Intelligence — ${repositoryIntelligence ? repositoryIntelligence.contextQuality.toUpperCase() : 'IDLE'}`}>
          <RepositoryIntelligence snapshot={repositoryIntelligence} onRefresh={() => onAction?.('refresh_repository')} />
        </Indicator>
        <Indicator label={`Smart Review — ${codeReview ? 'READY' : 'IDLE'}`}>
          <SmartCodeReview snapshot={repositoryIntelligence} review={codeReview} onReview={onCodeReview} onExport={onExportCodeReview} />
        </Indicator>
        <Indicator label={`Architecture — ${architecture ? `${architecture.nodes.length} nodes` : 'IDLE'}`}>
          <ArchitectureExplorer graph={architecture} onAnalyzeImpact={onAnalyzeImpact} />
        </Indicator>
        <Indicator label={`Impact Analysis — ${impactAnalysis ? 'READY' : 'IDLE'}`}>
          <ImpactAnalysis analysis={impactAnalysis} />
        </Indicator>
        <Indicator label={`Memory — ${engineeringMemory ? `${engineeringMemory.entries.length} items` : 'IDLE'}`}>
          <EngineeringMemory model={engineeringMemory} onSearch={onMemorySearch} onStateChange={onMemoryStateChange} onSave={onMemorySave} onUse={onMemoryUse} />
        </Indicator>
        <Indicator label={`Search — ${repositorySearch ? 'READY' : 'IDLE'}`}>
          <RepositorySearch model={repositorySearch} repositoryId={repositoryIntelligence?.workspaceId} repositoryFingerprint={architecture?.snapshotKey} defaultCategory={settings?.defaultRepositorySearchCategory} onSearch={onRepositorySearch} onNavigate={onRepositoryNavigate} />
        </Indicator>
        <Indicator label={`History — ${missionHistory.length} records`}>
          <MissionHistory records={missionHistory} onContinue={onHistoryContinue} />
        </Indicator>
      </>
    );
  }

  const failed = mission.status === MissionStatus.Failed ||
    mission.steps.some((step) => step.status === MissionStepStatus.Failed);
  const awaitingApproval = workspace?.approvalState === 'awaiting_approval';
  return (
    <section id="missionWorkspace" tabIndex={-1} className="mission-timeline" aria-label="Mission workspace">
      <WorkspaceNavigation activeTarget={focusRequest ? FOCUS_TARGET_IDS[focusRequest.target] : undefined} availability={{ repositorySearch: Boolean(repositoryIntelligence && architecture), missionHistory: missionHistory.length > 0, engineeringMemory: Boolean(engineeringMemory) }} />
      <div className="mission-details">
      <RecoveryStatus recovery={recovery} />
      <header className="mission-header">
        <div>
          <p className="mission-eyebrow">MISSION CONTROL</p>
        <p className="mission-eyebrow">{mission.missionType === 'analysis' ? 'Analysis Mission' : 'Execution Mission'}</p>
        <h2>{mission.title}</h2>
        </div>
        <span role="status" aria-live="polite" className={`mission-state mission-state--${failed ? 'failed' : state.key}`}>
          {failed ? 'Failed' : state.label}
        </span>
      </header>
      {mission.missionType === 'analysis' && findings && <section className="mission-findings" aria-label="Mission findings">
        <p className="mission-eyebrow">FINDINGS</p><h3>{findings.summary}</h3>
        <ul>{findings.findings.map((finding, index) => <li key={`${mission.id}:finding:${index}`}><strong>{finding.title}</strong><p>{finding.detail}</p>{finding.severity && <small>{finding.severity}</small>}{finding.file && <small>{finding.file}{finding.line ? `:${finding.line}` : ''}</small>}</li>)}</ul>
        {findings.recommendations && <><p className="mission-eyebrow">RECOMMENDATIONS</p><ul>{findings.recommendations.map((item) => <li key={item}>{item}</li>)}</ul></>}
      </section>}

      <div className="mission-lifecycle" aria-label="Mission lifecycle">
        {LIFECYCLE.map((label, index) => (
          <div
            className={`lifecycle-node ${index <= state.index ? 'is-reached' : ''} ${index === state.index ? 'is-current' : ''}`}
            key={label}
          >
            <span>{index + 1}</span><small>{index === 4 && failed ? 'Failed' : label}</small>
          </div>
        ))}
      </div>

      {workspace && <section className="mission-workspace-summary" aria-label="Mission workspace state">
        <span>Model v{workspace.modelVersion}</span>
        <span>Approval: {workspace.approvalState.replaceAll('_', ' ')}</span>
        <span>Execution: {workspace.executionState}</span>
        {workspace.deferred && <span>Authoritative update deferred</span>}
        {review && <div className="mission-review-summary">
          <strong>Review</strong>
          {review.blockers.map((item) => <p key={`blocker:${item.code}`}>Blocker: {item.message}</p>)}
          {review.warnings.map((item) => <p key={`warning:${item.code}`}>Warning: {item.message}</p>)}
          {review.missingContext.map((item) => <p key={`context:${item}`}>Missing context: {item}</p>)}
        </div>}
      </section>}

      <dl className="mission-metrics">
        <Metric label="Risk" value={mission.analysis.risk} tone={mission.analysis.risk} />
        <Metric label="Complexity" value={mission.analysis.complexity.replace('_', ' ')} />
        <Metric label="Progress" value={`Step ${progress.current} / ${progress.total}`} />
        <Metric label="Duration" value={formatDuration(duration)} />
      </dl>

      <progress className="mission-progress" max="100" value={progress.percent}
        aria-label={`${progress.completed} of ${progress.total} steps completed`} />

      <ol className="mission-steps">
        {mission.steps.slice(0, MISSION_WORKSPACE_STEP_LIMIT).map((step) => {
          const result = stepResults[step.id];
          const active = step.id === mission.currentStepId;
          return (
            <li
              className={`mission-step mission-step--${step.status} ${active ? 'is-current' : ''}`}
              key={step.id}
              ref={active ? activeRef : undefined}
              aria-current={active ? 'step' : undefined}
            >
              <span className="step-marker" aria-hidden="true">{step.order}</span>
              <div className="step-content">
                <div className="step-heading">
                  <strong>{step.title}</strong><span>{step.status}</span>
                </div>
                {step.description && <p>{step.description}</p>}
                {step.status === MissionStepStatus.Completed && result && (
                  <div className="step-diagnostics">
                    <span>{formatDuration(result.durationMs)}</span>
                    <p>{result.summary}</p>
                    {result.diagnostics.map((diagnostic, index) => (
                      <code key={`${step.id}:${index}`}>{diagnostic}</code>
                    ))}
                  </div>
                )}
                {step.status === MissionStepStatus.Failed && (
                  <p className="step-error">{result?.error ?? step.failureReason ?? 'Step failed.'}</p>
                )}
              </div>
            </li>
          );
        })}
      </ol>

      <ActivityConsole entries={executionEvents} reducedMotion={settings?.reducedMotion} />
      {(!workspace || workspace.historyOpen) && <MissionHistory records={missionHistory} onContinue={onHistoryContinue} />}
      <Indicator label={`Repository Intelligence — ${repositoryIntelligence ? repositoryIntelligence.contextQuality.toUpperCase() : 'IDLE'}`}>
        <RepositoryIntelligence snapshot={repositoryIntelligence} onRefresh={() => onAction?.('refresh_repository')} />
      </Indicator>
      <Indicator label={`Smart Review — ${codeReview ? 'READY' : 'IDLE'}`}>
        <SmartCodeReview snapshot={repositoryIntelligence} review={codeReview} onReview={onCodeReview} onExport={onExportCodeReview} />
      </Indicator>
      <Indicator label={`Architecture — ${architecture ? `${architecture.nodes.length} nodes` : 'IDLE'}`}>
        <ArchitectureExplorer graph={architecture} onAnalyzeImpact={onAnalyzeImpact} />
      </Indicator>
      <Indicator label={`Impact Analysis — ${impactAnalysis ? 'READY' : 'IDLE'}`}>
        <ImpactAnalysis analysis={impactAnalysis} />
      </Indicator>
      <Indicator label={`Memory — ${engineeringMemory ? `${engineeringMemory.entries.length} items` : 'IDLE'}`}>
          <EngineeringMemory model={engineeringMemory} onSearch={onMemorySearch} onStateChange={onMemoryStateChange} onSave={onMemorySave} onUse={onMemoryUse} />
      </Indicator>
      <Indicator label={`Search — ${repositorySearch ? 'READY' : 'IDLE'}`}>
        <RepositorySearch model={repositorySearch} repositoryId={repositoryIntelligence?.workspaceId} repositoryFingerprint={architecture?.snapshotKey} defaultCategory={settings?.defaultRepositorySearchCategory} onSearch={onRepositorySearch} onNavigate={onRepositoryNavigate} />
      </Indicator>
      </div>

      <footer className={`mission-controls ${awaitingApproval ? 'mission-controls--approval' : ''}`}>
        {actionFeedback && <p className={`mission-feedback mission-feedback--${actionFeedback.kind}`} role="status">{actionFeedback.message}</p>}
        {awaitingApproval ? <div className="mission-approval-actions" aria-label="Mission approval actions">
          <button className="button-secondary" disabled={actionRunning || !Boolean(workspace.actions.reject?.enabled)} onClick={() => onAction?.('reject')}>Cancel</button>
          <button disabled={actionRunning || !Boolean(workspace.actions.approve?.enabled)} onClick={() => onAction?.('approve')}>Approve &amp; Execute</button>
        </div> : !workspace ? <>
          <button disabled={actionRunning || !availableActions.includes('approve')} onClick={() => onAction?.('approve')}>{mission.missionType === 'analysis' ? 'Run Analysis' : 'Approve Mission'}</button>
          <button disabled={actionRunning || !availableActions.includes('execute_next')} onClick={() => onAction?.('execute_next')}>{mission.missionType === 'analysis' ? 'Generate Findings' : 'Execute Next Step'}</button>
          <button className="button-secondary" disabled>Cancel Mission</button>
          <button className="button-secondary" disabled title="Retry will be available in a later stage">Retry</button>
        </> : <div className="mission-action-grid">
          {WORKSPACE_ACTIONS.map(({ action, label }) => {
            const state = workspace?.actions[action];
            const enabled = Boolean(state?.enabled) && !actionRunning;
            return <div className="mission-action" key={action}>
              <button className={action === 'approve' || action === 'start' ? undefined : 'button-secondary'} disabled={!enabled}
                title={enabled ? undefined : state?.reason} onClick={() => onAction?.(action)}>{label}</button>
              {!enabled && state?.reason && <small>{state.reason}</small>}
            </div>;
          })}
        </div>}
        {workspace?.finalResult && <MissionResultSummary mission={mission} result={workspace.finalResult} />}
      </footer>
    </section>
  );
}

function MissionResultSummary({
  mission,
  result,
}: {
  readonly mission: PlannedMission;
  readonly result: NonNullable<MissionWorkspaceModel['finalResult']>;
}): React.JSX.Element {
  const failed = mission.status === MissionStatus.Failed || result.status === MissionStepStatus.Failed;
  const verification = result.status === MissionStepStatus.Completed
    ? 'Passed'
    : result.status === MissionStepStatus.Failed ? 'Failed' : undefined;
  const summary = result.summary.trim();
  return <section className={`mission-result-summary ${failed ? 'mission-result-summary--failure' : 'mission-result-summary--success'}`} aria-label={failed ? 'Mission failed summary' : 'Mission complete summary'}>
    <header className="mission-result-summary__header">
      <span className="mission-result-summary__icon" aria-hidden="true">{failed ? '✕' : '✓'}</span>
      <div><p className="mission-eyebrow">MISSION RESULT</p><h3>{failed ? 'Mission Failed' : 'Mission Complete'}</h3></div>
    </header>
    <div className="mission-result-summary__grid">
      <div><span>Mission</span><strong>{mission.objective || mission.title}</strong></div>
      <div><span>Status</span><strong>{failed ? 'Failed' : 'Completed Successfully'}</strong></div>
      {result.durationMs > 0 && <div><span>Duration</span><strong>{formatDuration(result.durationMs)}</strong></div>}
      {verification && <div><span>Verification</span><strong>{verification}</strong></div>}
    </div>
    {summary && <div className="mission-result-summary__body"><span>Summary</span><p>{summary}</p></div>}
    {failed && result.diagnostics.length > 0 && <div className="mission-result-summary__body"><span>Failure details</span>{result.diagnostics.map((diagnostic, index) => <code key={`final:${index}`}>{diagnostic}</code>)}</div>}
  </section>;
}

function Indicator({ label, children }: { readonly label: string; readonly children: React.ReactNode }): React.JSX.Element {
  return <details className="mission-indicator">
    <summary>{label}</summary>
    <div className="mission-indicator-detail">{children}</div>
  </details>;
}

function RecoveryStatus({ recovery }: { readonly recovery?: MissionRecoveryProjection }): React.JSX.Element | null {
  if (!recovery || recovery.status === 'healthy') return null;
  return <aside className={`mission-recovery mission-recovery--${recovery.status}`} role={recovery.status === 'recoverable' ? 'status' : 'alert'} aria-live="polite" tabIndex={0}>
    <strong>{recovery.status === 'recoverable' ? 'Recoverable work' : recovery.status === 'unavailable' ? 'Recovery unavailable' : 'Recovery attention required'}</strong>
    <p>{recovery.message}</p>
    {recovery.missionTitle && <p>Mission: {recovery.missionTitle}</p>}
    <small>{recovery.canConfirm ? 'Use "JARVIS: Confirm Safe Recovery" to restore without executing.' : recovery.canAbandon ? 'Use "JARVIS: Abandon Recovery" to dismiss this checkpoint.' : recovery.canClear ? 'Use "JARVIS: Clear Invalid Recovery State" to clean up.' : 'Execution remains disabled.'}</small>
  </aside>;
}

const WORKSPACE_ACTIONS: readonly { readonly action: MissionWorkspaceAction; readonly label: string }[] = [
  { action: 'approve', label: 'Approve' },
  { action: 'reject', label: 'Reject' },
  { action: 'start', label: 'Start' },
  { action: 'pause', label: 'Pause' },
  { action: 'resume', label: 'Resume' },
  { action: 'cancel', label: 'Cancel' },
  { action: 'retry', label: 'Retry' },
  { action: 'open_history', label: 'Open History' },
];

const FOCUS_TARGET_IDS = {
  mission_workspace: 'missionWorkspace', repository_search: 'repositorySearch', mission_history: 'missionHistory', engineering_memory: 'engineeringMemory',
} as const;

function Metric({ label, value, tone }: { label: string; value: string; tone?: string }): React.JSX.Element {
  return <div><dt>{label}</dt><dd className={tone ? `tone-${tone}` : undefined}>{value}</dd></div>;
}

function lifecycleState(
  mission: PlannedMission | null,
  review: MissionReview | undefined,
  approved: boolean
): { key: string; label: string; index: number } {
  if (!mission || mission.status === MissionStatus.Draft || mission.status === MissionStatus.Planning) {
    return { key: 'planning', label: 'Planning', index: 0 };
  }
  if (mission.status === MissionStatus.Completed) return { key: 'completed', label: 'Completed', index: 4 };
  if (mission.status === MissionStatus.Failed || mission.steps.some((step) => step.status === MissionStepStatus.Failed)) {
    return { key: 'failed', label: 'Failed', index: 4 };
  }
  if (mission.status === MissionStatus.Running || mission.status === MissionStatus.Paused) {
    return { key: 'executing', label: 'Executing', index: 3 };
  }
  if (approved) return { key: 'approved', label: 'Approved', index: 2 };
  if (review) return { key: 'review', label: 'Review', index: 1 };
  return { key: 'planning', label: 'Planning', index: 0 };
}

function progressOf(mission: PlannedMission | null): {
  current: number; total: number; completed: number; percent: number;
} {
  if (!mission || mission.steps.length === 0) return { current: 0, total: 0, completed: 0, percent: 0 };
  const completed = mission.steps.filter((step) => step.status === MissionStepStatus.Completed).length;
  const currentIndex = mission.currentStepId
    ? mission.steps.findIndex((step) => step.id === mission.currentStepId)
    : -1;
  const failedIndex = mission.steps.findIndex((step) => step.status === MissionStepStatus.Failed);
  const firstIncompleteIndex = mission.steps.findIndex((step) => step.status !== MissionStepStatus.Completed);
  const fallbackIndex = failedIndex >= 0 ? failedIndex : firstIncompleteIndex;
  const current = currentIndex >= 0 ? currentIndex + 1
    : fallbackIndex >= 0 ? fallbackIndex + 1
      : mission.steps.length;
  return {
    current,
    total: mission.steps.length,
    completed,
    percent: Math.round((completed / mission.steps.length) * 100),
  };
}

function formatDuration(durationMs: number): string {
  if (durationMs < 1_000) return `${durationMs} ms`;
  return `${(durationMs / 1_000).toFixed(durationMs < 10_000 ? 1 : 0)} s`;
}
