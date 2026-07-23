import type { MissionStep } from '../planner/domain/Mission';
import type {
  ModelRepositoryContext,
  RepositoryContextService,
} from '../services/RepositoryContextService';
import type { SafeEditService } from '../services/SafeEditService';
import type { VerificationService } from '../services/VerificationService';
import type { MissionPlan } from '../types/mission';
import type { VerificationReport } from '../types/verification';
import type {
  MissionStepExecutionContext,
  MissionStepExecutionOutcome,
  MissionStepExecutor,
} from './MissionStepExecutor';

export type EngineeringExecutionStage =
  | 'analysis'
  | 'proposal'
  | 'safe_edit'
  | 'verification';

export type EngineeringExecutionEventPhase =
  | 'analyzing'
  | 'proposing'
  | 'applying'
  | 'verifying'
  | 'completed'
  | 'failed';

export interface EngineeringExecutionEventSignal {
  readonly stepId: string;
  readonly timestamp: string;
  readonly phase: EngineeringExecutionEventPhase;
  readonly status: 'active' | 'completed' | 'failed';
  readonly details: string;
}

export interface EngineeringExecutionEventSink {
  emit(event: EngineeringExecutionEventSignal): void;
}

export const ENGINEERING_EXECUTION_EVENT_SINK = 'engineeringExecutionEventSink';

export type EngineeringExecutionErrorCode =
  | 'ANALYSIS_FAILED'
  | 'PROPOSAL_FAILED'
  | 'SAFE_EDIT_FAILED'
  | 'VERIFICATION_FAILED'
  | 'MISSING_REPOSITORY_CONTEXT'
  | 'VERIFICATION_NOT_PASSED';

export class EngineeringExecutionError extends Error {
  constructor(
    readonly code: EngineeringExecutionErrorCode,
    readonly stage: EngineeringExecutionStage,
    message: string,
    readonly verificationReport?: VerificationReport
  ) {
    super(message);
    this.name = 'EngineeringExecutionError';
  }
}

export interface EngineeringExecutionRequest {
  readonly userRequest: string;
  readonly plan: MissionPlan;
  readonly verificationWorkspaceRoot?: string;
  readonly verificationFrameworks?: readonly string[];
}

export interface EngineeringExecutorDependencies {
  readonly repositoryContext: Pick<RepositoryContextService, 'getModelContext'>;
  readonly safeEdit: Pick<SafeEditService, 'generateProposals' | 'apply'>;
  readonly verification: Pick<VerificationService, 'verify'>;
}

/** Runs one bounded engineering pipeline for one engine-selected mission step. */
export class EngineeringExecutor implements MissionStepExecutor {
  constructor(
    private readonly dependencies: EngineeringExecutorDependencies,
    private readonly request: EngineeringExecutionRequest
  ) {}

  async execute(
    step: MissionStep,
    context: MissionStepExecutionContext
  ): Promise<MissionStepExecutionOutcome> {
    const events = this.eventSink(context);
    this.emit(events, context, step.id, 'analyzing', 'active', 'Analyzing repository context.');
    context.logger?.log(`Analyzing repository context for mission step ${step.id}.`);
    const analysis = await this.runStage(
      'analysis',
      'ANALYSIS_FAILED',
      async () => {
        const result = await this.dependencies.repositoryContext.getModelContext(this.request.userRequest);
        this.requireContext(result);
        return result;
      },
      events,
      context,
      step.id
    );

    this.emit(events, context, step.id, 'proposing', 'active', 'Generating a bounded change proposal.');
    context.logger?.log(`Generating proposals for mission step ${step.id}.`);
    const proposals = await this.runStage(
      'proposal',
      'PROPOSAL_FAILED',
      () => this.dependencies.safeEdit.generateProposals(
        this.request.plan,
        analysis.repositoryContext,
        this.request.userRequest
      ),
      events,
      context,
      step.id
    );

    this.emit(events, context, step.id, 'applying', 'active', 'Applying approved changes through SafeEdit.');
    context.logger?.log(`Applying SafeEdit proposals for mission step ${step.id}.`);
    await this.runStage(
      'safe_edit',
      'SAFE_EDIT_FAILED',
      () => this.dependencies.safeEdit.apply(
        proposals,
        this.request.userRequest,
        () => true
      ),
      events,
      context,
      step.id
    );

    this.emit(events, context, step.id, 'verifying', 'active', 'Verifying the applied changes.');
    context.logger?.log(`Verifying mission step ${step.id}.`);
    const affectedPaths = proposals.map((proposal) => proposal.path);
    const verification = await this.runStage(
      'verification',
      'VERIFICATION_FAILED',
      () => this.dependencies.verification.verify(
        affectedPaths,
        this.request.verificationWorkspaceRoot,
        this.request.verificationFrameworks
          ? [...this.request.verificationFrameworks]
          : undefined
      ),
      events,
      context,
      step.id
    );
    if (verification.status !== 'passed') {
      this.emit(events, context, step.id, 'failed', 'failed', 'Engineering execution failed during verification.');
      throw new EngineeringExecutionError(
        'VERIFICATION_NOT_PASSED',
        'verification',
        verification.errors[0] ??
          verification.warnings[0] ??
          `Verification finished with status ${verification.status}.`,
        verification
      );
    }

    this.emit(events, context, step.id, 'completed', 'completed', 'Engineering execution completed successfully.');

    return {
      summary: `Engineering step completed with ${proposals.length} applied proposal(s).`,
      diagnostics: [...analysis.warnings, ...verification.warnings],
      outputs: {
        affectedPaths,
        proposalCount: proposals.length,
        verificationStatus: verification.status,
        verificationReport: verification,
      },
    };
  }

  private requireContext(analysis: ModelRepositoryContext): void {
    if (!analysis.repositoryContext.trim()) {
      throw new EngineeringExecutionError(
        'MISSING_REPOSITORY_CONTEXT',
        'analysis',
        'Repository analysis returned no usable context.'
      );
    }
  }

  private async runStage<T>(
    stage: EngineeringExecutionStage,
    code: EngineeringExecutionErrorCode,
    operation: () => Promise<T>,
    events: EngineeringExecutionEventSink | undefined,
    context: MissionStepExecutionContext,
    stepId: string
  ): Promise<T> {
    try {
      return await operation();
    } catch (cause) {
      this.emit(events, context, stepId, 'failed', 'failed', `Engineering execution failed during ${stage}.`);
      if (cause instanceof EngineeringExecutionError) throw cause;
      throw new EngineeringExecutionError(
        code,
        stage,
        cause instanceof Error ? cause.message : String(cause)
      );
    }
  }

  private eventSink(context: MissionStepExecutionContext): EngineeringExecutionEventSink | undefined {
    const candidate = context.data?.[ENGINEERING_EXECUTION_EVENT_SINK];
    return candidate && typeof candidate === 'object' &&
      typeof (candidate as EngineeringExecutionEventSink).emit === 'function'
      ? candidate as EngineeringExecutionEventSink : undefined;
  }

  private emit(
    sink: EngineeringExecutionEventSink | undefined,
    context: MissionStepExecutionContext,
    stepId: string,
    phase: EngineeringExecutionEventPhase,
    status: EngineeringExecutionEventSignal['status'],
    details: string
  ): void {
    if (!sink) return;
    try {
      sink.emit({
        stepId,
        phase,
        status,
        details,
        timestamp: new Date(context.clock.now()).toISOString(),
      });
    } catch {
      context.logger?.log(`Execution event observer rejected phase ${phase}.`);
    }
  }
}
