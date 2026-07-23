import { MissionStepStatus } from '../../planner/domain/Mission';

export type MissionStepResultStatus =
  | typeof MissionStepStatus.Completed
  | typeof MissionStepStatus.Failed;

export interface MissionStepResult {
  readonly status: MissionStepResultStatus;
  readonly startedAt: string;
  readonly completedAt: string;
  readonly durationMs: number;
  readonly summary: string;
  readonly diagnostics: readonly string[];
  readonly outputs: Readonly<Record<string, unknown>>;
  readonly error: string | null;
}
