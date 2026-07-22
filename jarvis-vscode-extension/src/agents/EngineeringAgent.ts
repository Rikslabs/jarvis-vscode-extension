import { randomUUID } from 'crypto';
import * as path from 'path';
import * as vscode from 'vscode';
import { OllamaClient } from '../ollamaClient';
import { MissionPlanner, MissionPlanningInput } from '../services/MissionPlanner';
import { MissionMemoryService } from '../services/MissionMemoryService';
import {
  RepositoryContextService,
} from '../services/RepositoryContextService';
import { SafeEditService } from '../services/SafeEditService';
import { VerificationService } from '../services/VerificationService';
import { EngineeringReasoner } from '../reasoning/EngineeringReasoner';
import {
  EngineeringAgentEvent,
  EngineeringChangeProposal,
  EngineeringMission,
  EngineeringMissionHistoryEntry,
  EngineeringMissionPlan,
  EngineeringMissionReport,
  EngineeringMissionState,
  EngineeringVerificationSummary,
} from '../types/engineeringAgent';
import { VerificationReport } from '../types/verification';
import type { EngineeringReasoningReport } from '../types/engineeringReasoning';
import { PromptSecurityService } from '../security/PromptSecurityService';

const TRANSITIONS: Record<EngineeringMissionState, readonly EngineeringMissionState[]> = {
  idle: ['collecting_context'],
  collecting_context: ['planning', 'cancelled', 'error'],
  planning: ['planned', 'cancelled', 'error'],
  planned: ['generating_changes', 'cancelled', 'error'],
  generating_changes: ['preview_ready', 'cancelled', 'error'],
  preview_ready: ['awaiting_approval', 'generating_changes', 'cancelled', 'error'],
  awaiting_approval: ['preview_ready', 'applying', 'cancelled', 'error'],
  applying: ['verifying', 'error'],
  verifying: ['verified', 'verification_failed', 'error'],
  verified: ['completed'],
  verification_failed: ['verifying'],
  completed: ['verifying'],
  cancelled: [],
  error: ['cancelled'],
};

const PROGRESS_MESSAGES: Partial<Record<EngineeringMissionState, string>> = {
  collecting_context: 'Collecting repository context',
  planning: 'Planning mission',
  planned: 'Mission planned',
  generating_changes: 'Preparing proposed changes',
  preview_ready: 'Proposed changes are ready for preview',
  awaiting_approval: 'Waiting for approval',
  applying: 'Applying approved changes',
  verifying: 'Running verification',
  verified: 'Verification passed',
  verification_failed: 'Mission failed verification',
  completed: 'Mission completed',
  cancelled: 'Mission cancelled',
  error: 'Mission failed',
};

export class EngineeringMissionStateMachine {
  constructor(private current: EngineeringMissionState = 'idle') {}

  get state(): EngineeringMissionState {
    return this.current;
  }

  canTransition(next: EngineeringMissionState): boolean {
    return TRANSITIONS[this.current].includes(next);
  }

  transition(next: EngineeringMissionState): EngineeringMissionState {
    if (!this.canTransition(next)) {
      throw new Error(`Invalid mission state transition: ${this.current} -> ${next}.`);
    }
    this.current = next;
    return this.current;
  }
}

interface RepositoryContextDelegate {
  getActiveFile: RepositoryContextService['getActiveFile'];
  getSelectedCode: RepositoryContextService['getSelectedCode'];
  getWorkspaceInfo: RepositoryContextService['getWorkspaceInfo'];
  getRelevantSearchResults: RepositoryContextService['getRelevantSearchResults'];
  buildRepositoryContext: RepositoryContextService['buildRepositoryContext'];
  getModelContext: RepositoryContextService['getModelContext'];
}

interface PlannerDelegate {
  plan(input: MissionPlanningInput): Promise<EngineeringMissionPlan>;
}

interface SafeEditDelegate extends vscode.Disposable {
  validateRelativePath(relativePath: string, userRequest: string): vscode.Uri;
  generateProposals(
    plan: EngineeringMissionPlan,
    repositoryContext: string,
    userRequest: string
  ): Promise<EngineeringChangeProposal[]>;
  preview(
    proposals: EngineeringChangeProposal[],
    userRequest: string
  ): Promise<void>;
  apply(
    proposals: EngineeringChangeProposal[],
    userRequest: string,
    shouldContinue?: () => boolean
  ): Promise<void>;
}

interface VerificationDelegate extends vscode.Disposable {
  verify(
    affectedPaths?: string[],
    capturedWorkspaceRoot?: string,
    capturedFrameworks?: string[]
  ): Promise<VerificationReport>;
  cancel(): void;
  formatReport(
    report: VerificationReport,
    missionSummary?: string,
    filesModified?: number
  ): string;
  showReport(
    report: VerificationReport,
    missionSummary?: string,
    filesModified?: number
  ): void;
}

interface MissionMemoryDelegate {
  add(entry: EngineeringMissionHistoryEntry): Promise<void>;
  list(): EngineeringMissionHistoryEntry[];
  get(missionId: string): EngineeringMissionHistoryEntry | undefined;
  clear(): Promise<void>;
}

interface EngineeringReasonerDelegate {
  analyze: EngineeringReasoner['analyze'];
}

export interface EngineeringAgentDependencies {
  repositoryContext: RepositoryContextDelegate;
  client: OllamaClient;
  verification: VerificationDelegate;
  memory: MissionMemoryDelegate;
  reasoner: EngineeringReasonerDelegate;
  createSafeEdit(
    client: OllamaClient,
    workspaceRoot: vscode.Uri,
    activeTargetPath: string | null
  ): SafeEditDelegate;
  createPlanner(
    client: OllamaClient,
    validatePath: (relativePath: string, userRequest: string) => void
  ): PlannerDelegate;
}

export class EngineeringAgent implements vscode.Disposable {
  private readonly changed = new vscode.EventEmitter<EngineeringAgentEvent>();
  readonly onDidEvent = this.changed.event;
  private mission?: EngineeringMission;
  private stateMachine = new EngineeringMissionStateMachine();
  private safeEdit?: SafeEditDelegate;
  private generation = 0;
  private lastVerification?: VerificationReport;
  private lastVerificationMission?: { summary: string; filesModified: number };
  private readonly promptSecurity = new PromptSecurityService();

  constructor(private readonly dependencies: EngineeringAgentDependencies) {}

  static create(
    extensionContext: vscode.ExtensionContext,
    repositoryContext = new RepositoryContextService(),
    client = new OllamaClient()
  ): EngineeringAgent {
    return new EngineeringAgent({
      repositoryContext,
      client,
      verification: new VerificationService(repositoryContext),
      memory: new MissionMemoryService(
        extensionContext.globalState,
        vscode.workspace
          .getConfiguration('jarvis')
          .get<number>('missionHistoryLimit', 20)
      ),
      reasoner: new EngineeringReasoner(),
      createSafeEdit: (ollama, root, activePath) =>
        new SafeEditService(ollama, root, activePath),
      createPlanner: (ollama, validatePath) =>
        new MissionPlanner(ollama, validatePath),
    });
  }

  dispose(): void {
    this.safeEdit?.dispose();
    this.dependencies.verification.cancel();
    this.dependencies.verification.dispose();
    this.changed.dispose();
  }

  getState(): EngineeringMissionState {
    return this.stateMachine.state;
  }

  getCurrentMission(): EngineeringMission | undefined {
    return this.mission;
  }

  async runMission(objective: string): Promise<string> {
    await this.planMission(objective);
    return this.previewChanges();
  }

  async planMission(objective: string): Promise<string> {
    this.assertCanStart();
    const normalizedObjective = objective.trim();
    if (!normalizedObjective) throw new Error('Mission objective must not be empty.');

    this.safeEdit?.dispose();
    this.safeEdit = undefined;
    const generation = ++this.generation;
    this.stateMachine = new EngineeringMissionStateMachine();
    this.mission = {
      id: randomUUID(),
      title: this.createTitle(normalizedObjective),
      objective: normalizedObjective,
      state: 'idle',
      startedAt: new Date().toISOString(),
      proposals: [],
      errors: [],
      warnings: [],
    };

    try {
      this.transition('collecting_context');
      const context = await this.collectContext(normalizedObjective);
      this.assertActive(generation);
      this.mission.context = context;
      this.emitProgress('Analyzing engineering impact');
      this.mission.reasoning = this.dependencies.reasoner.analyze({
        objective: normalizedObjective,
        context,
      });
      if (context.workspace.frameworks.length === 0) {
        this.mission.warnings.push(
          'No framework or language was detected for the active workspace.'
        );
      }

      const safeEdit = this.dependencies.createSafeEdit(
        this.dependencies.client,
        vscode.Uri.file(context.workspace.root!),
        context.activeFile?.absolutePath ?? null
      );
      this.safeEdit = safeEdit;
      const planner = this.dependencies.createPlanner(
        this.dependencies.client,
        (relativePath, request) => {
          safeEdit.validateRelativePath(relativePath, request);
        }
      );

      this.transition('planning');
      this.mission.plan = await planner.plan({
        userRequest: normalizedObjective,
        repositoryContext: context.repositoryContext,
        engineeringReasoning: this.mission.reasoning,
      });
      this.assertActive(generation);
      this.mission.warnings.push(...this.mission.plan.warnings);
      this.transition('planned');
      return this.formatPlan(this.mission.plan, this.mission.reasoning);
    } catch (error) {
      await this.handleFailure(error, generation);
      throw error;
    }
  }

  async previewChanges(): Promise<string> {
    this.requireState(['planned', 'preview_ready', 'awaiting_approval']);
    const mission = this.requireMission();
    const generation = this.generation;
    const safeEdit = this.requireSafeEdit();
    const plan = this.requirePlan();

    try {
      if (this.stateMachine.state === 'awaiting_approval') {
        this.transition('preview_ready');
      }
      if (this.stateMachine.state === 'planned' || mission.proposals.length === 0) {
        if (this.stateMachine.state === 'preview_ready') {
          this.transition('generating_changes');
        } else {
          this.requireState(['planned']);
          this.transition('generating_changes');
        }
        mission.proposals = await safeEdit.generateProposals(
          plan,
          mission.context!.repositoryContext,
          mission.objective
        );
        this.assertActive(generation);
        this.transition('preview_ready');
      } else {
        this.requireState(['preview_ready']);
      }

      await safeEdit.preview(mission.proposals, mission.objective);
      this.assertActive(generation);
      this.transition('awaiting_approval');
      return `JARVIS preview opened for ${mission.proposals.length} file(s). No files have been written. Run “JARVIS: Apply Proposed Changes” to approve or cancel.`;
    } catch (error) {
      await this.handleFailure(error, generation);
      throw error;
    }
  }

  async applyChanges(): Promise<string> {
    const mission = this.requireMission();
    this.requireState(['awaiting_approval', 'preview_ready']);
    if (!mission.plan || mission.proposals.length === 0) {
      throw new Error('Preview proposed changes before applying them.');
    }
    if (this.stateMachine.state === 'preview_ready') {
      this.transition('awaiting_approval');
    }

    const affectedPaths = mission.proposals
      .map((proposal) => proposal.path)
      .join('\n');
    const choice = await vscode.window.showWarningMessage(
      `${mission.plan.summary}\n\nRisk: ${mission.plan.risk.toUpperCase()}\nFiles: ${mission.proposals.length}\n\n${affectedPaths}`,
      {
        modal: true,
        detail: 'Review the diff previews before approving this WorkspaceEdit.',
      },
      'Apply Changes',
      'Cancel'
    );
    if (choice !== 'Apply Changes') {
      this.transition('preview_ready');
      return 'Mission apply cancelled. No files were changed.';
    }

    const generation = this.generation;
    let changesApplied = false;
    try {
      this.transition('applying');
      await this.requireSafeEdit().apply(
        mission.proposals,
        mission.objective,
        () => generation === this.generation
      );
      this.assertActive(generation);
      changesApplied = true;
      await this.saveAppliedDocuments(mission.proposals.map((item) => item.path));
      this.assertActive(generation);
      this.transition('verifying');
      const verification = await this.verifyMission(mission);
      this.assertActive(generation);
      mission.verification = this.verificationSummary(verification);
      this.lastVerification = verification;
      this.lastVerificationMission = {
        summary: mission.plan.summary,
        filesModified: mission.proposals.length,
      };

      if (verification.status === 'passed') {
        this.transition('verified');
        this.transition('completed');
      } else {
        this.transition('verification_failed');
      }
      const report = await this.finalize(changesApplied);
      return this.formatMissionReport(report);
    } catch (error) {
      if (generation === this.generation) {
        if (changesApplied && this.stateMachine.state === 'verifying') {
          this.transition('verification_failed');
        } else if (this.stateMachine.canTransition('error')) {
          this.transition('error');
        }
        this.recordError(error);
        await this.finalize(changesApplied);
      }
      throw error;
    }
  }

  async cancelMission(): Promise<string> {
    if (!this.mission || ['idle', 'completed', 'cancelled', 'verification_failed'].includes(this.stateMachine.state)) {
      return 'There is no pending mission to cancel.';
    }
    if (['applying', 'verifying', 'verified'].includes(this.stateMachine.state)) {
      throw new Error('Cancellation is unavailable after file application has begun.');
    }
    this.transition('cancelled');
    this.generation++;
    this.safeEdit?.dispose();
    this.safeEdit = undefined;
    await this.finalize(false);
    return 'Mission cancelled. No pending changes were applied.';
  }

  async verifyWorkspace(): Promise<string> {
    const report = await this.dependencies.verification.verify();
    this.lastVerification = report;
    this.lastVerificationMission = undefined;
    return this.dependencies.verification.formatReport(report);
  }

  async verifyCurrentMission(): Promise<string> {
    const mission = this.requireMission();
    this.requireState(['completed', 'verification_failed']);
    this.transition('verifying');
    try {
      const report = await this.verifyMission(mission);
      mission.verification = this.verificationSummary(report);
      this.lastVerification = report;
      this.lastVerificationMission = {
        summary: this.requirePlan().summary,
        filesModified: mission.proposals.length,
      };
      if (report.status === 'passed') {
        this.transition('verified');
        this.transition('completed');
      } else {
        this.transition('verification_failed');
      }
      await this.finalize(true);
      return this.dependencies.verification.formatReport(
        report,
        mission.plan?.summary,
        mission.proposals.length
      );
    } catch (error) {
      if (this.stateMachine.state === 'verifying') {
        this.transition('verification_failed');
      }
      this.recordError(error);
      await this.finalize(true);
      throw error;
    }
  }

  showVerificationReport(): string {
    if (!this.lastVerification) {
      throw new Error('No verification report is available yet.');
    }
    this.dependencies.verification.showReport(
      this.lastVerification,
      this.lastVerificationMission?.summary,
      this.lastVerificationMission?.filesModified
    );
    return this.dependencies.verification.formatReport(
      this.lastVerification,
      this.lastVerificationMission?.summary,
      this.lastVerificationMission?.filesModified
    );
  }

  listMissionHistory(): EngineeringMissionHistoryEntry[] {
    return this.dependencies.memory.list();
  }

  getMissionHistory(missionId: string): EngineeringMissionHistoryEntry | undefined {
    return this.dependencies.memory.get(missionId);
  }

  async clearMissionHistory(): Promise<void> {
    await this.dependencies.memory.clear();
  }

  formatMissionHistory(): string {
    const history = this.listMissionHistory();
    if (history.length === 0) return 'Mission history is empty.';
    return [
      'Recent Engineering Missions',
      ...history.map((entry) =>
        `- ${entry.title} [${entry.finalState}]\n  ${entry.missionId} · ${entry.completedAt} · ${entry.filesChanged.length} file(s)`
      ),
    ].join('\n');
  }

  private async collectContext(objective: string) {
    const workspace = await this.dependencies.repositoryContext.getWorkspaceInfo();
    if (!workspace.root) throw new Error('Open a workspace before running an engineering mission.');
    const relevantSearchResults =
      await this.dependencies.repositoryContext.getRelevantSearchResults(objective);
    const modelContext = await this.dependencies.repositoryContext.getModelContext(
      objective,
      relevantSearchResults,
      workspace
    );
    this.requireMission().warnings.push(...modelContext.warnings);
    return {
      repositoryContext: modelContext.repositoryContext,
      activeFile: modelContext.activeFile,
      selectedText: modelContext.selectedText,
      relevantSearchResults: modelContext.relevantSearchResults,
      workspace,
    };
  }

  private async verifyMission(mission: EngineeringMission): Promise<VerificationReport> {
    const workspace = mission.context?.workspace;
    return this.dependencies.verification.verify(
      mission.proposals.map((proposal) => proposal.path),
      workspace?.root ?? undefined,
      workspace?.frameworks
    );
  }

  private verificationSummary(report: VerificationReport): EngineeringVerificationSummary {
    return {
      status: report.status,
      duration: report.duration,
      checks: report.checks,
      warnings: report.warnings,
      errors: report.errors,
    };
  }

  private async finalize(changesApplied: boolean): Promise<EngineeringMissionReport> {
    const mission = this.requireMission();
    mission.completedAt = new Date().toISOString();
    const proposed = mission.proposals.map((proposal) => proposal.path);
    const planned = mission.plan?.files.map((file) => file.path) ?? [];
    const proposedSet = new Set(proposed);
    const report: EngineeringMissionReport = {
      missionId: mission.id,
      objective: this.promptSecurity.sanitizePersistedSummary(mission.objective).value,
      planSummary: mission.plan?.summary ?? 'No plan was produced.',
      reasoning: mission.reasoning ?? null,
      filesProposed: proposed,
      filesChanged: changesApplied ? proposed : [],
      filesSkipped: planned.filter((file) => !proposedSet.has(file)),
      verificationChecks: mission.verification?.checks ?? [],
      verificationResult: mission.verification?.status ?? 'not_run',
      errors: [...mission.errors, ...(mission.verification?.errors ?? [])],
      warnings: [...new Set([...mission.warnings, ...(mission.verification?.warnings ?? [])])],
      startedAt: mission.startedAt,
      completedAt: mission.completedAt,
      finalState: this.stateMachine.state,
    };
    mission.report = report;
    try {
      await this.dependencies.memory.add({
        missionId: mission.id,
        title: mission.title,
        objective: mission.objective,
        finalState: report.finalState,
        filesChanged: report.filesChanged,
        verificationResult: report.verificationResult,
        startedAt: report.startedAt,
        completedAt: report.completedAt,
        ...(report.errors.length > 0
          ? { failureSummary: report.errors.join('; ') }
          : {}),
      });
    } catch (error) {
      const warning = `Mission history could not be saved: ${this.errorMessage(error)}`;
      mission.warnings.push(warning);
      report.warnings.push(warning);
    }
    this.changed.fire({
      type: 'report_ready',
      missionId: mission.id,
      state: this.stateMachine.state,
      message: PROGRESS_MESSAGES[this.stateMachine.state] ?? 'Mission report ready',
      timestamp: new Date().toISOString(),
      report,
    });
    return report;
  }

  private async handleFailure(error: unknown, generation: number): Promise<void> {
    if (!this.mission || generation !== this.generation || this.stateMachine.state === 'cancelled') return;
    this.recordError(error);
    if (this.stateMachine.canTransition('error')) this.transition('error');
    await this.finalize(false);
  }

  private recordError(error: unknown): void {
    this.requireMission().errors.push(this.errorMessage(error));
  }

  private transition(next: EngineeringMissionState): void {
    const mission = this.requireMission();
    const state = this.stateMachine.transition(next);
    mission.state = state;
    this.changed.fire({
      type: 'state_changed',
      missionId: mission.id,
      state,
      message: PROGRESS_MESSAGES[state] ?? state,
      timestamp: new Date().toISOString(),
    });
  }

  private emitProgress(message: string): void {
    const mission = this.requireMission();
    this.changed.fire({
      type: 'progress',
      missionId: mission.id,
      state: this.stateMachine.state,
      message,
      timestamp: new Date().toISOString(),
    });
  }

  private async saveAppliedDocuments(relativePaths: string[]): Promise<void> {
    const root = this.requireMission().context?.workspace.root;
    if (!root) throw new Error('The mission workspace is unavailable.');
    for (const relativePath of relativePaths) {
      const uri = vscode.Uri.file(path.resolve(root, ...relativePath.split('/')));
      const document = await vscode.workspace.openTextDocument(uri);
      if (document.isDirty && !(await document.save())) {
        throw new Error(`VS Code could not save "${relativePath}".`);
      }
    }
  }

  private formatPlan(
    plan: EngineeringMissionPlan,
    reasoning = this.requireMission().reasoning
  ): string {
    const files = plan.files.length
      ? plan.files.map((file) => `- ${file.action}: ${file.path} — ${file.reason}`).join('\n')
      : '- No file changes proposed';
    const warnings = plan.warnings.length
      ? `\nWarnings:\n${plan.warnings.map((warning) => `- ${warning}`).join('\n')}`
      : '';
    const analysis = reasoning ? `${this.formatReasoningReport(reasoning)}\n\n` : '';
    return `${analysis}Mission planned: ${plan.summary}\nRisk: ${plan.risk}\nFiles:\n${files}${warnings}\n\nRun “JARVIS: Preview Proposed Changes” to generate read-only diffs.`;
  }

  private formatReasoningReport(reasoning: EngineeringReasoningReport): string {
    const files = reasoning.filesAnalyzed.length
      ? reasoning.filesAnalyzed.map((file) => `- ${file}`)
      : ['- No repository files were available in the bounded context'];
    const modules = reasoning.dependencies.likelyAffectedModules.length
      ? reasoning.dependencies.likelyAffectedModules.join(', ')
      : 'None identified';
    return [
      'Engineering Reasoning',
      `Intent: ${reasoning.intent.taskType} (${Math.round(reasoning.intent.confidence * 100)}% confidence)`,
      `Architecture: ${reasoning.architecture.style} — ${reasoning.architecture.technologies.join(', ') || 'unknown technology'}`,
      `Repository impact: ${reasoning.impact.level}; approximately ${reasoning.impact.estimatedFiles} file(s)`,
      `Complexity: ${reasoning.complexity.level} (${reasoning.complexity.score}/100)`,
      `Risk: ${reasoning.risk.level} (${reasoning.risk.score}/100, ${Math.round(reasoning.risk.confidence * 100)}% confidence)`,
      `Risk assessment: ${reasoning.risk.explanation}`,
      `Dependencies: ${reasoning.dependencies.internalCount} internal, ${reasoning.dependencies.externalCount} external`,
      `Likely affected modules: ${modules}`,
      'Files analyzed:',
      ...files,
      `Recommended strategy: ${reasoning.recommendation.strategy}`,
      ...reasoning.recommendation.steps.map((step) => `- ${step}`),
    ].join('\n');
  }

  private formatMissionReport(report: EngineeringMissionReport): string {
    const passed = report.verificationResult === 'passed';
    const heading = passed
      ? 'Mission Complete'
      : report.verificationResult === 'blocked'
        ? 'Mission Verification Blocked'
        : report.verificationResult === 'cancelled'
          ? 'Mission Verification Cancelled'
          : 'Mission Failed Verification';
    const checks = report.verificationChecks.length
      ? report.verificationChecks.map((check) =>
          `${check.status === 'passed' ? '✓' : '✗'} ${check.name}`
        )
      : ['– No verification checks executed'];
    return [
      heading,
      `Mission ID: ${report.missionId}`,
      `Objective: ${report.objective}`,
      `Plan: ${report.planSummary}`,
      `Files Modified: ${report.filesChanged.length}`,
      '',
      'Verification',
      ...checks,
      `Status: ${report.verificationResult.toUpperCase()}`,
      ...(report.errors.length ? ['', 'Errors:', ...report.errors.map((item) => `- ${item}`)] : []),
      ...(report.warnings.length ? ['', 'Warnings:', ...report.warnings.map((item) => `- ${item}`)] : []),
    ].join('\n');
  }

  private assertCanStart(): void {
    if (
      this.mission &&
      !['completed', 'cancelled', 'verification_failed'].includes(this.stateMachine.state)
    ) {
      throw new Error('Cancel or complete the current mission before starting another.');
    }
  }

  private assertActive(generation: number): void {
    if (generation !== this.generation || this.stateMachine.state === 'cancelled') {
      throw new Error('Mission was cancelled before the operation completed.');
    }
  }

  private requireMission(): EngineeringMission {
    if (!this.mission) throw new Error('No engineering mission is active.');
    return this.mission;
  }

  private requirePlan(): EngineeringMissionPlan {
    const plan = this.requireMission().plan;
    if (!plan) throw new Error('No validated mission plan is available.');
    return plan;
  }

  private requireSafeEdit(): SafeEditDelegate {
    if (!this.safeEdit) throw new Error('Safe edit service is unavailable for this mission.');
    return this.safeEdit;
  }

  private requireState(states: EngineeringMissionState[]): void {
    if (!states.includes(this.stateMachine.state)) {
      throw new Error(`Mission action is unavailable while state is "${this.stateMachine.state}".`);
    }
  }

  private createTitle(objective: string): string {
    const firstLine = objective.split(/\r?\n/)[0].trim();
    return firstLine.length > 80 ? `${firstLine.slice(0, 77)}...` : firstLine;
  }

  private errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : 'An unknown mission error occurred.';
  }
}
