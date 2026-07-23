import type { SafeEditService } from '../services/SafeEditService';
import type { VerificationService } from '../services/VerificationService';
import {
  EngineeringExecutionRequest,
  EngineeringExecutor,
  EngineeringExecutorDependencies,
} from './EngineeringExecutor';
import { ExecutorRegistry } from './ExecutorRegistry';
import { SafeEditExecutionRequest, SafeEditExecutor } from './SafeEditExecutor';
import {
  VerificationExecutionRequest,
  VerificationExecutor,
} from './VerificationExecutor';

export const ExecutorCapability = {
  Engineering: 'engineering',
  SafeEdit: 'safe-edit',
  Verification: 'verification',
} as const;

export interface ExecutorRegistryDependencies {
  readonly safeEdit: Pick<SafeEditService, 'apply'>;
  readonly safeEditRequest: SafeEditExecutionRequest;
  readonly verification: Pick<VerificationService, 'verify'>;
  readonly verificationRequest?: VerificationExecutionRequest;
  readonly engineering: EngineeringExecutorDependencies;
  readonly engineeringRequest: EngineeringExecutionRequest;
}

export class ExecutorCompositionError extends Error {
  constructor(
    readonly code: 'MISSING_ENGINEERING_DEPENDENCIES',
    message: string
  ) {
    super(message);
    this.name = 'ExecutorCompositionError';
  }
}

/** Builds the runtime registry exclusively from injected service dependencies. */
export function createExecutorRegistry(
  dependencies: ExecutorRegistryDependencies
): ExecutorRegistry {
  assertEngineeringDependencies(dependencies);
  return new ExecutorRegistry([
    {
      type: ExecutorCapability.Engineering,
      executor: new EngineeringExecutor(
        dependencies.engineering,
        dependencies.engineeringRequest
      ),
    },
    {
      type: ExecutorCapability.SafeEdit,
      executor: new SafeEditExecutor(
        dependencies.safeEdit,
        dependencies.safeEditRequest
      ),
    },
    {
      type: ExecutorCapability.Verification,
      executor: new VerificationExecutor(
        dependencies.verification,
        dependencies.verificationRequest
      ),
    },
  ]);
}

function assertEngineeringDependencies(
  dependencies: ExecutorRegistryDependencies
): void {
  const engineering = dependencies?.engineering;
  if (
    !engineering ||
    typeof engineering.repositoryContext?.getModelContext !== 'function' ||
    typeof engineering.safeEdit?.generateProposals !== 'function' ||
    typeof engineering.safeEdit?.apply !== 'function' ||
    typeof engineering.verification?.verify !== 'function' ||
    !dependencies.engineeringRequest
  ) {
    throw new ExecutorCompositionError(
      'MISSING_ENGINEERING_DEPENDENCIES',
      'Engineering executor dependencies and request are required.'
    );
  }
}
