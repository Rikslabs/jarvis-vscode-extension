import * as vscode from 'vscode';
import { EngineeringAgent } from '../agents/EngineeringAgent';
import { EngineeringMissionState } from '../types/engineeringAgent';

/**
 * Compatibility facade for the v0.3 and v0.4 command surface.
 * EngineeringAgent owns all workflow orchestration.
 */
export class MissionController implements vscode.Disposable {
  constructor(private readonly agent: EngineeringAgent) {}

  dispose(): void {
    this.agent.dispose();
  }

  planMission(request: string): Promise<string> {
    return this.agent.planMission(request);
  }

  previewChanges(): Promise<string> {
    return this.agent.previewChanges();
  }

  applyChanges(): Promise<string> {
    return this.agent.applyChanges();
  }

  cancelMission(): Promise<string> {
    return this.agent.cancelMission();
  }

  verifyWorkspace(): Promise<string> {
    return this.agent.verifyWorkspace();
  }

  verifyCurrentMission(): Promise<string> {
    return this.agent.verifyCurrentMission();
  }

  showVerificationReport(): string {
    return this.agent.showVerificationReport();
  }

  getState(): EngineeringMissionState {
    return this.agent.getState();
  }
}
