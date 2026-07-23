import type { MissionStep } from '../planner/domain/Mission';
import type { VerificationService } from '../services/VerificationService';
import type { VerificationReport } from '../types/verification';
import type {
  MissionStepExecutionContext,
  MissionStepExecutionOutcome,
  MissionStepExecutor,
} from './MissionStepExecutor';

export interface VerificationExecutionRequest {
  readonly affectedPaths?: readonly string[];
  readonly workspaceRoot?: string;
  readonly frameworks?: readonly string[];
}

export class VerificationExecutionError extends Error {
  constructor(readonly report: VerificationReport) {
    super(
      report.errors[0] ??
      report.warnings[0] ??
      `Verification finished with status ${report.status}.`
    );
    this.name = 'VerificationExecutionError';
  }
}

/** Adapts one VerificationService run to one mission-step execution. */
export class VerificationExecutor implements MissionStepExecutor {
  constructor(
    private readonly verification: Pick<VerificationService, 'verify'>,
    private readonly request: VerificationExecutionRequest = {}
  ) {}

  async execute(
    step: MissionStep,
    context: MissionStepExecutionContext
  ): Promise<MissionStepExecutionOutcome> {
    context.logger?.log(`Verifying mission step ${step.id}.`);
    const report = await this.verification.verify(
      [...(this.request.affectedPaths ?? [])],
      this.request.workspaceRoot,
      this.request.frameworks ? [...this.request.frameworks] : undefined
    );
    if (report.status !== 'passed') {
      throw new VerificationExecutionError(report);
    }
    return {
      summary: `Verification passed with ${report.checks.length} check(s).`,
      diagnostics: [...report.warnings],
      outputs: {
        verificationStatus: report.status,
        checkCount: report.checks.length,
        report,
      },
    };
  }
}
