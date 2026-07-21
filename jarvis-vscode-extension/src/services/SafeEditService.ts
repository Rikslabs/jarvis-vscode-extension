import * as path from 'path';
import { realpath } from 'fs/promises';
import * as vscode from 'vscode';
import { OllamaClient } from '../ollamaClient';
import { EditProposal, MissionPlan } from '../types/mission';

const MAX_TEXT_FILE_BYTES = 1_000_000;
const IGNORED_SEGMENTS = new Set([
  '.git',
  'node_modules',
  'out',
  'dist',
  'build',
  'coverage',
]);
const BINARY_EXTENSIONS = new Set([
  '.7z', '.avi', '.bmp', '.class', '.dll', '.doc', '.docx', '.exe', '.gif',
  '.gz', '.ico', '.jar', '.jpeg', '.jpg', '.mov', '.mp3', '.mp4', '.pdf',
  '.png', '.ppt', '.pptx', '.so', '.tar', '.webp', '.xls', '.xlsx', '.zip',
]);

class JarvisPreviewProvider implements vscode.TextDocumentContentProvider {
  private readonly contents = new Map<string, string>();
  private readonly changed = new vscode.EventEmitter<vscode.Uri>();
  readonly onDidChange = this.changed.event;

  provideTextDocumentContent(uri: vscode.Uri): string {
    return this.contents.get(uri.toString()) ?? '';
  }

  set(uri: vscode.Uri, content: string): void {
    this.contents.set(uri.toString(), content);
    this.changed.fire(uri);
  }

  clear(): void {
    this.contents.clear();
  }

  dispose(): void {
    this.changed.dispose();
    this.contents.clear();
  }
}

export class SafeEditService implements vscode.Disposable {
  static readonly previewScheme = 'jarvis-preview';
  private readonly previewProvider = new JarvisPreviewProvider();
  private readonly previewRegistration: vscode.Disposable;

  constructor(
    private readonly client: OllamaClient,
    private readonly workspaceRoot: vscode.Uri,
    private readonly activeTargetPath: string | null
  ) {
    this.previewRegistration = vscode.workspace.registerTextDocumentContentProvider(
      SafeEditService.previewScheme,
      this.previewProvider
    );
  }

  dispose(): void {
    this.previewRegistration.dispose();
    this.previewProvider.dispose();
  }

  validateRelativePath(relativePath: string, userRequest: string): vscode.Uri {
    if (!relativePath.trim() || path.isAbsolute(relativePath) || /^[a-zA-Z]:/.test(relativePath)) {
      throw new Error(`Unsafe path rejected: "${relativePath}" must be workspace-relative.`);
    }

    const normalizedInput = relativePath.replace(/\\/g, '/');
    const normalized = path.posix.normalize(normalizedInput);
    if (normalized === '..' || normalized.startsWith('../') || normalized.startsWith('/')) {
      throw new Error(`Path traversal rejected: "${relativePath}".`);
    }

    const resolved = path.resolve(this.workspaceRoot.fsPath, ...normalized.split('/'));
    const fromRoot = path.relative(this.workspaceRoot.fsPath, resolved);
    if (!fromRoot || fromRoot === '..' || fromRoot.startsWith(`..${path.sep}`) || path.isAbsolute(fromRoot)) {
      throw new Error(`Path resolves outside the active workspace: "${relativePath}".`);
    }

    const segments = normalized.toLowerCase().split('/');
    const isVsix = normalized.toLowerCase().endsWith('.vsix');
    if (
      (segments.some((segment) => IGNORED_SEGMENTS.has(segment)) || isVsix) &&
      !this.isProtectedPathExplicitlyTargeted(normalized, userRequest)
    ) {
      throw new Error(`Protected/generated path requires an explicit mission target: "${normalized}".`);
    }

    const extensionFolder = 'jarvis-vscode-extension/';
    const activeIsJarvis = this.activeTargetPath
      ?.replace(/\\/g, '/')
      .toLowerCase()
      .includes(`/${extensionFolder}`);
    if (
      normalized.toLowerCase().startsWith(extensionFolder) &&
      !activeIsJarvis &&
      !this.isJarvisExplicitlyTargeted(normalized, userRequest)
    ) {
      throw new Error('The JARVIS extension cannot be modified unless the mission explicitly targets it.');
    }

    return vscode.Uri.file(resolved);
  }

  async generateProposals(
    plan: MissionPlan,
    repositoryContext: string,
    userRequest: string
  ): Promise<EditProposal[]> {
    const editableFiles = plan.files.map((file) => {
      if (file.action === 'delete') {
        throw new Error('Deletion is not supported by Safe Editing v0.3.');
      }
      return { ...file, action: file.action };
    });

    const snapshots = new Map<string, string>();
    for (const file of editableFiles) {
      const uri = this.validateRelativePath(file.path, userRequest);
      await this.assertCanonicalWorkspacePath(uri);
      this.assertTextPath(file.path);
      this.assertNoDirtyDocument(uri);
      const original = await this.readOriginal(uri, file.action);
      this.assertNoSensitiveContent(original, file.path);
      snapshots.set(file.path, original);
    }

    const proposals: EditProposal[] = [];
    for (const file of editableFiles) {
      const originalContent = snapshots.get(file.path) ?? '';
      const response = await this.client.chat([
        {
          role: 'system',
          content:
            'You are JARVIS Safe Editor. Return only valid JSON in the shape {"content":"complete proposed file content"}. Never use markdown fences. Preserve unrelated code and formatting.',
        },
        {
          role: 'user',
          content: this.redactSensitive(`User request:\n${userRequest}\n\nMission plan:\n${JSON.stringify(plan)}\n\nRepository context:\n${repositoryContext}\n\nTarget: ${file.path}\nAction: ${file.action}\nReason: ${file.reason}\n\nOriginal complete content:\n${originalContent}`),
        },
      ]);
      const proposedContent = this.parseProposedContent(response, file.path);
      if (Buffer.byteLength(proposedContent, 'utf8') > MAX_TEXT_FILE_BYTES) {
        throw new Error(`Proposed content for "${file.path}" exceeds the 1 MB v0.3 limit.`);
      }
      this.assertNoSensitiveContent(proposedContent, file.path);
      proposals.push({
        path: file.path.replace(/\\/g, '/'),
        action: file.action,
        originalContent,
        proposedContent,
      });
    }

    await this.revalidate(proposals, userRequest);
    return proposals;
  }

  async preview(proposals: EditProposal[], userRequest: string): Promise<void> {
    if (proposals.length === 0) {
      throw new Error('The mission has no proposed file changes to preview.');
    }
    await this.revalidate(proposals, userRequest);
    this.previewProvider.clear();

    for (let index = 0; index < proposals.length; index++) {
      const proposal = proposals[index];
      const target = this.validateRelativePath(proposal.path, userRequest);
      const original = proposal.action === 'modify'
        ? target
        : this.previewUri(index, proposal.path, 'Original (new file)');
      const proposed = this.previewUri(index, proposal.path, 'JARVIS Preview');
      if (proposal.action === 'create') this.previewProvider.set(original, '');
      this.previewProvider.set(proposed, proposal.proposedContent);
      await vscode.commands.executeCommand(
        'vscode.diff',
        original,
        proposed,
        `${proposal.path} — JARVIS Preview`
      );
    }
  }

  async apply(
    proposals: EditProposal[],
    userRequest: string,
    shouldContinue: () => boolean = () => true
  ): Promise<void> {
    if (proposals.length === 0) {
      throw new Error('There are no proposed changes to apply.');
    }
    await this.revalidate(proposals, userRequest);

    const edit = new vscode.WorkspaceEdit();
    for (const proposal of proposals) {
      const uri = this.validateRelativePath(proposal.path, userRequest);
      if (proposal.action === 'create') {
        edit.createFile(uri, { ignoreIfExists: false, overwrite: false });
        edit.insert(uri, new vscode.Position(0, 0), proposal.proposedContent);
      } else {
        const document = await vscode.workspace.openTextDocument(uri);
        const fullRange = new vscode.Range(
          document.positionAt(0),
          document.positionAt(document.getText().length)
        );
        edit.replace(uri, fullRange, proposal.proposedContent);
      }
    }

    if (!shouldContinue()) {
      throw new Error('Mission was cancelled before changes were applied.');
    }

    if (!(await vscode.workspace.applyEdit(edit))) {
      throw new Error('VS Code rejected the WorkspaceEdit; no changes were applied.');
    }
  }

  async revalidate(proposals: EditProposal[], userRequest: string): Promise<void> {
    for (const proposal of proposals) {
      const uri = this.validateRelativePath(proposal.path, userRequest);
      await this.assertCanonicalWorkspacePath(uri);
      this.assertTextPath(proposal.path);
      this.assertNoDirtyDocument(uri);
      const current = await this.readOriginal(uri, proposal.action);
      if (current !== proposal.originalContent) {
        throw new Error(`"${proposal.path}" changed since proposal generation.`);
      }
    }
  }

  private async readOriginal(
    uri: vscode.Uri,
    action: 'modify' | 'create'
  ): Promise<string> {
    const exists = await this.exists(uri);
    if (!exists) {
      if (action === 'modify') {
        throw new Error(`File to modify does not exist: "${uri.fsPath}".`);
      }
      const parent = vscode.Uri.file(path.dirname(uri.fsPath));
      const parentStat = await vscode.workspace.fs.stat(parent);
      if (parentStat.type !== vscode.FileType.Directory) {
        throw new Error(`Parent directory does not exist: "${parent.fsPath}".`);
      }
      return '';
    }
    if (action === 'create') {
      throw new Error(`Cannot create "${path.basename(uri.fsPath)}" because it already exists.`);
    }

    const stat = await vscode.workspace.fs.stat(uri);
    if (stat.type !== vscode.FileType.File) {
      throw new Error(`Target is not a regular file: "${uri.fsPath}".`);
    }
    if (stat.size > MAX_TEXT_FILE_BYTES) {
      throw new Error(`File exceeds the 1 MB v0.3 limit: "${uri.fsPath}".`);
    }
    const bytes = await vscode.workspace.fs.readFile(uri);
    if (bytes.includes(0)) {
      throw new Error(`Binary file rejected: "${uri.fsPath}".`);
    }
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  }

  private assertNoDirtyDocument(uri: vscode.Uri): void {
    const document = vscode.workspace.textDocuments.find(
      (item) =>
        item.uri.scheme === 'file' &&
        this.comparablePath(item.uri.fsPath) === this.comparablePath(uri.fsPath)
    );
    if (document?.isDirty) {
      throw new Error(`Unsaved changes conflict with mission target: "${uri.fsPath}".`);
    }
  }

  private assertTextPath(relativePath: string): void {
    if (BINARY_EXTENSIONS.has(path.extname(relativePath).toLowerCase())) {
      throw new Error(`Binary file type is not supported: "${relativePath}".`);
    }
  }

  private assertNoSensitiveContent(content: string, relativePath: string): void {
    const containsPrivateKey = /-----BEGIN [^-]+ PRIVATE KEY-----/i.test(content);
    const containsLiteralSecret = /(?:password|passwd|secret|api[_-]?key|access[_-]?token|auth[_-]?token)\s*[=:]\s*["'`][^"'`\r\n]+["'`]/i.test(content);
    if (containsPrivateKey || containsLiteralSecret || /(^|\/)\.env(?:\.|$)/i.test(relativePath)) {
      throw new Error(`Potential secret-bearing file cannot be sent to Ollama: "${relativePath}".`);
    }
  }

  private parseProposedContent(response: string, relativePath: string): string {
    const trimmed = response.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      if (
        parsed !== null &&
        typeof parsed === 'object' &&
        typeof (parsed as { content?: unknown }).content === 'string'
      ) {
        return (parsed as { content: string }).content;
      }
    } catch {
      // Use the consistent error below.
    }
    throw new Error(`Ollama returned malformed proposed-content JSON for "${relativePath}".`);
  }

  private previewUri(index: number, relativePath: string, label: string): vscode.Uri {
    return vscode.Uri.from({
      scheme: SafeEditService.previewScheme,
      path: `/${index}/${relativePath}`,
      query: `label=${encodeURIComponent(label)}`,
    });
  }

  private isProtectedPathExplicitlyTargeted(relativePath: string, userRequest: string): boolean {
    const request = userRequest.replace(/\\/g, '/').toLowerCase();
    const normalized = relativePath.toLowerCase();
    const protectedSegments = normalized
      .split('/')
      .filter((segment) => IGNORED_SEGMENTS.has(segment));
    return (
      request.includes(normalized) ||
      protectedSegments.some((segment) => request.includes(segment)) ||
      (normalized.endsWith('.vsix') && request.includes('.vsix'))
    );
  }

  private isJarvisExplicitlyTargeted(relativePath: string, userRequest: string): boolean {
    const request = userRequest.replace(/\\/g, '/').toLowerCase();
    return request.includes(relativePath.toLowerCase()) || request.includes('jarvis-vscode-extension');
  }

  private async assertCanonicalWorkspacePath(uri: vscode.Uri): Promise<void> {
    const canonicalRoot = await realpath(this.workspaceRoot.fsPath);
    let candidate = uri.fsPath;
    while (!(await this.exists(vscode.Uri.file(candidate)))) {
      const parent = path.dirname(candidate);
      if (parent === candidate) break;
      candidate = parent;
    }
    const canonicalTarget = await realpath(candidate);
    const relative = path.relative(canonicalRoot, canonicalTarget);
    if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
      throw new Error(`Symlinked path escapes the active workspace: "${uri.fsPath}".`);
    }
  }

  private async exists(uri: vscode.Uri): Promise<boolean> {
    try {
      await vscode.workspace.fs.stat(uri);
      return true;
    } catch {
      return false;
    }
  }

  private comparablePath(value: string): string {
    return process.platform === 'win32' ? value.toLowerCase() : value;
  }

  private redactSensitive(value: string): string {
    return value
      .replace(
        /-----BEGIN [^-]+ PRIVATE KEY-----[\s\S]*?-----END [^-]+ PRIVATE KEY-----/gi,
        '[REDACTED PRIVATE KEY]'
      )
      .replace(
        /((?:password|passwd|secret|api[_-]?key|access[_-]?token|auth[_-]?token)\s*[=:]\s*)["'`][^"'`\r\n]+["'`]/gi,
        '$1[REDACTED]'
      )
      .replace(/^[A-Z][A-Z0-9_]*\s*=.*$/gm, '[REDACTED ENVIRONMENT VALUE]');
  }
}
