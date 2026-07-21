import * as vscode from 'vscode';
import * as path from 'path';
import { OllamaClient } from '../ollamaClient';
import { PendingMission } from '../types/mission';
import { MissionPlanner } from './MissionPlanner';
import { RepositoryContextService } from './RepositoryContextService';
import { SafeEditService } from './SafeEditService';
import { VerificationService } from './VerificationService';
import { VerificationReport } from '../types/verification';

export class MissionController implements vscode.Disposable {
  private mission: PendingMission = {
    state: 'idle',
    request: '',
    repositoryContext: '',
    activeFile: null,
    selectedText: null,
    searchResults: [],
  };
  private safeEdit?: SafeEditService;
  private revision = 0;
  private readonly verification: VerificationService;
  private lastVerification?: VerificationReport;
  private lastVerificationMission?: { summary: string; filesModified: number };
  private missionWorkspace?: { root: string; frameworks: string[] };

  constructor(
    private readonly repositoryContext: RepositoryContextService,
    private readonly client = new OllamaClient()
  ) {
    this.verification = new VerificationService(repositoryContext);
  }

  dispose(): void {
    this.safeEdit?.dispose();
    this.verification.cancel();
    this.verification.dispose();
  }

  async planMission(request: string): Promise<string> {
    if (!this.isTerminalState(this.mission.state)) {
      throw new Error('Cancel or complete the current mission before starting another.');
    }
    const normalizedRequest = request.trim();
    if (!normalizedRequest) {
      throw new Error('Mission request must not be empty.');
    }

    this.safeEdit?.dispose();
    this.safeEdit = undefined;
    const revision = ++this.revision;
    this.mission = {
      state: 'planning',
      request: normalizedRequest,
      repositoryContext: '',
      activeFile: this.repositoryContext.getActiveFile(),
      selectedText: this.repositoryContext.getSelectedCode(),
      searchResults: [],
    };

    try {
      const workspace = await this.repositoryContext.getWorkspaceInfo();
      if (!workspace.root) {
        throw new Error('Open a workspace before planning a mission.');
      }
      this.missionWorkspace = {
        root: workspace.root,
        frameworks: workspace.frameworks,
      };
      const searchResults =
        await this.repositoryContext.getRelevantSearchResults(normalizedRequest);
      this.assertCurrent(revision);
      const context = await this.repositoryContext.buildRepositoryContext(
        normalizedRequest,
        searchResults
      );
      this.assertCurrent(revision);
      this.mission.repositoryContext = context;
      this.mission.searchResults = searchResults;
      const safeEdit = new SafeEditService(
        this.client,
        vscode.Uri.file(workspace.root),
        this.mission.activeFile?.absolutePath ?? null
      );
      this.safeEdit = safeEdit;
      const planner = new MissionPlanner(
        this.client,
        (relativePath, userRequest) => {
          safeEdit.validateRelativePath(relativePath, userRequest);
        }
      );
      this.mission.plan = await planner.plan({
        userRequest: normalizedRequest,
        repositoryContext: context,
        activeFile: this.mission.activeFile,
        selectedText: this.mission.selectedText,
        relevantSearchResults: searchResults,
      });
      this.assertCurrent(revision);
      this.mission.state = 'planned';
      return this.formatPlan();
    } catch (error) {
      if (revision === this.revision) this.fail(error);
      throw error;
    }
  }

  async previewChanges(): Promise<string> {
    this.requireState(['planned', 'preview_ready']);
    const plan = this.requirePlan();
    const safeEdit = this.requireSafeEdit();
    const revision = this.revision;

    try {
      if (!this.mission.proposals) {
        this.mission.state = 'generating_changes';
        this.mission.proposals = await safeEdit.generateProposals(
          plan,
          this.mission.repositoryContext,
          this.mission.request
        );
        this.assertCurrent(revision);
      }
      this.mission.state = 'preview_ready';
      await safeEdit.preview(this.mission.proposals, this.mission.request);
      this.assertCurrent(revision);
      return `JARVIS preview opened for ${this.mission.proposals.length} file(s). No files have been written.`;
    } catch (error) {
      if (revision === this.revision) this.fail(error);
      throw error;
    }
  }

  async applyChanges(): Promise<string> {
    this.requireState(['preview_ready']);
    const plan = this.requirePlan();
    const proposals = this.mission.proposals;
    const revision = this.revision;
    if (!proposals) {
      throw new Error('Preview proposed changes before applying them.');
    }

    this.mission.state = 'awaiting_approval';
    const affectedPaths = proposals.map((proposal) => proposal.path).join('\n');
    const choice = await vscode.window.showWarningMessage(
      `${plan.summary}\n\nRisk: ${plan.risk.toUpperCase()}\nFiles: ${proposals.length}\n\n${affectedPaths}`,
      { modal: true, detail: 'Review the diff previews before approving this WorkspaceEdit.' },
      'Apply Changes',
      'Cancel'
    );
    if (choice !== 'Apply Changes') {
      this.assertCurrent(revision);
      this.mission.state = 'preview_ready';
      return 'Mission apply cancelled. No files were changed.';
    }

    this.assertCurrent(revision);
    this.mission.state = 'applying';
    try {
      await this.requireSafeEdit().apply(
        proposals,
        this.mission.request,
        () => revision === this.revision
      );
      this.assertCurrent(revision);
      this.mission.state = 'completed';
    } catch (error) {
      if (revision === this.revision) {
        this.mission.state = 'preview_ready';
        this.mission.error = this.errorMessage(error);
      }
      throw error;
    }

    this.mission.state = 'verifying';
    try {
      await this.saveAppliedDocuments(proposals.map((proposal) => proposal.path));
    } catch (error) {
      if (revision === this.revision) {
        this.mission.state = 'verification_failed';
        this.mission.error = this.errorMessage(error);
      }
      throw new Error(`Changes were applied, but could not be saved for verification: ${this.errorMessage(error)}`);
    }
    this.assertCurrent(revision);
    try {
      const report = await this.verification.verify(
        proposals.map((proposal) => proposal.path),
        this.missionWorkspace?.root,
        this.missionWorkspace?.frameworks
      );
      this.assertCurrent(revision);
      this.lastVerification = report;
      this.lastVerificationMission = {
        summary: plan.summary,
        filesModified: proposals.length,
      };
      this.mission.state = report.status === 'passed'
        ? 'verified'
        : 'verification_failed';
      return this.verification.formatReport(report, plan.summary, proposals.length);
    } catch (error) {
      if (revision === this.revision) {
        this.mission.state = 'verification_failed';
        this.mission.error = this.errorMessage(error);
      }
      throw new Error(`Changes were applied, but verification could not complete: ${this.errorMessage(error)}`);
    }
  }

  async verifyWorkspace(): Promise<string> {
    const report = await this.verification.verify();
    this.lastVerification = report;
    this.lastVerificationMission = undefined;
    return this.verification.formatReport(report);
  }

  async verifyCurrentMission(): Promise<string> {
    this.requireState(['completed', 'verified', 'verification_failed']);
    const plan = this.requirePlan();
    const proposals = this.mission.proposals ?? [];
    const revision = this.revision;
    this.mission.state = 'verifying';
    try {
      const report = await this.verification.verify(
        proposals.map((proposal) => proposal.path),
        this.missionWorkspace?.root,
        this.missionWorkspace?.frameworks
      );
      this.assertCurrent(revision);
      this.lastVerification = report;
      this.lastVerificationMission = {
        summary: plan.summary,
        filesModified: proposals.length,
      };
      this.mission.state = report.status === 'passed' ? 'verified' : 'verification_failed';
      return this.verification.formatReport(report, plan.summary, proposals.length);
    } catch (error) {
      if (revision === this.revision) {
        this.mission.state = 'verification_failed';
        this.mission.error = this.errorMessage(error);
      }
      throw error;
    }
  }

  showVerificationReport(): string {
    if (!this.lastVerification) {
      throw new Error('No verification report is available yet.');
    }
    this.verification.showReport(
      this.lastVerification,
      this.lastVerificationMission?.summary,
      this.lastVerificationMission?.filesModified
    );
    return this.verification.formatReport(
      this.lastVerification,
      this.lastVerificationMission?.summary,
      this.lastVerificationMission?.filesModified
    );
  }

  cancelMission(): string {
    if (this.isTerminalState(this.mission.state)) {
      return 'There is no pending mission to cancel.';
    }
    const editsAlreadyApplied = ['completed', 'verifying'].includes(this.mission.state);
    this.revision++;
    this.verification.cancel();
    this.mission.state = 'cancelled';
    this.mission.proposals = undefined;
    this.safeEdit?.dispose();
    this.safeEdit = undefined;
    return editsAlreadyApplied
      ? 'Verification cancelled. Previously approved edits remain applied.'
      : 'Mission cancelled. No pending changes were applied.';
  }

  getState(): PendingMission['state'] {
    return this.mission.state;
  }

  private formatPlan(): string {
    const plan = this.requirePlan();
    const files = plan.files.length
      ? plan.files.map((file) => `- ${file.action}: ${file.path} — ${file.reason}`).join('\n')
      : '- No file changes proposed';
    const warnings = plan.warnings.length
      ? `\nWarnings:\n${plan.warnings.map((warning) => `- ${warning}`).join('\n')}`
      : '';
    return `Mission planned: ${plan.summary}\nRisk: ${plan.risk}\nFiles:\n${files}${warnings}\n\nRun “JARVIS: Preview Proposed Changes” to generate read-only diffs.`;
  }

  private requireState(allowed: PendingMission['state'][]): void {
    if (!allowed.includes(this.mission.state)) {
      throw new Error(
        `Mission action is unavailable while state is "${this.mission.state}".`
      );
    }
  }

  private requirePlan() {
    if (!this.mission.plan) throw new Error('No validated mission plan is available.');
    return this.mission.plan;
  }

  private requireSafeEdit(): SafeEditService {
    if (!this.safeEdit) throw new Error('Safe edit service is unavailable for this mission.');
    return this.safeEdit;
  }

  private fail(error: unknown): void {
    this.mission.state = 'error';
    this.mission.error = this.errorMessage(error);
  }

  private errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : 'An unknown mission error occurred.';
  }

  private assertCurrent(revision: number): void {
    if (revision !== this.revision) {
      throw new Error('Mission was cancelled before the operation completed.');
    }
  }

  private async saveAppliedDocuments(relativePaths: string[]): Promise<void> {
    if (!this.missionWorkspace) {
      throw new Error('The mission workspace is unavailable.');
    }
    for (const relativePath of relativePaths) {
      const uri = vscode.Uri.file(
        path.resolve(this.missionWorkspace.root, ...relativePath.split('/'))
      );
      const document = await vscode.workspace.openTextDocument(uri);
      if (document.isDirty && !(await document.save())) {
        throw new Error(`VS Code could not save "${relativePath}".`);
      }
    }
  }

  private isTerminalState(state: PendingMission['state']): boolean {
    return ['idle', 'completed', 'verified', 'verification_failed', 'cancelled'].includes(state);
  }
}
