import {
  ActiveFileContext,
  SelectedCodeContext,
  WorkspaceSearchResult,
} from '../services/RepositoryContextService';

export type MissionState =
  | 'idle'
  | 'planning'
  | 'planned'
  | 'generating_changes'
  | 'preview_ready'
  | 'awaiting_approval'
  | 'applying'
  | 'completed'
  | 'verifying'
  | 'verified'
  | 'verification_failed'
  | 'cancelled'
  | 'error';

export type MissionRisk = 'low' | 'medium' | 'high';
export type PlannedFileAction = 'modify' | 'create' | 'delete';
export type EditProposalAction = 'modify' | 'create';

export interface PlannedFileChange {
  path: string;
  action: PlannedFileAction;
  reason: string;
}

export interface MissionPlan {
  summary: string;
  risk: MissionRisk;
  files: PlannedFileChange[];
  steps: string[];
  warnings: string[];
}

export interface EditProposal {
  path: string;
  action: EditProposalAction;
  originalContent: string;
  proposedContent: string;
}

export interface PendingMission {
  state: MissionState;
  request: string;
  repositoryContext: string;
  activeFile: ActiveFileContext | null;
  selectedText: SelectedCodeContext | null;
  searchResults: WorkspaceSearchResult[];
  plan?: MissionPlan;
  proposals?: EditProposal[];
  error?: string;
}
