import { PlannedMission } from '../planner/MissionAnalysis';
import {
  MissionStatus,
  MissionStep,
  MissionStepStatus,
} from '../planner/domain/Mission';
import { MissionStateMachine } from '../planner/domain/MissionStateMachine';
import { ApprovedMission, MissionReviewStatus } from '../review/domain/MissionReview';
import {
  MissionExecutionContext,
  MissionStepExecutionOutcome,
} from './MissionStepExecutor';
import { MissionStepResult } from './domain/MissionStepResult';

export type MissionExecutionErrorCode =
  | 'MISSION_NOT_APPROVED'
  | 'REVIEW_MISSING'
  | 'MISSION_BLOCKED'
  | 'MISSION_NOT_EXECUTABLE'
  | 'MISSION_MISMATCH'
  | 'CURRENT_STEP_MISSING'
  | 'DEPENDENCY_INCOMPLETE'
  | 'STEP_ALREADY_COMPLETED'
  | 'STEP_ALREADY_ACTIVE'
  | 'STEP_ALREADY_FAILED'
  | 'STEP_BLOCKED'
  | 'STEP_SKIPPED'
  | 'STEP_NOT_PENDING';

export class MissionExecutionError extends Error {
  constructor(
    readonly code: MissionExecutionErrorCode,
    message: string,
    readonly missionId?: string,
    readonly stepId?: string,
    readonly dependencyId?: string
  ) {
    super(message);
    this.name = 'MissionExecutionError';
  }
}

export interface MissionExecutionResult {
  readonly mission: PlannedMission;
  readonly stepResult: MissionStepResult;
}

export class MissionExecutionEngine {
  async executeOne(
    approved: ApprovedMission,
    mission: PlannedMission,
    context: MissionExecutionContext
  ): Promise<MissionExecutionResult> {
    this.validateApproval(approved, mission);
    const step = this.currentStep(mission);
    this.validateStep(step, mission);

    const stateMachine = new MissionStateMachine(
      () => new Date(context.clock.now()).toISOString()
    );
    const activeStep = stateMachine.transitionStep(step, MissionStepStatus.Active);
    context.logger?.log(`Executing mission step ${step.id}.`);

    let finalStep: MissionStep;
    let outcome: MissionStepExecutionOutcome;
    let error: string | null = null;
    try {
      outcome = await context.executor.execute(activeStep, {
        clock: context.clock,
        ...(context.logger ? { logger: context.logger } : {}),
        ...(context.data ? { data: context.data } : {}),
      });
      finalStep = stateMachine.transitionStep(activeStep, MissionStepStatus.Completed);
    } catch (cause) {
      error = cause instanceof Error ? cause.message : String(cause);
      outcome = { summary: 'Mission step execution failed.' };
      finalStep = stateMachine.transitionStep(activeStep, MissionStepStatus.Failed, {
        failureReason: error,
      });
    }

    const steps = mission.steps.map((candidate) =>
      candidate.id === finalStep.id ? finalStep : candidate
    );
    const allCompleted = steps.every(
      (candidate) => candidate.status === MissionStepStatus.Completed
    );
    const currentStepId = allCompleted ? null : this.nextExecutableStepId(steps);
    const updatedMission: PlannedMission = {
      ...mission,
      status: allCompleted ? MissionStatus.Completed : MissionStatus.Running,
      updatedAt: finalStep.completedAt!,
      currentStepId,
      steps,
    };
    const startedMs = Date.parse(finalStep.startedAt!);
    const completedMs = Date.parse(finalStep.completedAt!);
    const stepResult: MissionStepResult = {
      status: finalStep.status as MissionStepResult['status'],
      startedAt: finalStep.startedAt!,
      completedAt: finalStep.completedAt!,
      durationMs: Math.max(0, completedMs - startedMs),
      summary: outcome.summary,
      diagnostics: [...(outcome.diagnostics ?? [])],
      outputs: { ...(outcome.outputs ?? {}) },
      error,
    };
    context.logger?.log(`Mission step ${step.id} ${finalStep.status}.`);
    return { mission: updatedMission, stepResult };
  }

  private validateApproval(approved: ApprovedMission, mission: PlannedMission): void {
    if (!approved || approved.explicitlyApproved !== true) {
      throw new MissionExecutionError('MISSION_NOT_APPROVED', 'Mission is not explicitly approved.');
    }
    if (!approved.review) {
      throw new MissionExecutionError('REVIEW_MISSING', 'Approved mission review is missing.');
    }
    if (approved.mission.id !== mission.id || approved.review.missionId !== mission.id) {
      throw new MissionExecutionError(
        'MISSION_MISMATCH',
        'Approved mission does not match the current mission.',
        mission.id
      );
    }
    if (mission.status !== MissionStatus.Ready && mission.status !== MissionStatus.Running) {
      throw new MissionExecutionError(
        'MISSION_NOT_EXECUTABLE',
        `Mission cannot execute from status ${mission.status}.`,
        mission.id
      );
    }
    if (
      approved.review.status === MissionReviewStatus.Blocked ||
      approved.review.blockers.length > 0 ||
      !approved.review.executionReady
    ) {
      throw new MissionExecutionError(
        'MISSION_BLOCKED',
        'Mission review blocks execution.',
        mission.id
      );
    }
  }

  private currentStep(mission: PlannedMission): MissionStep {
    const step = mission.currentStepId
      ? mission.steps.find((candidate) => candidate.id === mission.currentStepId)
      : undefined;
    if (!step) {
      throw new MissionExecutionError(
        'CURRENT_STEP_MISSING',
        'Current mission step is missing.',
        mission.id,
        mission.currentStepId ?? undefined
      );
    }
    return step;
  }

  private validateStep(step: MissionStep, mission: PlannedMission): void {
    const statusErrors: Partial<Record<MissionStepStatus, MissionExecutionErrorCode>> = {
      [MissionStepStatus.Completed]: 'STEP_ALREADY_COMPLETED',
      [MissionStepStatus.Active]: 'STEP_ALREADY_ACTIVE',
      [MissionStepStatus.Failed]: 'STEP_ALREADY_FAILED',
      [MissionStepStatus.Blocked]: 'STEP_BLOCKED',
      [MissionStepStatus.Skipped]: 'STEP_SKIPPED',
    };
    const statusError = statusErrors[step.status];
    if (statusError) {
      throw new MissionExecutionError(
        statusError,
        `Mission step ${step.id} cannot execute from status ${step.status}.`,
        mission.id,
        step.id
      );
    }
    if (step.status !== MissionStepStatus.Pending) {
      throw new MissionExecutionError(
        'STEP_NOT_PENDING',
        `Mission step ${step.id} is not pending.`,
        mission.id,
        step.id
      );
    }
    const incomplete = step.dependsOn.find((dependencyId) =>
      mission.steps.find((candidate) => candidate.id === dependencyId)?.status !==
        MissionStepStatus.Completed
    );
    if (incomplete) {
      throw new MissionExecutionError(
        'DEPENDENCY_INCOMPLETE',
        `Mission step ${step.id} has an incomplete dependency.`,
        mission.id,
        step.id,
        incomplete
      );
    }
  }

  private nextExecutableStepId(steps: readonly MissionStep[]): string | null {
    return [...steps]
      .sort((left, right) => left.order - right.order || left.id.localeCompare(right.id))
      .find((step) =>
        step.status === MissionStepStatus.Pending &&
        step.dependsOn.every((dependencyId) =>
          steps.find((candidate) => candidate.id === dependencyId)?.status ===
            MissionStepStatus.Completed
        )
      )?.id ?? null;
  }
}
