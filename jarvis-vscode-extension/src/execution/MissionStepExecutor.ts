import { MissionStep } from '../planner/domain/Mission';

export interface MissionExecutionClock {
  now(): number;
}

export interface MissionExecutionLogger {
  log(message: string): void;
}

export interface MissionStepExecutionOutcome {
  readonly summary: string;
  readonly diagnostics?: readonly string[];
  readonly outputs?: Readonly<Record<string, unknown>>;
}

export interface MissionStepExecutionContext {
  readonly clock: MissionExecutionClock;
  readonly logger?: MissionExecutionLogger;
  readonly data?: Readonly<Record<string, unknown>>;
}

export interface MissionStepExecutor {
  execute(
    step: MissionStep,
    context: MissionStepExecutionContext
  ): Promise<MissionStepExecutionOutcome>;
}

export interface MissionExecutionContext extends MissionStepExecutionContext {
  readonly executor: MissionStepExecutor;
}
