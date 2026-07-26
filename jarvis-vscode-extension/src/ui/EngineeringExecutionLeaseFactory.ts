import * as vscode from 'vscode';
import type { EngineeringAgent } from '../agents/EngineeringAgent';
import type { OllamaClient } from '../ollamaClient';
import type { PlannedMission } from '../planner/MissionAnalysis';
import type { RepositoryContextService } from '../services/RepositoryContextService';
import { SafeEditService } from '../services/SafeEditService';
import { EditorRevealService } from '../services/EditorRevealService';
import type { VerificationService } from '../services/VerificationService';
import { createExecutorRegistry } from '../execution/ExecutorRegistryComposition';
import { ENGINEERING_EXECUTION_EVENT_SINK, type EngineeringExecutionEventSink } from '../execution/EngineeringExecutor';
import type { MissionExecutionClock, MissionExecutionLogger } from '../execution/MissionStepExecutor';
import type { MissionExecutionLease, MissionExecutionLeaseFactory } from './MissionActionBridge';

export interface EngineeringExecutionLeaseDependencies {
  readonly missionSource: Pick<EngineeringAgent, 'getCurrentMission'>;
  readonly repositoryContext: Pick<RepositoryContextService, 'getModelContext'>;
  readonly client: OllamaClient;
  readonly verification: Pick<VerificationService, 'verify'> & Partial<Pick<VerificationService, 'cancel'>>;
  readonly clock: MissionExecutionClock;
  readonly logger?: MissionExecutionLogger;
  readonly executionEvents?: EngineeringExecutionEventSink;
  readonly createSafeEdit?: (
    client: OllamaClient,
    workspaceRoot: vscode.Uri,
    activeTargetPath: string | null
  ) => SafeEditService;
}

/** Creates one disposable lease around the established production registry composition. */
export class EngineeringExecutionLeaseFactory implements MissionExecutionLeaseFactory {
  constructor(private readonly dependencies: EngineeringExecutionLeaseDependencies) {}

  canCreate(mission: PlannedMission): boolean {
    return this.dependencies.missionSource.getCurrentMission()?.id === mission.id;
  }

  create(mission: PlannedMission): MissionExecutionLease {
    const engineeringMission = this.dependencies.missionSource.getCurrentMission();
    if (!engineeringMission || engineeringMission.id !== mission.id) {
      throw new Error('The authoritative engineering mission is unavailable or does not match.');
    }
    const plan = engineeringMission.plan;
    const workspaceRoot = engineeringMission.context?.workspace.root;
    if (!plan || !workspaceRoot) {
      throw new Error('The engineering plan or workspace context is unavailable.');
    }
    const createSafeEdit = this.dependencies.createSafeEdit ??
      ((client, root, activePath) => new SafeEditService(client, root, activePath, undefined, new EditorRevealService(root)));
    const safeEdit = createSafeEdit(
      this.dependencies.client,
      vscode.Uri.file(workspaceRoot),
      engineeringMission.context?.activeFile?.absolutePath ?? null
    );
    const verificationRequest = {
      affectedPaths: engineeringMission.proposals.map((proposal) => proposal.path),
      workspaceRoot,
      frameworks: engineeringMission.context?.workspace.frameworks,
    };
    const registry = createExecutorRegistry({
      safeEdit,
      safeEditRequest: {
        proposals: engineeringMission.proposals,
        userRequest: engineeringMission.objective,
      },
      verification: this.dependencies.verification,
      verificationRequest,
      engineering: {
        repositoryContext: this.dependencies.repositoryContext,
        safeEdit,
        verification: this.dependencies.verification,
      },
      engineeringRequest: {
        userRequest: engineeringMission.objective,
        plan,
        verificationWorkspaceRoot: workspaceRoot,
        verificationFrameworks: engineeringMission.context?.workspace.frameworks,
      },
    });
    return {
      context: {
        clock: this.dependencies.clock,
        executor: registry,
        ...(this.dependencies.executionEvents ? {
          data: { [ENGINEERING_EXECUTION_EVENT_SINK]: this.dependencies.executionEvents },
        } : {}),
        ...(this.dependencies.logger ? { logger: this.dependencies.logger } : {}),
      },
      dispose: () => {
        this.dependencies.verification.cancel?.();
        safeEdit.dispose();
      },
    };
  }
}
