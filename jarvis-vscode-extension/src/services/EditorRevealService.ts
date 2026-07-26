import * as path from 'path';
import * as vscode from 'vscode';

export interface EditorRevealAdapter {
  open(uri: vscode.Uri): PromiseLike<vscode.TextEditor>;
  reveal(editor: vscode.TextEditor, range: vscode.Range): void;
}

export class EditorRevealService {
  constructor(
    private readonly workspaceRoot: vscode.Uri,
    private readonly adapter: EditorRevealAdapter = {
      open: (uri) => vscode.window.showTextDocument(uri, { preview: true }),
      reveal: (editor, range) => {
        editor.revealRange(range, vscode.TextEditorRevealType.InCenterIfOutsideViewport);
        editor.selection = new vscode.Selection(range.start, range.end);
      },
    }
  ) {}

  async before(pathValue: string, originalContent: string): Promise<void> {
    if (originalContent) await this.reveal(pathValue, this.rangeFor(originalContent));
  }

  async after(pathValue: string, content: string): Promise<void> {
    await this.reveal(pathValue, this.rangeFor(content));
  }

  private async reveal(pathValue: string, range: vscode.Range): Promise<void> {
    try {
      const normalized = path.posix.normalize(pathValue.replace(/\\/g, '/'));
      if (path.isAbsolute(pathValue) || normalized === '..' || normalized.startsWith('../') || normalized.startsWith('/')) return;
      const filePath = path.resolve(this.workspaceRoot.fsPath, ...normalized.split('/'));
      const relative = path.relative(this.workspaceRoot.fsPath, filePath);
      if (!relative || relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) return;
      const uri = vscode.Uri.file(filePath);
      const editor = await this.adapter.open(uri);
      this.adapter.reveal(editor, range);
    } catch {
      // Visibility is non-critical; the existing edit remains authoritative.
    }
  }

  private rangeFor(content: string): vscode.Range {
    if (content.length > 2000) return new vscode.Range(new vscode.Position(0, 0), new vscode.Position(0, 0));
    const lines = content.split(/\r?\n/);
    return new vscode.Range(new vscode.Position(0, 0), new vscode.Position(lines.length - 1, lines.at(-1)?.length ?? 0));
  }
}
