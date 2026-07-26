import * as vscode from 'vscode';
import { JarvisChatProvider } from './JarvisChatProvider';
import { MissionController } from './services/MissionController';
import { RepositoryContextService } from './services/RepositoryContextService';
import { EngineeringAgent } from './agents/EngineeringAgent';
import { JarvisOutputService } from './services/JarvisOutputService';
import { MissionTimelinePublisher } from './ui/MissionTimelinePublisher';
import { MissionActionBridge } from './ui/MissionActionBridge';
import { MissionReviewService } from './review/MissionReviewService';
import { MissionExecutionEngine } from './execution/MissionExecutionEngine';
import { EngineeringExecutionLeaseFactory } from './ui/EngineeringExecutionLeaseFactory';
import { OllamaClient } from './ollamaClient';
import { VerificationService } from './services/VerificationService';
import { VsCodeMissionHistoryRepository } from './services/MissionHistoryRepository';
import { RepositoryIntelligenceService } from './services/RepositoryIntelligenceService';
import { RepositoryIntelligenceController } from './ui/RepositoryIntelligenceController';
import { VsCodeEngineeringMemoryRepository } from './services/EngineeringMemoryRepository';
import { MissionStateMachine } from './planner/domain/MissionStateMachine';
import { RepositorySearchService } from './services/RepositorySearchService';
import { RepositorySearchController } from './ui/RepositorySearchController';
import { VsCodeRepositoryNavigator } from './ui/VsCodeRepositoryNavigator';
import { JarvisSettingsService } from './services/JarvisSettingsService';
import { VsCodeMissionRecoveryRepository } from './services/MissionRecoveryRepository';

export function activate(context: vscode.ExtensionContext): void {
  try {
    activateJarvis(context);
  } catch {
    for (const disposable of [...context.subscriptions].reverse()) {
      try { disposable.dispose(); } catch { /* Startup containment is best-effort. */ }
    }
    context.subscriptions.length = 0;
    void vscode.window.showErrorMessage('JARVIS started in unavailable mode. Reload the extension host or clear invalid recovery state.');
  }
}

function activateJarvis(context: vscode.ExtensionContext): void {
  const output = new JarvisOutputService();
  context.subscriptions.push(output);
  const repositoryContext = new RepositoryContextService();
  const client = new OllamaClient(output);
  // Register the webview sidebar provider
  const provider = new JarvisChatProvider(context.extensionUri, client, repositoryContext, undefined, output);
  context.subscriptions.push(provider);
  const engineeringAgent = EngineeringAgent.create(
    context,
    repositoryContext,
    client
  );
  const missionController = new MissionController(engineeringAgent);
  const actionVerification = new VerificationService(repositoryContext);
  context.subscriptions.push(actionVerification);
  let actionBridge: MissionActionBridge;
  const executionLeases = new EngineeringExecutionLeaseFactory({
    missionSource: engineeringAgent,
    repositoryContext,
    client,
    verification: actionVerification,
    clock: { now: () => Date.now() },
    logger: { log: (message) => output.info(message) },
    executionEvents: { emit: (event) => actionBridge.publishExecutionEvent(event) },
  });
  actionBridge = new MissionActionBridge(
    provider,
    new MissionReviewService(),
    new MissionExecutionEngine(),
    executionLeases,
    new VsCodeMissionHistoryRepository(context.globalState),
    new MissionStateMachine(),
    new VsCodeEngineeringMemoryRepository(context.globalState),
    new VsCodeMissionRecoveryRepository(context.globalState)
  );
  context.subscriptions.push(actionBridge);
  const settingsService = new JarvisSettingsService();
  let settings = settingsService.read(vscode.workspace.getConfiguration('jarvis'));
  actionBridge.publishSettings(settings);
  provider.setMissionActionHandler((request) => actionBridge.handle(request));
  const timelinePublisher = new MissionTimelinePublisher(actionBridge, engineeringAgent);
  provider.setPlanEngineeringMissionHandler(async (objective) => {
    const result = await missionController.planMission(objective);
    timelinePublisher.publish();
    return result;
  });
  timelinePublisher.publish();
  const repositoryIntelligence = new RepositoryIntelligenceController(
    actionBridge,
    new RepositoryIntelligenceService(repositoryContext, { now: () => Date.now() }),
    { export: async (markdown) => {
      await vscode.env.clipboard.writeText(markdown);
      await vscode.window.showInformationMessage('JARVIS code review copied as Markdown.');
    } }
  );
  provider.setRepositoryRefreshHandler((revision) => repositoryIntelligence.refresh(revision));
  provider.setCodeReviewHandlers(
    (revision, selectedFiles) => repositoryIntelligence.review(revision, selectedFiles),
    (revision) => repositoryIntelligence.exportReview(revision)
  );
  provider.setImpactAnalysisHandler((revision, nodeId) => repositoryIntelligence.analyzeImpact(revision, nodeId));
  provider.setEngineeringMemoryHandler((request) => actionBridge.handleMemory(request));
  provider.setWebviewReadyHandler(() => {
    // Republish the cached model when the webview is recreated/restored.
    // The bridge retains the latest valid snapshot in its model.
    // republish() triggers publish() which calls host.showMissionTimeline()
    // with the cached model, republishing repository intelligence,
    // architecture graph, and all other retained state to the webview.
    actionBridge.republish();
  });
  const repositorySearch = new RepositorySearchController(actionBridge, new RepositorySearchService(), new VsCodeRepositoryNavigator());
  provider.setRepositorySearchHandler((request) => repositorySearch.handle(request));
  void repositoryIntelligence.refresh();
  const invalidateRepositoryIntelligence = (): void => {
    repositoryIntelligence.invalidate();
    if (settings.automaticRepositoryRefresh) void repositoryIntelligence.refresh();
  };
  const repositorySubscriptions = [
    vscode.workspace.onDidSaveTextDocument?.(invalidateRepositoryIntelligence),
    vscode.workspace.onDidCreateFiles?.(invalidateRepositoryIntelligence),
    vscode.workspace.onDidDeleteFiles?.(invalidateRepositoryIntelligence),
    vscode.workspace.onDidRenameFiles?.(invalidateRepositoryIntelligence),
    vscode.workspace.onDidChangeWorkspaceFolders?.(() => {
      actionBridge.workspaceTransition();
      void repositoryIntelligence.workspaceChanged();
    }),
  ].filter((item): item is vscode.Disposable => Boolean(item));
  context.subscriptions.push(...repositorySubscriptions);
  context.subscriptions.push(vscode.workspace.onDidChangeConfiguration((event) => {
    if (!event.affectsConfiguration('jarvis')) return;
    const previous = settings;
    settings = settingsService.read(vscode.workspace.getConfiguration('jarvis'));
    actionBridge.publishSettings(settings);
    if (!previous.automaticRepositoryRefresh && settings.automaticRepositoryRefresh) void repositoryIntelligence.refresh();
  }));
  context.subscriptions.push(missionController);
  context.subscriptions.push(
    engineeringAgent.onDidEvent((event) => {
      timelinePublisher.publish();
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

  const focusWorkspace = async (target: 'mission_workspace' | 'repository_search' | 'mission_history' | 'engineering_memory'): Promise<void> => {
    await vscode.commands.executeCommand('workbench.view.extension.jarvis-sidebar');
    actionBridge.focus(target);
  };
  context.subscriptions.push(
    vscode.commands.registerCommand('jarvis.focusMissionWorkspace', () => focusWorkspace('mission_workspace')),
    vscode.commands.registerCommand('jarvis.focusRepositorySearch', () => focusWorkspace('repository_search')),
    vscode.commands.registerCommand('jarvis.refreshRepositoryIntelligence', async () => {
      await vscode.commands.executeCommand('workbench.view.extension.jarvis-sidebar');
      await repositoryIntelligence.refresh();
    }),
    vscode.commands.registerCommand('jarvis.openMissionHistory', () => focusWorkspace('mission_history')),
    vscode.commands.registerCommand('jarvis.openEngineeringMemory', () => focusWorkspace('engineering_memory'))
  );

  const openRecovery = async (): Promise<void> => {
    await vscode.commands.executeCommand('workbench.view.extension.jarvis-sidebar');
    actionBridge.reviewRecovery();
  };
  context.subscriptions.push(
    vscode.commands.registerCommand('jarvis.reviewRecoverableWork', openRecovery),
    vscode.commands.registerCommand('jarvis.confirmSafeRecovery', async () => {
      await openRecovery();
      const choice = await vscode.window.showWarningMessage(
        'Restore validated JARVIS mission state without executing any step?',
        { modal: true },
        'Restore',
        'Cancel'
      );
      if (choice === 'Restore') await actionBridge.confirmRecovery();
    }),
    vscode.commands.registerCommand('jarvis.abandonRecovery', async () => {
      const choice = await vscode.window.showWarningMessage(
        'Abandon the stored JARVIS recovery checkpoint?',
        { modal: true },
        'Abandon',
        'Cancel'
      );
      if (choice === 'Abandon') await actionBridge.abandonRecovery();
    }),
    vscode.commands.registerCommand('jarvis.clearInvalidRecoveryState', async () => {
      const choice = await vscode.window.showWarningMessage(
        'Clear only the invalid JARVIS recovery checkpoint?',
        { modal: true },
        'Clear',
        'Cancel'
      );
      if (choice === 'Clear') await actionBridge.clearInvalidRecovery();
    })
  );

  // Register JARVIS: New Mission command
  context.subscriptions.push(
    vscode.commands.registerCommand('jarvis.newMission', async () => {
      await vscode.commands.executeCommand(
        'workbench.view.extension.jarvis-sidebar'
      );
      await provider.startNewMission();
    })
  );

  output.info('JARVIS extension activated.');
}

export function deactivate(): void {
  // Cleanup if needed
}
