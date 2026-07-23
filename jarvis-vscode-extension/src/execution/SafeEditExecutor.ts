import type { SafeEditService } from '../services/SafeEditService';
import type { EditProposal } from '../types/mission';
import type {
  MissionStepExecutionContext,
  MissionStepExecutionOutcome,
  MissionStepExecutor,
} from './MissionStepExecutor';
import type { MissionStep } from '../planner/domain/Mission';

export interface SafeEditExecutionRequest {
  readonly proposals: readonly EditProposal[];
  readonly userRequest: string;
}

/** Adapts one SafeEdit apply operation to one mission-step execution. */
export class SafeEditExecutor implements MissionStepExecutor {
  constructor(
    private readonly safeEdit: Pick<SafeEditService, 'apply'>,
    private readonly request: SafeEditExecutionRequest
  ) {}

  async execute(
    step: MissionStep,
    context: MissionStepExecutionContext
  ): Promise<MissionStepExecutionOutcome> {
    context.logger?.log(`Applying SafeEdit proposals for mission step ${step.id}.`);
    const proposals = this.request.proposals.map((proposal) => ({ ...proposal }));
    await this.safeEdit.apply(proposals, this.request.userRequest, () => true);
    return {
      summary: `Applied ${proposals.length} SafeEdit proposal(s).`,
      diagnostics: [],
      outputs: { affectedFileCount: proposals.length },
    };
  }
}
