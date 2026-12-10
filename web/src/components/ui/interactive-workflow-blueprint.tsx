// Plan de travail à noeuds (design « interactive-workflow-blueprint ») : cartes reliées par des courbes où circule un
// signal. Dans EdgesLab il montre les étapes d'un travail en cours (voir ../Raisonnement.tsx) : rien à dessiner à la main.
import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import {
  ReactFlow, Handle, Position, getBezierPath, useReactFlow,
  type Node, type Edge, type NodeProps, type EdgeProps,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";

export type EtatNoeud = "fait" | "cours" | "attente";
export type DonneesNoeud = { role: string; label: string; etat: EtatNoeud; choisi: boolean; detail?: string; puce?: string; niveau?: "ok" | "attention" | "mal"; icone?: ReactNode };
export type NoeudFlux = Node<DonneesNoeud, "blueprint">;

const glyphes: Record<EtatNoeud, string> = {
  fait: "M5 12.5l4.5 4.5L19 7.5",
  cours: "M13 3 5 13h5l-1 8 9-12h-5z",
  attente: "M12 7v5l3 2 M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18",
};

function Noeud({ data }: NodeProps<NoeudFlux>) {
  return <div className="wb-node" data-etat={data.etat} data-niveau={data.etat === "fait" ? data.niveau : undefined} data-selected={data.choisi}>
    <Handle type="target" position={Position.Left} />
    <div className="wb-node-head">
      {data.icone ? <span className="wb-glyph wb-icone">{data.icone}<i className="wb-badge" data-etat={data.etat}>{data.etat === "fait" && <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>}</i></span> : <span className="wb-glyph"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={data.etat === "fait" && (data.niveau === "mal" || data.niveau === "attention") ? "M12 6.5v7 M12 17.5h.01" : glyphes[data.etat]} /></svg></span>}
      <div><strong>{data.role}</strong><small>{data.label}</small></div>
    </div>
    <div className="wb-node-body"><p>{data.detail ?? "…"}</p>{data.puce && <span>{data.puce}</span>}</div>
    <Handle type="source" position={Position.Right} />
  </div>;
}

function Lien(props: EdgeProps) {
  const degrade = `wb-${useId().replace(/:/g, "")}`;
  const [chemin] = getBezierPath(props);
  const etat = (props.data as { etat?: EtatNoeud } | undefined)?.etat ?? "attente";
  return <g data-etat={etat}>
    <defs><linearGradient id={degrade} gradientUnits="userSpaceOnUse" x1={props.sourceX} y1={props.sourceY} x2={props.targetX} y2={props.targetY}><stop stopColor="var(--wb-primary)" /><stop offset="1" stopColor="var(--wb-secondary)" /></linearGradient></defs>
    <path d={chemin} className="wb-edge-halo" />
    <path d={chemin} className="wb-edge" style={{ stroke: `url(#${degrade})` }} />
    {etat !== "attente" && <path d={chemin} className="wb-edge-pulse" />}
    <circle cx={props.sourceX} cy={props.sourceY} r="4" className="wb-port" />
    <circle cx={props.targetX} cy={props.targetY} r="4" className="wb-port" />
  </g>;
}
const nodeTypes = { blueprint: Noeud };
const edgeTypes = { blueprint: Lien };

// Tout le schéma reste visible, quelle que soit la largeur (fenêtre, page, téléphone).
function Cadrage({ largeur, nombre }: { largeur: number; nombre: number }) {
  const flow = useReactFlow();
  useEffect(() => {
    if (!largeur) return;
    // le temps que React Flow ait mesuré ses noeuds et son cadre
    const t = [80, 400].map((ms) => setTimeout(() => void flow.fitView({ padding: 0.08, maxZoom: 1 }), ms));
    return () => t.forEach(clearTimeout);
  }, [largeur, nombre, flow]);
  return null;
}

export default function WorkflowBlueprint({ nodes, edges, label, onChoisir }: {
  nodes: NoeudFlux[];
  edges: Edge[];
  label: string;
  onChoisir: (id: string) => void;
}) {
  const [largeur, setLargeur] = useState(0);
  const toile = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = toile.current;
    if (!element) return;
    const observer = new ResizeObserver(([entree]) => setLargeur(entree.contentRect.width));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return <div className="wb-root">
    <style>{styles}</style>
    <div className="wb-canvas" ref={toile}>
      <ReactFlow<NoeudFlux> nodes={nodes} edges={edges} nodeTypes={nodeTypes} edgeTypes={edgeTypes} onNodeClick={(_, n) => onChoisir(n.id)}
        fitView fitViewOptions={{ padding: 0.08, maxZoom: 1 }} nodesDraggable={false} nodesConnectable={false} panOnDrag={false} zoomOnScroll={false} zoomOnPinch={false} zoomOnDoubleClick={false}
        preventScrolling={false} deleteKeyCode={null} minZoom={0.2} maxZoom={1} aria-label={label} proOptions={{ hideAttribution: false }}>
        <Cadrage largeur={largeur} nombre={nodes.length} />
      </ReactFlow>
    </div>
  </div>;
}

// feuille de style du design d'origine, puis les trois états d'une étape et les couleurs de la démo officielle (thème
// neutre : blanc, vert émeraude, orange)
const styles = String.raw`
.wb-root{--wb-bg:var(--color-background,Canvas);--wb-fg:var(--color-foreground,CanvasText);--wb-card:var(--color-card,Canvas);--wb-muted:var(--color-muted-foreground,GrayText);--wb-border:var(--color-border,GrayText);--wb-primary:var(--color-primary,Highlight);--wb-on-primary:var(--color-primary-foreground,HighlightText);--wb-secondary:var(--color-chart-2,var(--wb-primary));width:100%;min-width:0;border:1px solid var(--wb-border);border-radius:16px;overflow:hidden;background:var(--wb-bg);color:var(--wb-fg);font-size:14px;line-height:1.5;font-family:inherit;container-type:inline-size;box-sizing:border-box;text-align:left;isolation:isolate}
.wb-root *{box-sizing:border-box}
.wb-canvas-column{min-width:0}
.wb-canvas{position:relative;height:460px;background-image:radial-gradient(color-mix(in srgb,var(--wb-muted) 36%,transparent) 1px,transparent 1px),radial-gradient(ellipse at 50% 0%,color-mix(in srgb,var(--wb-primary) 7%,transparent),transparent 68%);background-size:18px 18px,100% 100%}
.wb-root .react-flow{background:transparent;--xy-attribution-background-color:var(--wb-card);--xy-edge-stroke:var(--wb-primary);--xy-connectionline-stroke:var(--wb-primary)}
.wb-root .react-flow__attribution a{color:var(--wb-muted);background:var(--wb-card)}
.wb-root .react-flow__node:focus-visible{outline:3px solid var(--wb-primary);outline-offset:7px;border-radius:18px}
.wb-root .react-flow__node{background:none;border:none;padding:0}
.wb-node{width:196px;min-height:166px;border:1px solid color-mix(in srgb,var(--wb-primary) 60%,var(--wb-border));border-radius:18px;background:var(--wb-card);box-shadow:0 14px 32px -20px color-mix(in srgb,var(--wb-fg) 30%,transparent);color:var(--wb-fg);position:relative}
.wb-node[data-kind=agent],.wb-node[data-kind=review]{--wb-node-accent:var(--color-chart-3,var(--wb-primary))}
.wb-node[data-kind=integration]{--wb-node-accent:var(--color-chart-2,var(--wb-primary))}
.wb-node[data-selected=true]{outline:2px solid var(--wb-primary);outline-offset:4px}
.wb-node-head{padding:15px 13px 12px;display:flex;gap:10px;align-items:center}
.wb-node-head strong{font-size:14px;line-height:1.2;display:block;font-weight:650;overflow-wrap:anywhere}
.wb-node-head small{font:9px/1.5 ui-monospace,monospace;letter-spacing:.12em;text-transform:uppercase;color:var(--wb-muted);display:block;margin-top:5px}
.wb-glyph{display:grid;place-items:center;flex:0 0 36px;height:36px;border:1px solid var(--wb-border);border-radius:10px;background:color-mix(in srgb,var(--wb-primary) 10%,var(--wb-card));color:var(--wb-node-accent,var(--wb-primary))}
.wb-glyph svg{width:21px;height:21px}
.wb-node-body{padding:10px 13px 12px;border-top:1px solid var(--wb-border)}
.wb-node-body p{font-size:12px;line-height:1.5;color:var(--wb-muted);margin:0 0 9px;overflow-wrap:anywhere}
.wb-node-body>span{display:inline-block;border:1px solid var(--wb-border);border-radius:5px;padding:2px 6px;color:var(--wb-muted);font:9px/1.5 ui-monospace,monospace;text-transform:uppercase}
.wb-root .react-flow__handle{width:12px;height:12px;min-width:12px;min-height:12px;border:2px solid var(--wb-card);background:var(--wb-node-accent,var(--wb-primary))}
.wb-root .react-flow__handle:hover{outline:3px solid color-mix(in srgb,var(--wb-primary) 30%,transparent)}
.wb-edge-halo{fill:none;stroke:color-mix(in srgb,var(--wb-primary) 13%,transparent);stroke-width:9}
.wb-edge{fill:none;stroke-width:2.5}
.wb-edge-pulse{fill:none;stroke:var(--wb-fg);stroke-opacity:.45;stroke-width:2;stroke-dasharray:3 45;animation:wb-travel 6s linear infinite}
.wb-port{fill:var(--wb-primary)}
.wb-root[data-animated=false] .wb-edge-pulse{animation:none}
.wb-root .react-flow__edge.selected .wb-edge{stroke-width:5}
.wb-root .react-flow__edge:focus-visible{outline:none}
.wb-root .react-flow__edge:focus-visible .wb-edge{stroke-width:5;filter:drop-shadow(0 0 3px var(--wb-primary))}
.wb-node{border-color:color-mix(in srgb,var(--wb-node-accent,var(--wb-primary)) 68%,var(--wb-border));box-shadow:0 14px 32px -20px color-mix(in srgb,var(--wb-fg) 32%,transparent),0 0 26px -21px var(--wb-node-accent,var(--wb-primary))}
.wb-node[data-kind=agent]{--wb-node-accent:var(--color-chart-2,var(--wb-primary))}
.wb-node[data-kind=integration],.wb-node[data-kind=review]{--wb-node-accent:var(--color-chart-3,var(--wb-primary))}
.wb-glyph img{width:23px;height:23px;object-fit:contain}
.wb-canvas{height:410px}
.wb-canvas{height:360px}
.wb-root .wb-edge-pulse{animation:none}
@keyframes wb-travel{to{stroke-dashoffset:-192}}
.wb-root{--wb-bg:#ffffff;--wb-fg:#171717;--wb-card:#ffffff;--wb-muted:#737373;--wb-border:#e5e5e5;--wb-primary:#262626;--wb-secondary:#009966;--wb-cours:#d97706;border:0;border-radius:0}
[data-theme="dark"] .wb-root{--wb-bg:#0a0a0a;--wb-fg:#fafafa;--wb-card:#171717;--wb-muted:#8f8f8f;--wb-border:#2a2a2a;--wb-primary:#e5e5e5;--wb-secondary:#00bc7d;--wb-cours:#fe9a00}
.wb-root .wb-canvas{height:236px;background-color:var(--wb-bg);background-image:radial-gradient(color-mix(in srgb,var(--wb-muted) 36%,transparent) 1px,transparent 1px),radial-gradient(ellipse at 50% 0%,color-mix(in srgb,var(--wb-fg) 5%,transparent),transparent 68%)}
.wb-root .wb-node{width:184px;min-height:0;cursor:pointer;--wb-node-accent:var(--wb-primary);border-color:color-mix(in srgb,var(--wb-node-accent) 70%,var(--wb-border));box-shadow:0 14px 32px -20px #000}
.wb-root .wb-node[data-etat=fait]{--wb-node-accent:var(--wb-secondary)}
.wb-root .wb-node[data-etat=cours]{--wb-node-accent:var(--wb-cours);animation:wb-souffle 1.6s ease-in-out infinite}
.wb-root .wb-node[data-etat=attente]{opacity:.6}
.wb-root .wb-node-head small{font-size:11.5px;line-height:1.35;font-family:inherit;letter-spacing:0;text-transform:none;margin-top:3px}
.wb-root .wb-node[data-niveau=attention]{--wb-node-accent:var(--wb-cours)}
.wb-root .wb-node[data-niveau=mal]{--wb-node-accent:#ef4444}
.wb-root .wb-glyph{background:color-mix(in srgb,var(--wb-fg) 6%,var(--wb-card));color:var(--wb-node-accent)}
.wb-root .wb-node-body p{display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden;min-height:3em;margin-bottom:6px}
.wb-root .wb-node-body>span{max-width:100%;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;vertical-align:top}
.wb-root [data-etat=attente] .wb-edge{opacity:.35}
.wb-root .wb-edge-halo{stroke:color-mix(in srgb,var(--wb-secondary) 13%,transparent)}
.wb-root .wb-edge-pulse{stroke:var(--wb-fg);stroke-opacity:.7}
.wb-root [data-etat=cours] .wb-edge-pulse{animation-duration:2.5s;stroke:var(--wb-cours);stroke-opacity:1;stroke-width:3}
@keyframes wb-souffle{50%{box-shadow:0 0 34px -8px var(--wb-cours)}}
@media(prefers-reduced-motion:reduce){.wb-root .wb-node,.wb-root .wb-edge-pulse{animation:none!important}}
`;
