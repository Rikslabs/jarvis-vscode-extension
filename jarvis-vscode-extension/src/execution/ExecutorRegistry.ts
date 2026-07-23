import type { MissionStep } from '../planner/domain/Mission';
import type {
  MissionStepExecutionContext,
  MissionStepExecutionOutcome,
  MissionStepExecutor,
} from './MissionStepExecutor';

export type ExecutorRegistryErrorCode =
  | 'INVALID_EXECUTOR_TYPE'
  | 'EXECUTOR_ALREADY_REGISTERED'
  | 'STEP_EXECUTOR_TYPE_MISSING'
  | 'EXECUTOR_NOT_FOUND';

export class ExecutorRegistryError extends Error {
  constructor(
    readonly code: ExecutorRegistryErrorCode,
    message: string,
    readonly executorType?: string,
    readonly stepId?: string
  ) {
    super(message);
    this.name = 'ExecutorRegistryError';
  }
}

export interface ExecutorRegistration {
  readonly type: string;
  readonly executor: MissionStepExecutor;
}

/** Resolves and delegates one step without owning execution flow or policy. */
export class ExecutorRegistry implements MissionStepExecutor {
  private readonly executors = new Map<string, MissionStepExecutor>();

  constructor(registrations: readonly ExecutorRegistration[] = []) {
    registrations.forEach(({ type, executor }) => this.register(type, executor));
  }

  register(type: string, executor: MissionStepExecutor): void {
    const normalized = this.normalizeType(type);
    if (this.executors.has(normalized)) {
      throw new ExecutorRegistryError(
        'EXECUTOR_ALREADY_REGISTERED',
        `An executor is already registered for type "${normalized}".`,
        normalized
      );
    }
    this.executors.set(normalized, executor);
  }

  resolve(step: MissionStep): MissionStepExecutor {
    const declared = this.declaredType(step);
    const executor = this.executors.get(declared);
    if (!executor) {
      throw new ExecutorRegistryError(
        'EXECUTOR_NOT_FOUND',
        `No executor is registered for type "${declared}".`,
        declared,
        step.id
      );
    }
    return executor;
  }

  execute(
    step: MissionStep,
    context: MissionStepExecutionContext
  ): Promise<MissionStepExecutionOutcome> {
    return this.resolve(step).execute(step, context);
  }

  private declaredType(step: MissionStep): string {
    const value = step.metadata.capability ?? step.metadata.type;
    if (typeof value !== 'string' || !value.trim()) {
      throw new ExecutorRegistryError(
        'STEP_EXECUTOR_TYPE_MISSING',
        `Mission step "${step.id}" does not declare an executor capability or type.`,
        undefined,
        step.id
      );
    }
    return this.normalizeType(value);
  }

  private normalizeType(type: string): string {
    const normalized = type.trim().toLowerCase();
    if (!normalized) {
      throw new ExecutorRegistryError(
        'INVALID_EXECUTOR_TYPE',
        'Executor type must not be empty.'
      );
    }
    return normalized;
  }
}
