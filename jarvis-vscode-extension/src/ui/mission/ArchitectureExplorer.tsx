import React, { useMemo, useState } from 'react';
import type { ArchitectureNode, RepositoryArchitectureGraph } from '../../services/RepositoryIntelligenceService';

export function filterArchitectureNodes(graph: RepositoryArchitectureGraph, query: string): readonly ArchitectureNode[] {
  const needle = query.trim().toLocaleLowerCase();
  return needle ? graph.nodes.filter((node) => `${node.kind} ${node.label} ${node.location ?? ''}`.toLocaleLowerCase().includes(needle)) : graph.nodes;
}

export function ArchitectureExplorer({ graph, onAnalyzeImpact }: { readonly graph?: RepositoryArchitectureGraph; readonly onAnalyzeImpact?: (nodeId: string) => void }): React.JSX.Element {
  const [query, setQuery] = useState('');
  const [selectedId, setSelectedId] = useState<string>();
  const nodes = useMemo(() => graph ? filterArchitectureNodes(graph, query) : [], [graph, query]);
  const selected = graph?.nodes.find((node) => node.id === selectedId);
  const relationships = selected && graph ? graph.relationships.filter((edge) => edge.source === selected.id || edge.target === selected.id) : [];
  const names = new Map(graph?.nodes.map((node) => [node.id, node.label]) ?? []);
  return <section className="architecture-explorer" aria-label="Architecture explorer">
    <header><div><span>ARCHITECTURE EXPLORER</span><small>{graph?.state.toUpperCase() ?? 'EMPTY'}</small></div>{graph?.truncated && <strong>BOUNDED VIEW</strong>}</header>
    {!graph || graph.state === 'empty' ? <p>No architecture nodes are available for this repository snapshot.</p> : <>
      {graph.state === 'partial' && <p role="status">This graph reflects partial repository context and may omit relationships.</p>}
      <label className="architecture-search">Search architecture<input type="search" value={query} onChange={(event) => setQuery(event.target.value)} /></label>
      <div className="architecture-layout"><ul className="architecture-nodes">{nodes.map((node) => <li key={node.id}><button aria-pressed={selectedId === node.id} onClick={() => setSelectedId(node.id)}><span>{node.kind}</span><strong>{node.label}</strong><small>{node.confirmed ? 'confirmed' : 'inferred'}</small></button></li>)}</ul>
        <aside>{selected ? <><h3>{selected.label}</h3><p>{selected.location ?? `${selected.kind} node`}</p><small>{selected.confirmed ? 'Confirmed by repository metadata.' : 'Inferred from repository organization.'}</small><button className="impact-button" onClick={() => onAnalyzeImpact?.(selected.id)}>Analyze impact</button><h4>Relationships</h4>{relationships.length ? <ul>{relationships.map((edge) => <li key={edge.id}><strong>{edge.evidence}</strong> {edge.kind.replace(/_/g, ' ')} · {names.get(edge.source === selected.id ? edge.target : edge.source)}<p>{edge.explanation}</p></li>)}</ul> : <p>Disconnected node with no known relationships.</p>}</> : <p>Select a node to inspect concise architectural details.</p>}</aside>
      </div>
      <footer><span>{graph.nodes.length} nodes</span><span>{graph.relationships.length} relationships</span><span>{graph.disconnectedNodeIds.length} disconnected</span><span>{graph.cycles.length} cycles</span></footer>
    </>}
  </section>;
}
