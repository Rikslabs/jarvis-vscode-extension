import { PlannedMission } from '../../planner/MissionAnalysis';

export const MissionReviewStatus = {
  Ready: 'ready',
  ApprovalRequired: 'approval_required',
  Blocked: 'blocked',
} as const;

export type MissionReviewStatus =
  typeof MissionReviewStatus[keyof typeof MissionReviewStatus];

export type MissionBlockerCode =
  | 'MISSION_NOT_EXECUTION_READY'
  | 'MISSING_CONTEXT';

export interface MissionBlocker {
  readonly code: MissionBlockerCode;
  readonly message: string;
}

export type MissionWarningCode =
  | 'HIGH_RISK'
  | 'BROAD_REPOSITORY_IMPACT'
  | 'PARTIAL_CONTEXT';

export interface MissionWarning {
  readonly code: MissionWarningCode;
  readonly message: string;
}

export interface MissionReview {
  readonly missionId: string;
  readonly blockers: readonly MissionBlocker[];
  readonly warnings: readonly MissionWarning[];
  readonly missingContext: readonly string[];
  readonly estimatedAffectedFileCount: number;
  readonly executionReady: boolean;
  readonly approvalRequired: boolean;
  readonly status: MissionReviewStatus;
}

export interface ApprovedMission {
  readonly mission: PlannedMission;
  readonly review: MissionReview;
  readonly explicitlyApproved: true;
}
