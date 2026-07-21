import * as vscode from 'vscode';
import { JarvisChatProvider } from './JarvisChatProvider';
import { MissionController } from './services/MissionController';
import { RepositoryContextService } from './services/RepositoryContextService';
import { EngineeringAgent } from './agents/EngineeringAgent';

export function activate(context: vscode.ExtensionContext): void {
  // Register the webview sidebar provider
  const provider = new JarvisChatProvider(context.extensionUri);
  const engineeringAgent = EngineeringAgent.create(
    context,
    new RepositoryContextService()
  );
  const missionController = new MissionController(engineeringAgent);
  context.subscriptions.push(missionController);
  context.subscriptions.push(
    engineeringAgent.onDidEvent((event) => {
      if (
        event.type === 'progress' ||
        (event.type === 'state_changed' && [
          'collecting_context',
          'planning',
          'generating_changes',
          'awaiting_approval',
          'applying',
          'verifying',
        ].includes(event.state))
      ) {
        provider.showMissionProgress(event.message);
      }
    })
  );
  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider(
      JarvisChatProvider.viewType,
      provider
    )
  );

  const sendCommandPrompt = async (prompt: string): Promise<void> => {
    await vscode.commands.executeCommand(
      'workbench.view.extension.jarvis-sidebar'
    );
    await provider.sendPrompt(prompt);
  };

  const runMissionCommand = async (
    action: () => Promise<string> | string
  ): Promise<void> => {
    await vscode.commands.executeCommand('workbench.view.extension.jarvis-sidebar');
    try {
      provider.showMissionResult(await action());
    } catch (error) {
      provider.showMissionError(error);
    }
  };

  context.subscriptions.push(
    vscode.commands.registerCommand('jarvis.runEngineeringMission', async () => {
      const objective = await vscode.window.showInputBox({
        prompt: 'Describe the engineering mission',
        placeHolder: 'What should JARVIS plan, preview, and verify?',
        ignoreFocusOut: true,
      });
      if (objective?.trim()) {
        await runMissionCommand(() => engineeringAgent.runMission(objective));
      }
    }),
    vscode.commands.registerCommand('jarvis.showMissionHistory', () =>
      runMissionCommand(() => engineeringAgent.formatMissionHistory())
    ),
    vscode.commands.registerCommand('jarvis.clearMissionHistory', async () => {
      const choice = await vscode.window.showWarningMessage(
        'Clear all stored JARVIS mission summaries?',
        { modal: true },
        'Clear History',
        'Cancel'
      );
      if (choice === 'Clear History') {
        await runMissionCommand(async () => {
          await engineeringAgent.clearMissionHistory();
          return 'Mission history cleared.';
        });
      }
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('jarvis.verifyWorkspace', () =>
      runMissionCommand(() => missionController.verifyWorkspace())
    ),
    vscode.commands.registerCommand('jarvis.verifyCurrentMission', () =>
      runMissionCommand(() => missionController.verifyCurrentMission())
    ),
    vscode.commands.registerCommand('jarvis.showVerificationReport', () =>
      runMissionCommand(() => missionController.showVerificationReport())
    )
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('jarvis.explainCurrentFile', () =>
      sendCommandPrompt('Explain the current file, including its purpose, structure, and important implementation details.')
    ),
    vscode.commands.registerCommand('jarvis.explainSelection', () =>
      sendCommandPrompt('Explain the selected code, including what it does and any important behavior or risks.')
    ),
    vscode.commands.registerCommand('jarvis.searchRepository', async () => {
      const query = await vscode.window.showInputBox({
        prompt: 'Search the repository',
        placeHolder: 'Filename, symbol, or text',
      });
      if (query?.trim()) {
        await sendCommandPrompt(`Search the repository for: ${query.trim()}`);
      }
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('jarvis.planMission', async () => {
      const request = await vscode.window.showInputBox({
        prompt: 'Describe the mission to plan',
        placeHolder: 'What should JARVIS change?',
        ignoreFocusOut: true,
      });
      if (request?.trim()) {
        await runMissionCommand(() => missionController.planMission(request));
      }
    }),
    vscode.commands.registerCommand('jarvis.previewProposedChanges', () =>
      runMissionCommand(() => missionController.previewChanges())
    ),
    vscode.commands.registerCommand('jarvis.applyProposedChanges', () =>
      runMissionCommand(() => missionController.applyChanges())
    ),
    vscode.commands.registerCommand('jarvis.cancelMission', () =>
      runMissionCommand(() => missionController.cancelMission())
    )
  );

  // Register JARVIS: Open command
  context.subscriptions.push(
    vscode.commands.registerCommand('jarvis.open', () => {
      vscode.commands.executeCommand(
        'workbench.view.extension.jarvis-sidebar'
      );
    })
  );

  // Register JARVIS: New Mission command
  context.subscriptions.push(
    vscode.commands.registerCommand('jarvis.newMission', () => {
      vscode.commands.executeCommand(
        'workbench.view.extension.jarvis-sidebar'
      );
      // The provider handles the actual clear logic via message
      vscode.commands.executeCommand('jarvis.chat.focus').then(() => {
        // Send new mission message to the webview
        vscode.commands.executeCommand('workbench.action.webview.sendMessage', {
          type: 'newMission',
        });
      });
    })
  );

  // Log activation
  console.log('JARVIS extension activated');
}

export function deactivate(): void {
  // Cleanup if needed
}
