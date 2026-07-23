import {
  Mission,
  MissionStatus,
  MissionStep,
  MissionStepStatus,
} from './Mission';
import { MissionValidationError } from './MissionValidation';

const MISSION_TRANSITIONS: Readonly<Record<MissionStatus, readonly MissionStatus[]>> = {
  [MissionStatus.Draft]: [MissionStatus.Planning],
  [MissionStatus.Planning]: [MissionStatus.Ready],
  [MissionStatus.Ready]: [MissionStatus.Running],
  [MissionStatus.Running]: [
    MissionStatus.Paused,
    MissionStatus.Completed,
    MissionStatus.Failed,
    MissionStatus.Cancelled,
  ],
  [MissionStatus.Paused]: [MissionStatus.Running, MissionStatus.Cancelled],
  [MissionStatus.Completed]: [],
  [MissionStatus.Failed]: [],
  [MissionStatus.Cancelled]: [],
};

const STEP_TRANSITIONS: Readonly<
  Record<MissionStepStatus, readonly MissionStepStatus[]>
> = {
  [MissionStepStatus.Pending]: [
    MissionStepStatus.Active,
    MissionStepStatus.Blocked,
    MissionStepStatus.Skipped,
  ],
  [MissionStepStatus.Active]: [
    MissionStepStatus.Completed,
    MissionStepStatus.Failed,
  ],
  [MissionStepStatus.Blocked]: [MissionStepStatus.Pending],
  [MissionStepStatus.Completed]: [],
  [MissionStepStatus.Failed]: [],
  [MissionStepStatus.Skipped]: [],
};

const TERMINAL_STEP_STATUSES: ReadonlySet<MissionStepStatus> = new Set([
  MissionStepStatus.Completed,
  MissionStepStatus.Failed,
  MissionStepStatus.Skipped,
]);

export interface StepTransitionOptions {
  readonly failureReason?: string;
}

export class MissionStateMachine {
  constructor(private readonly now: () => string = () => new Date().toISOString()) {}

  transitionMission(mission: Mission, nextStatus: MissionStatus): Mission {
    if (!MISSION_TRANSITIONS[mission.status].includes(nextStatus)) {
      throw new MissionValidationError({
        code: 'invalid_mission_transition',
        message: `Invalid mission transition from "${mission.status}" to "${nextStatus}".`,
        missionId: mission.id,
      });
    }
    return { ...mission, status: nextStatus, updatedAt: this.now() };
  }

  transitionStep(
    step: MissionStep,
    nextStatus: MissionStepStatus,
    options: StepTransitionOptions = {}
  ): MissionStep {
    if (!STEP_TRANSITIONS[step.status].includes(nextStatus)) {
      throw new MissionValidationError({
        code: 'invalid_step_transition',
        message: `Invalid mission step transition from "${step.status}" to "${nextStatus}" for step "${step.id}".`,
        stepId: step.id,
      });
    }

    const transitionedAt = this.now();
    return {
      ...step,
      status: nextStatus,
      startedAt:
        nextStatus === MissionStepStatus.Active
          ? transitionedAt
          : step.startedAt,
      completedAt: this.isTerminalStepStatus(nextStatus)
        ? transitionedAt
        : null,
      failureReason:
        nextStatus === MissionStepStatus.Failed
          ? options.failureReason?.trim() || null
          : null,
    };
  }

  private isTerminalStepStatus(status: MissionStepStatus): boolean {
    return TERMINAL_STEP_STATUSES.has(status);
  }
}
