import {
  ExecutionReadinessReasonCode,
  MissionComplexity,
  MissionRisk,
  PlannedMission,
} from '../planner/MissionAnalysis';
import {
  ApprovedMission,
  MissionBlocker,
  MissionReview,
  MissionReviewStatus,
  MissionWarning,
} from './domain/MissionReview';

const MISSING_CONTEXT: Readonly<Partial<Record<ExecutionReadinessReasonCode, string>>> = {
  MISSING_WORKSPACE_CONTEXT: 'Selected workspace context',
  NO_RELEVANT_FILES: 'Relevant files',
  AMBIGUOUS_OBJECTIVE: 'A single, unambiguous objective',
  CONTEXT_TRUNCATED: 'Complete repository context',
  CONFLICTING_REPOSITORY_SIGNALS: 'Consistent repository signals',
  TEST_STRATEGY_UNKNOWN: 'Build or test strategy',
  SECURITY_CONTEXT_INSUFFICIENT: 'Security-sensitive repository context',
};

const FILE_ESTIMATES: Readonly<Record<MissionComplexity, number>> = {
  [MissionComplexity.Low]: 1,
  [MissionComplexity.Medium]: 3,
  [MissionComplexity.High]: 6,
  [MissionComplexity.VeryHigh]: 10,
};

export type MissionApprovalErrorCode =
  | 'EXPLICIT_APPROVAL_REQUIRED'
  | 'MISSION_BLOCKED';

export class MissionApprovalError extends Error {
  constructor(readonly code: MissionApprovalErrorCode, message: string) {
    super(message);
    this.name = 'MissionApprovalError';
  }
}

/** Pure domain service: it reviews and approves values without executing work. */
export class MissionReviewService {
  review(mission: PlannedMission): MissionReview {
    const missingContext = this.missingContext(mission);
    const blockers = this.blockers(mission, missingContext);
    const warnings = this.warnings(mission);
    const approvalRequired = mission.analysis.risk === MissionRisk.High ||
      missingContext.length > 0 || blockers.length > 0;
    const status = blockers.length > 0
      ? MissionReviewStatus.Blocked
      : approvalRequired
        ? MissionReviewStatus.ApprovalRequired
        : MissionReviewStatus.Ready;

    return {
      missionId: mission.id,
      blockers,
      warnings,
      missingContext,
      estimatedAffectedFileCount: this.estimatedAffectedFileCount(mission),
      executionReady: blockers.length === 0 && mission.analysis.executionReady,
      approvalRequired,
      status,
    };
  }

  approve(mission: PlannedMission, explicitlyApproved: boolean): ApprovedMission {
    if (!explicitlyApproved) {
      throw new MissionApprovalError(
        'EXPLICIT_APPROVAL_REQUIRED',
        'Mission approval must be explicit.'
      );
    }
    const review = this.review(mission);
    if (review.blockers.length > 0) {
      throw new MissionApprovalError(
        'MISSION_BLOCKED',
        'A blocked mission review cannot be approved.'
      );
    }
    return { mission, review, explicitlyApproved: true };
  }

  private missingContext(mission: PlannedMission): readonly string[] {
    const reason = mission.analysis.executionReadinessReasonCode;
    const item = reason ? MISSING_CONTEXT[reason] : undefined;
    return item ? [item] : [];
  }

  private blockers(
    mission: PlannedMission,
    missingContext: readonly string[]
  ): readonly MissionBlocker[] {
    if (missingContext.length > 0) {
      return [{
        code: 'MISSING_CONTEXT',
        message: `Mission is missing required context: ${missingContext.join(', ')}.`,
      }];
    }
    if (!mission.analysis.executionReady) {
      return [{
        code: 'MISSION_NOT_EXECUTION_READY',
        message: mission.analysis.notReadyReason ?? 'Mission planning is incomplete.',
      }];
    }
    return [];
  }

  private warnings(mission: PlannedMission): readonly MissionWarning[] {
    const warnings: MissionWarning[] = [];
    if (mission.analysis.risk === MissionRisk.High) {
      warnings.push({ code: 'HIGH_RISK', message: 'Mission has a high risk assessment.' });
    }
    if (mission.analysis.repositoryImpact === 'broad') {
      warnings.push({
        code: 'BROAD_REPOSITORY_IMPACT',
        message: 'Mission may affect multiple repository areas.',
      });
    }
    if (mission.analysis.contextQuality === 'partial') {
      warnings.push({
        code: 'PARTIAL_CONTEXT',
        message: 'Repository context is partial.',
      });
    }
    return warnings;
  }

  private estimatedAffectedFileCount(mission: PlannedMission): number {
    const confirmed = new Set(mission.analysis.confirmedFiles ?? []).size;
    return confirmed || FILE_ESTIMATES[mission.analysis.complexity];
  }
}
