import * as vscode from 'vscode';

export class JarvisOutputService implements vscode.Disposable {
  private readonly channel: vscode.OutputChannel;

  constructor() {
    this.channel = vscode.window.createOutputChannel('JARVIS');
  }

  info(message: string): void {
    this.channel.appendLine(message);
  }

  dispose(): void {
    this.channel.dispose();
  }
}
