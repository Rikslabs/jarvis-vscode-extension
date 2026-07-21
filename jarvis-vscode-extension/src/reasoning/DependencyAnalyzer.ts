import * as path from 'path';
import { EngineeringMissionContext } from '../types/engineeringAgent';
import {
  AnalyzedDependency,
  DependencySummary,
} from '../types/engineeringReasoning';

export function workspaceRelativePath(root: string | null, file: string): string | null {
  if (!root) return file.replace(/\\/g, '/');
  const relative = path.relative(root, file);
  if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    return null;
  }
  return (relative || path.basename(file)).replace(/\\/g, '/');
}

export class DependencyAnalyzer {
  analyze(context: EngineeringMissionContext): DependencySummary {
    const dependencies = this.extractDependencies(context);
    const likelyAffectedModules = this.affectedModules(context);
    return {
      dependencies,
      internalCount: dependencies.filter((item) => item.kind === 'internal').length,
      externalCount: dependencies.filter((item) => item.kind === 'external').length,
      likelyAffectedModules,
    };
  }

  private extractDependencies(
    context: EngineeringMissionContext
  ): AnalyzedDependency[] {
    const active = context.activeFile;
    if (!active) return [];
    const referencedBy = workspaceRelativePath(context.workspace.root, active.absolutePath);
    if (!referencedBy) return [];
    const matches = new Set<string>();
    const boundedContents = active.contents.split(/\r?\n/).slice(0, 500).join('\n');
    const patterns = [
      /(?:import|export)\s+(?:[^;\r\n]*?\s+from\s+)?["']([^"']+)["']/g,
      /require\(\s*["']([^"']+)["']\s*\)/g,
      /import\(\s*["']([^"']+)["']\s*\)/g,
    ];
    for (const pattern of patterns) {
      for (const match of boundedContents.matchAll(pattern)) {
        matches.add(match[1]);
      }
    }
    return [...matches]
      .sort()
      .map((name) => ({
        name,
        kind: name.startsWith('.') ? 'internal' : 'external',
        referencedBy,
      }));
  }

  private affectedModules(context: EngineeringMissionContext): string[] {
    const root = context.workspace.root;
    const paths = [
      ...(context.activeFile ? [context.activeFile.absolutePath] : []),
      ...context.relevantSearchResults.map((result) => result.path),
    ];
    const modules = paths.map((file) => {
      const relative = workspaceRelativePath(root, file);
      if (!relative) return '';
      const segments = relative.replace(/\\/g, '/').split('/');
      return segments.length > 1 ? segments[0] : path.basename(file);
    });
    return [...new Set(modules.filter(Boolean))].sort();
  }

}
