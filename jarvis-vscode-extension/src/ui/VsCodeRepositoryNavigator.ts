import { createHash } from 'node:crypto';
import { realpath } from 'node:fs/promises';
import * as path from 'node:path';
import * as vscode from 'vscode';
import type { RepositoryNavigator } from './RepositorySearchController';

export class VsCodeRepositoryNavigator implements RepositoryNavigator {
  constructor(private readonly resolveRealPath: (value: string) => Promise<string> = realpath) {}

  async openConfirmedFile(repositoryId: string, relativePath: string): Promise<boolean> {
    const folder = activeWorkspaceFolder();
    if (!folder || fingerprint(folder.uri.toString()) !== repositoryId) return false;
    const normalized = relativePath.replace(/\\/g, '/');
    const segments = normalized.split('/');
    if (!normalized || path.isAbsolute(normalized) || segments.some((segment) => !segment || segment === '.' || segment === '..')) return false;
    const root = path.resolve(folder.uri.fsPath);
    const target = path.resolve(root, ...segments);
    if (target !== root && !target.startsWith(`${root}${path.sep}`)) return false;
    let resolvedRoot: string;
    let resolvedTarget: string;
    try {
      [resolvedRoot, resolvedTarget] = await Promise.all([this.resolveRealPath(root), this.resolveRealPath(target)]);
    } catch {
      return false;
    }
    const relative = path.relative(resolvedRoot, resolvedTarget);
    if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) return false;
    try {
      const document = await vscode.workspace.openTextDocument(vscode.Uri.joinPath(folder.uri, ...segments));
      await vscode.window.showTextDocument(document, { preview: true });
      return true;
    } catch {
      return false;
    }
  }
}

function activeWorkspaceFolder(): vscode.WorkspaceFolder | undefined {
  const editor = vscode.window.activeTextEditor;
  return editor ? vscode.workspace.getWorkspaceFolder(editor.document.uri) ?? vscode.workspace.workspaceFolders?.[0] : vscode.workspace.workspaceFolders?.[0];
}

function fingerprint(value: string): string {
  return createHash('sha256').update(value).digest('hex').slice(0, 24);
}
