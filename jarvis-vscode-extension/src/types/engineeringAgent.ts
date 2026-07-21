import {
  ActiveFileContext,
  SelectedCodeContext,
  WorkspaceInfo,
  WorkspaceSearchResult,
} from '../services/RepositoryContextService';
import { EditProposal, MissionPlan } from './mission';
import { VerificationCheck, VerificationStatus } from './verification';
import type { EngineeringReasoningReport } from './engineeringReasoning';

export type EngineeringMissionState =
  | 'idle'
  | 'collecting_context'
  | 'planning'
  | 'planned'
  | 'generating_changes'
  | 'preview_ready'
  | 'awaiting_approval'
  | 'applying'
  | 'verifying'
  | 'verified'
  | 'verification_failed'
  | 'completed'
  | 'cancelled'
  | 'error';

export interface EngineeringMissionContext {
  repositoryContext: string;
  activeFile: ActiveFileContext | null;
  selectedText: SelectedCodeContext | null;
  relevantSearchResults: WorkspaceSearchResult[];
  workspace: WorkspaceInfo;
}

export interface EngineeringMissionPlan extends MissionPlan {}

export interface EngineeringChangeProposal extends EditProposal {}

export interface EngineeringVerificationSummary {
  status: VerificationStatus;
  duration: number;
  checks: VerificationCheck[];
  warnings: string[];
  errors: string[];
}

export interface EngineeringMissionReport {
  missionId: string;
  objective: string;
  planSummary: string;
  reasoning: EngineeringReasoningReport | null;
  filesProposed: string[];
  filesChanged: string[];
  filesSkipped: string[];
  verificationChecks: VerificationCheck[];
  verificationResult: VerificationStatus | 'not_run';
  errors: string[];
  warnings: string[];
  startedAt: string;
  completedAt: string;
  finalState: EngineeringMissionState;
}

export interface EngineeringMissionHistoryEntry {
  missionId: string;
  title: string;
  objective: string;
  finalState: EngineeringMissionState;
  filesChanged: string[];
  verificationResult: VerificationStatus | 'not_run';
  startedAt: string;
  completedAt: string;
  failureSummary?: string;
}

export interface EngineeringMission {
  id: string;
  title: string;
  objective: string;
  state: EngineeringMissionState;
  startedAt: string;
  completedAt?: string;
  context?: EngineeringMissionContext;
  reasoning?: EngineeringReasoningReport;
  plan?: EngineeringMissionPlan;
  proposals: EngineeringChangeProposal[];
  verification?: EngineeringVerificationSummary;
  report?: EngineeringMissionReport;
  errors: string[];
  warnings: string[];
}

export type EngineeringAgentEventType =
  | 'state_changed'
  | 'progress'
  | 'report_ready';

export interface EngineeringAgentEvent {
  type: EngineeringAgentEventType;
  missionId: string;
  state: EngineeringMissionState;
  message: string;
  timestamp: string;
  report?: EngineeringMissionReport;
}
