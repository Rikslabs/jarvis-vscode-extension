import * as path from 'path';
import { createHash } from 'node:crypto';
import type { SanitizedRepositoryPlanningContext } from '../planner/repository/RepositoryPlanningContext';
import { PromptSecurityService } from '../security/PromptSecurityService';

export type RepositoryIntelligenceState = 'loading' | 'ready' | 'partial' | 'empty' | 'stale' | 'failed';

export interface RepositoryInsight {
  readonly path: string;
  readonly kind: 'file' | 'module' | 'entry' | 'test';
  readonly explanation: string;
}

export interface RepositoryIntelligenceSnapshot {
  readonly workspaceId: string;
  readonly state: RepositoryIntelligenceState;
  readonly generatedAt: string;
  readonly languages: readonly string[];
  readonly frameworks: readonly string[];
  readonly projectLayers: readonly string[];
  readonly confirmedFiles: readonly string[];
  readonly likelyModules: readonly string[];
  readonly entryPoints: readonly string[];
  readonly tests: readonly string[];
  readonly contextQuality: 'complete' | 'partial' | 'empty' | 'failed';
  readonly diagnostics: readonly string[];
  readonly insights: readonly RepositoryInsight[];
}

export type CodeReviewSeverity = 'high' | 'medium' | 'low' | 'info';
export type CodeReviewCategory = 'duplication' | 'large_module' | 'dead_code' | 'dependency_hotspot' | 'security' | 'maintainability';

export interface CodeReviewFinding {
  readonly id: string;
  readonly severity: CodeReviewSeverity;
  readonly category: CodeReviewCategory;
  readonly location: string;
  readonly explanation: string;
  readonly recommendedAction: string;
}

export interface CodeReviewResult {
  readonly snapshotKey: string;
  readonly scope: 'repository' | 'selected_files';
  readonly selectedFiles: readonly string[];
  readonly findings: readonly CodeReviewFinding[];
}

export type ArchitectureNodeKind = 'module' | 'layer' | 'entry' | 'test' | 'file';
export type ArchitectureRelationshipKind = 'contains' | 'tests' | 'depends_on' | 'organizes';

export interface ArchitectureNode {
  readonly id: string;
  readonly kind: ArchitectureNodeKind;
  readonly label: string;
  readonly location?: string;
  readonly confirmed: boolean;
}

export interface ArchitectureRelationship {
  readonly id: string;
  readonly source: string;
  readonly target: string;
  readonly kind: ArchitectureRelationshipKind;
  readonly evidence: 'confirmed' | 'inferred';
  readonly explanation: string;
}

export interface RepositoryArchitectureGraph {
  readonly snapshotKey: string;
  readonly state: 'ready' | 'partial' | 'empty';
  readonly nodes: readonly ArchitectureNode[];
  readonly relationships: readonly ArchitectureRelationship[];
  readonly cycles: readonly (readonly string[])[];
  readonly disconnectedNodeIds: readonly string[];
  readonly truncated: boolean;
}

export const ARCHITECTURE_NODE_LIMIT = 120;
export const ARCHITECTURE_RELATIONSHIP_LIMIT = 200;

export interface ImpactEvidence {
  readonly sourceId: string;
  readonly sourceType: 'relationship' | 'node';
  readonly evidence: 'confirmed' | 'inferred';
  readonly explanation: string;
}

export interface ArchitectureImpact {
  readonly nodeId: string;
  readonly label: string;
  readonly kind: ArchitectureNodeKind;
  readonly depth: number;
  readonly confidence: 'high' | 'medium' | 'low';
  readonly evidenceType: 'confirmed' | 'inferred';
  readonly explanation: string;
  readonly evidence: readonly ImpactEvidence[];
}

export interface RepositoryImpactAnalysis {
  readonly snapshotKey: string;
  readonly selectedNodeId: string;
  readonly impacts: readonly ArchitectureImpact[];
  readonly affectedModuleIds: readonly string[];
  readonly affectedEntryPointIds: readonly string[];
  readonly affectedTestIds: readonly string[];
  readonly dependencyDepth: number;
  readonly truncated: boolean;
}

export const IMPACT_NODE_LIMIT = 100;
export const IMPACT_DEPTH_LIMIT = 8;
export const CODE_REVIEW_FINDING_LIMIT = 100;

export interface RepositoryPlanningContextSource {
  getPlanningContext(): Promise<SanitizedRepositoryPlanningContext>;
}

export interface RepositoryIntelligenceClock { now(): number; }

export class RepositoryIntelligenceService {
  constructor(
    private readonly source: RepositoryPlanningContextSource,
    private readonly clock: RepositoryIntelligenceClock,
    private readonly security = new PromptSecurityService()
  ) {}

  async analyze(): Promise<RepositoryIntelligenceSnapshot> {
    try {
      const context = await this.source.getPlanningContext();
      const snapshot = this.build(context);
      return snapshot;
    } catch {
      const snapshot = this.base('workspace-unavailable', 'failed', 'failed', ['Repository intelligence could not be refreshed.']);
      return snapshot;
    }
  }

  loading(workspaceId: string): RepositoryIntelligenceSnapshot {
    return this.base(workspaceId, 'loading', 'empty');
  }

  stale(snapshot: RepositoryIntelligenceSnapshot): RepositoryIntelligenceSnapshot {
    return { ...snapshot, state: 'stale' };
  }

  review(snapshot: RepositoryIntelligenceSnapshot, requestedFiles: readonly string[] = []): CodeReviewResult {
    const allowed = new Set(snapshot.confirmedFiles);
    const selectedFiles = unique(requestedFiles.filter((file) => allowed.has(file))).sort();
    const files = selectedFiles.length ? selectedFiles : [...snapshot.confirmedFiles];
    const scope = selectedFiles.length ? 'selected_files' : 'repository';
    const snapshotKey = snapshotFingerprint(snapshot);
    const findings: CodeReviewFinding[] = [];
    const add = (severity: CodeReviewSeverity, category: CodeReviewCategory, location: string, explanation: string, recommendedAction: string): void => {
      const id = createHash('sha256').update(`${category}\0${location}\0${explanation}`).digest('hex').slice(0, 16);
      findings.push({ id, severity, category, location: location.slice(0, 700), explanation, recommendedAction });
    };
    const basenames = groupBy(files, (file) => path.basename(file).toLocaleLowerCase());
    for (const duplicates of [...basenames.values()].filter((group) => group.length > 1)) {
      add('medium', 'duplication', duplicates.join(', '), 'Multiple reviewed files share the same filename, which can indicate duplicated responsibilities.', 'Compare these modules and consolidate shared behavior where appropriate.');
    }
    const modules = groupBy(files, (file) => file.split('/')[0] || '.');
    for (const [module, moduleFiles] of modules) {
      if (moduleFiles.length >= 10) add('medium', 'large_module', module, `This module contains ${moduleFiles.length} confirmed files in the bounded snapshot.`, 'Review module boundaries and split unrelated responsibilities.');
      if (moduleFiles.length >= 6) add('low', 'dependency_hotspot', module, 'This module concentrates a substantial share of the reviewed repository surface.', 'Keep dependencies directional and isolate shared contracts.');
    }
    for (const file of files) {
      if (/(^|\/)(legacy|deprecated|unused)(\/|\.)/i.test(file)) add('low', 'dead_code', file, 'The path name is a dead-code indicator; usage is not proven by metadata-only review.', 'Confirm references before removing or retaining this code.');
      if (/(^|\/)(auth|crypto|security|permissions?|tokens?)(\/|\.)/i.test(file)) add('high', 'security', file, 'This file appears to be security-sensitive and deserves focused manual review.', 'Verify input validation, authorization boundaries, and secret handling.');
    }
    if (snapshot.contextQuality !== 'complete') add('info', 'maintainability', 'repository', 'The repository snapshot is incomplete, so findings may not cover every module.', 'Refresh repository intelligence and review omitted areas manually.');
    if (snapshot.tests.length === 0 && files.length > 0) add('medium', 'maintainability', 'repository', 'No test files were confirmed in the reviewed snapshot.', 'Confirm test coverage for critical behavior and failure paths.');
    return { snapshotKey, scope, selectedFiles, findings: findings.sort(compareFindings).slice(0, CODE_REVIEW_FINDING_LIMIT) };
  }

  toMarkdown(review: CodeReviewResult): string {
    const lines = ['# JARVIS Smart Code Review', '', `Snapshot: \`${review.snapshotKey}\``, `Scope: ${review.scope === 'repository' ? 'Repository snapshot' : review.selectedFiles.map(markdownText).join(', ')}`, ''];
    if (review.findings.length === 0) lines.push('No metadata-based review findings were detected.');
    for (const finding of review.findings) lines.push(`## ${finding.severity.toUpperCase()} · ${finding.category.replace(/_/g, ' ')}`, '', `- Location: ${markdownText(finding.location)}`, `- Observation: ${markdownText(finding.explanation)}`, `- Recommended action: ${markdownText(finding.recommendedAction)}`, '');
    return lines.join('\n').trimEnd() + '\n';
  }

  architecture(snapshot: RepositoryIntelligenceSnapshot): RepositoryArchitectureGraph {
    const snapshotKey = snapshotFingerprint(snapshot);
    const nodes: ArchitectureNode[] = [];
    const nodeIds = new Set<string>();
    const addNode = (kind: ArchitectureNodeKind, label: string, confirmed: boolean, location?: string): ArchitectureNode | undefined => {
      const id = stableId('node', kind, label, location ?? '');
      if (nodeIds.has(id) || nodes.length >= ARCHITECTURE_NODE_LIMIT) return nodes.find((node) => node.id === id);
      const node = { id, kind, label, ...(location ? { location } : {}), confirmed };
      nodes.push(node);
      nodeIds.add(id);
      return node;
    };
    const moduleNodes = new Map<string, ArchitectureNode>();
    for (const module of [...snapshot.likelyModules].sort()) {
      const node = addNode('module', module, false);
      if (node) moduleNodes.set(module, node);
    }
    const layerNodes = new Map<string, ArchitectureNode>();
    for (const layer of [...snapshot.projectLayers].sort()) {
      const node = addNode('layer', layer, false);
      if (node) layerNodes.set(layer, node);
    }
    const fileNodes = new Map<string, ArchitectureNode>();
    for (const file of [...snapshot.confirmedFiles].sort()) {
      const kind: ArchitectureNodeKind = snapshot.entryPoints.includes(file) ? 'entry' : snapshot.tests.includes(file) ? 'test' : 'file';
      const node = addNode(kind, path.basename(file), true, file);
      if (node) fileNodes.set(file, node);
    }

    const relationships: ArchitectureRelationship[] = [];
    const relationshipIds = new Set<string>();
    const addRelationship = (source: ArchitectureNode | undefined, target: ArchitectureNode | undefined, kind: ArchitectureRelationshipKind, evidence: ArchitectureRelationship['evidence'], explanation: string): void => {
      if (!source || !target || source.id === target.id || relationships.length >= ARCHITECTURE_RELATIONSHIP_LIMIT) return;
      const id = stableId('edge', source.id, target.id, kind);
      if (relationshipIds.has(id)) return;
      relationships.push({ id, source: source.id, target: target.id, kind, evidence, explanation });
      relationshipIds.add(id);
    };
    for (const [file, fileNode] of fileNodes) {
      const owner = file.split('/')[0];
      addRelationship(moduleNodes.get(owner), fileNode, 'contains', 'confirmed', 'The confirmed file path is structurally contained by this module.');
      const mentioned = [...moduleNodes.keys()].filter((module) => module !== owner && file.split('/').slice(1).includes(module));
      for (const dependency of mentioned) addRelationship(moduleNodes.get(owner), moduleNodes.get(dependency), 'depends_on', 'inferred', 'The file path names another known module; source-level dependency is not confirmed.');
      if (fileNode.kind === 'test') {
        const base = path.basename(file).replace(/\.(test|spec)(?=\.)/i, '');
        const target = [...fileNodes.entries()].find(([candidate, node]) => node.kind !== 'test' && path.basename(candidate) === base)?.[1];
        addRelationship(fileNode, target, 'tests', 'inferred', 'The test and source filenames correspond; execution coverage is not confirmed.');
      }
    }
    for (const [layer, layerNode] of layerNodes) {
      const matchingModule = [...moduleNodes.entries()].find(([module]) => module.toLocaleLowerCase() === layer.toLocaleLowerCase())?.[1];
      addRelationship(layerNode, matchingModule, 'organizes', 'inferred', 'The layer and module names match; architectural ownership is not confirmed.');
    }
    relationships.sort((left, right) => left.id.localeCompare(right.id));
    const connected = new Set(relationships.flatMap((relationship) => [relationship.source, relationship.target]));
    const disconnectedNodeIds = nodes.filter((node) => !connected.has(node.id)).map((node) => node.id).sort();
    const truncated = nodes.length >= ARCHITECTURE_NODE_LIMIT || relationships.length >= ARCHITECTURE_RELATIONSHIP_LIMIT || snapshot.confirmedFiles.length > fileNodes.size;
    return {
      snapshotKey,
      state: nodes.length === 0 ? 'empty' : snapshot.contextQuality === 'complete' && !truncated ? 'ready' : 'partial',
      nodes: nodes.sort(compareArchitectureNodes), relationships,
      cycles: findArchitectureCycles(nodes, relationships), disconnectedNodeIds, truncated,
    };
  }

  impact(graph: RepositoryArchitectureGraph, selectedNodeId: string): RepositoryImpactAnalysis | undefined {
    if (!graph.nodes.some((node) => node.id === selectedNodeId)) return undefined;
    const nodes = new Map(graph.nodes.map((node) => [node.id, node]));
    const traversal = buildImpactTraversal(graph, nodes);
    const queue: Array<{ nodeId: string; edges: ArchitectureRelationship[] }> = [{ nodeId: selectedNodeId, edges: [] }];
    const visited = new Set([selectedNodeId]);
    const impacts: ArchitectureImpact[] = [];
    let truncated = false;
    while (queue.length) {
      const current = queue.shift()!;
      if (current.edges.length >= IMPACT_DEPTH_LIMIT) {
        if ((traversal.get(current.nodeId) ?? []).some((step) => !visited.has(step.nodeId))) truncated = true;
        continue;
      }
      for (const step of traversal.get(current.nodeId) ?? []) {
        if (visited.has(step.nodeId)) continue;
        if (visited.size >= IMPACT_NODE_LIMIT) { truncated = true; break; }
        visited.add(step.nodeId);
        const pathEdges = [...current.edges, step.relationship];
        queue.push({ nodeId: step.nodeId, edges: pathEdges });
        const node = nodes.get(step.nodeId)!;
        if (!['module', 'entry', 'test'].includes(node.kind)) continue;
        const inferredCount = pathEdges.filter((edge) => edge.evidence === 'inferred').length + (node.confirmed ? 0 : 1);
        const evidence: ImpactEvidence[] = pathEdges.map((edge) => ({ sourceId: edge.id, sourceType: 'relationship', evidence: edge.evidence, explanation: edge.explanation }));
        if (!node.confirmed) evidence.push({ sourceId: node.id, sourceType: 'node', evidence: 'inferred', explanation: 'This architecture node is inferred from repository organization.' });
        impacts.push({
          nodeId: node.id, label: node.label, kind: node.kind, depth: pathEdges.length,
          confidence: inferredCount === 0 ? 'high' : inferredCount === 1 ? 'medium' : 'low',
          evidenceType: inferredCount === 0 ? 'confirmed' : 'inferred',
          explanation: `Included through ${pathEdges.map((edge) => edge.kind.replace(/_/g, ' ')).join(' → ')} relationship${pathEdges.length === 1 ? '' : 's'}.`,
          evidence,
        });
      }
    }
    impacts.sort((left, right) => left.depth - right.depth || left.kind.localeCompare(right.kind) || left.label.localeCompare(right.label) || left.nodeId.localeCompare(right.nodeId));
    return {
      snapshotKey: graph.snapshotKey, selectedNodeId, impacts,
      affectedModuleIds: impacts.filter((impact) => impact.kind === 'module').map((impact) => impact.nodeId),
      affectedEntryPointIds: impacts.filter((impact) => impact.kind === 'entry').map((impact) => impact.nodeId),
      affectedTestIds: impacts.filter((impact) => impact.kind === 'test').map((impact) => impact.nodeId),
      dependencyDepth: impacts.reduce((maximum, impact) => Math.max(maximum, impact.depth), 0), truncated,
    };
  }

  private build(context: SanitizedRepositoryPlanningContext): RepositoryIntelligenceSnapshot {
    const clean = (value: string, max = 300): string => this.security.sanitizePersistedSummary(value).value.replace(/\\/g, '/').slice(0, max);
    const identity = context.workspaceIdentity?.id || context.workspaceIdentity?.name || 'workspace-unavailable';
    const workspaceId = createHash('sha256').update(identity).digest('hex').slice(0, 24);
    const candidates = (context.relevantFiles ?? []).map((file) => ({
      path: clean(file.path), module: file.module ? clean(file.module, 160) : undefined,
      layer: file.layer ? clean(file.layer, 160) : undefined,
      summary: file.summary ? clean(file.summary, 300) : undefined,
    })).filter((file) => isSafeRelativePath(file.path));
    const safePaths = this.security.sanitizeSearchResults(candidates.map((file) => ({
      filename: path.basename(file.path), path: file.path, matchingLine: null, preview: file.summary ?? 'Repository file.',
    })));
    const permittedPaths = new Set(safePaths.value.map((file) => file.path.replace(/\\/g, '/')));
    const files = candidates.filter((file) => permittedPaths.has(file.path)).slice(0, 40);
    const confirmedFiles = unique(files.map((file) => file.path));
    const entryPoints = confirmedFiles.filter((file) => /(^|\/)(index|main|app|server|extension)\.[^.\/]+$/i.test(file));
    const tests = confirmedFiles.filter((file) => /(^|\/)(__tests__|tests?|spec)(\/|\.)|\.(test|spec)\.[^.\/]+$/i.test(file));
    const likelyModules = unique(files.flatMap((file) => file.module ? [file.module] : moduleFromPath(file.path)));
    const projectLayers = unique([
      ...files.flatMap((file) => file.layer ? [file.layer] : []),
      ...(context.architectureHints ?? []).map((item) => clean(item, 160)),
    ]).slice(0, 20);
    const diagnostics = unique([...(context.sanitizationWarnings ?? []), ...safePaths.warnings].map((item) => clean(item, 300))).slice(0, 20);
    const truncated = Boolean(context.contextTruncated || context.criticallyTruncated);
    const quality = confirmedFiles.length === 0 ? 'empty' : truncated || diagnostics.length > 0 ? 'partial' : 'complete';
    const insights: RepositoryInsight[] = files.map((file) => ({
      path: file.path,
      kind: tests.includes(file.path) ? 'test' : entryPoints.includes(file.path) ? 'entry' : 'file',
      explanation: file.summary || file.layer && `${file.layer} project layer.` || file.module && `${file.module} module.` || 'Confirmed by repository planning context.',
    }));
    for (const module of likelyModules) insights.push({ path: module, kind: 'module', explanation: `Likely module inferred from confirmed repository paths.` });
    return {
      ...this.base(workspaceId, quality === 'complete' ? 'ready' : quality, quality, diagnostics),
      languages: unique((context.languages ?? []).map((item) => clean(item, 80))).slice(0, 20),
      frameworks: unique((context.frameworks ?? []).map((item) => clean(item, 80))).slice(0, 20),
      projectLayers, confirmedFiles, likelyModules, entryPoints, tests, insights: insights.slice(0, 80),
    };
  }

  private base(workspaceId: string, state: RepositoryIntelligenceState, contextQuality: RepositoryIntelligenceSnapshot['contextQuality'], diagnostics: readonly string[] = []): RepositoryIntelligenceSnapshot {
    return { workspaceId, state, generatedAt: new Date(this.clock.now()).toISOString(), languages: [], frameworks: [], projectLayers: [], confirmedFiles: [], likelyModules: [], entryPoints: [], tests: [], contextQuality, diagnostics, insights: [] };
  }
}

function unique(values: readonly string[]): string[] { return [...new Set(values.filter(Boolean))]; }
function moduleFromPath(value: string): string[] { const part = value.split('/')[0]; return part && !value.startsWith('.') ? [part] : []; }
function isSafeRelativePath(value: string): boolean { return Boolean(value) && !path.isAbsolute(value) && !value.split('/').includes('..') && !/[\r\n]/.test(value); }
function snapshotFingerprint(snapshot: RepositoryIntelligenceSnapshot): string { return createHash('sha256').update(JSON.stringify([snapshot.workspaceId, snapshot.languages, snapshot.frameworks, snapshot.projectLayers, snapshot.confirmedFiles, snapshot.likelyModules, snapshot.entryPoints, snapshot.tests, snapshot.contextQuality, snapshot.insights])).digest('hex').slice(0, 24); }
function groupBy(values: readonly string[], keyOf: (value: string) => string): Map<string, string[]> { const groups = new Map<string, string[]>(); for (const value of values) { const key = keyOf(value); groups.set(key, [...(groups.get(key) ?? []), value]); } return groups; }
function compareFindings(left: CodeReviewFinding, right: CodeReviewFinding): number { const order = { high: 0, medium: 1, low: 2, info: 3 }; return order[left.severity] - order[right.severity] || left.category.localeCompare(right.category) || left.location.localeCompare(right.location); }
function markdownText(value: string): string { return value.replace(/[\\`*_{}[\]()#+.!|>~-]/g, '\\$&'); }
function stableId(...values: readonly string[]): string { return createHash('sha256').update(values.join('\0')).digest('hex').slice(0, 16); }
function compareArchitectureNodes(left: ArchitectureNode, right: ArchitectureNode): number { return left.kind.localeCompare(right.kind) || left.label.localeCompare(right.label) || left.id.localeCompare(right.id); }
function findArchitectureCycles(nodes: readonly ArchitectureNode[], relationships: readonly ArchitectureRelationship[]): readonly (readonly string[])[] {
  const adjacency = new Map(nodes.map((node) => [node.id, [] as string[]]));
  for (const relationship of relationships.filter((edge) => edge.kind === 'depends_on')) adjacency.get(relationship.source)?.push(relationship.target);
  const cycles = new Map<string, readonly string[]>();
  const state = new Map<string, 'visiting' | 'visited'>();
  const pathStack: string[] = [];
  const visit = (node: string): void => {
    if (state.get(node) === 'visited' || cycles.size >= 20) return;
    if (state.get(node) === 'visiting') {
      const position = pathStack.indexOf(node);
      const cycle = pathStack.slice(position);
      if (cycle.length <= 20) cycles.set([...cycle].sort().join(':'), cycle);
      return;
    }
    state.set(node, 'visiting');
    pathStack.push(node);
    for (const target of [...(adjacency.get(node) ?? [])].sort()) visit(target);
    pathStack.pop();
    state.set(node, 'visited');
  };
  for (const node of [...adjacency.keys()].sort()) visit(node);
  return [...cycles.values()].sort((left, right) => left.join(':').localeCompare(right.join(':')));
}

function buildImpactTraversal(graph: RepositoryArchitectureGraph, nodes: ReadonlyMap<string, ArchitectureNode>): Map<string, Array<{ nodeId: string; relationship: ArchitectureRelationship }>> {
  const traversal = new Map(graph.nodes.map((node) => [node.id, [] as Array<{ nodeId: string; relationship: ArchitectureRelationship }>]));
  const connect = (from: string, to: string, relationship: ArchitectureRelationship): void => { traversal.get(from)?.push({ nodeId: to, relationship }); };
  for (const relationship of graph.relationships) {
    if (relationship.kind === 'contains') {
      connect(relationship.target, relationship.source, relationship);
      const target = nodes.get(relationship.target);
      if (target?.kind === 'entry' || target?.kind === 'test') connect(relationship.source, relationship.target, relationship);
    } else {
      connect(relationship.target, relationship.source, relationship);
    }
  }
  for (const steps of traversal.values()) steps.sort((left, right) => left.relationship.id.localeCompare(right.relationship.id) || left.nodeId.localeCompare(right.nodeId));
  return traversal;
}
