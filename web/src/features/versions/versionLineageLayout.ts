import type { ModelVersion, VersionCtLineage } from "@/features/versions/types";
import { chronologicalVersions } from "@/features/versions/versionState";

export type LineageLane = "main" | "candidate";

export type LineageTone =
  | "success"
  | "primary"
  | "info"
  | "warning"
  | "danger"
  | "neutral";

export type LineageNodeKind =
  | "deleting"
  | "running"
  | "registered"
  | "ct_candidate_active"
  | "ct_candidate_promoted"
  | "ct_candidate_failed"
  | "ct_candidate_held";

export interface LineageNode {
  version: ModelVersion;
  lane: LineageLane;
  rowIndex: number;
  isRunning: boolean;
  kind: LineageNodeKind;
  tone: LineageTone;
  ctLineage: VersionCtLineage | null;
}

export interface LineageEdge {
  id: string;
  fromRow: number;
  fromLane: LineageLane;
  toRow: number;
  toLane: LineageLane;
  kind: "mainline" | "ct_promoted" | "ct_branch";
  dashed: boolean;
  tone: LineageTone;
  targetVersion: ModelVersion;
  ctLineage: VersionCtLineage | null;
}

export interface VersionLineageGraph {
  hasBranches: boolean;
  hasCtLineage: boolean;
  nodes: LineageNode[];
  edges: LineageEdge[];
}

const ACTIVE_CT_STATES = new Set([
  "awaiting_execution",
  "running",
  "awaiting_gate",
  "awaiting_update",
  "verifying_cutover",
]);

const FAILED_CT_STATES = new Set(["failed", "rolled_back", "expired"]);

export function isActiveCtRunState(state?: string | null): boolean {
  return Boolean(state && ACTIVE_CT_STATES.has(state));
}

export function hasCandidateBranch(versions: ModelVersion[]): boolean {
  return versions.some(
    (v) => Boolean(v.ct_lineage) && v.ct_lineage?.run_state !== "applied",
  );
}

function classifyNode(
  version: ModelVersion,
  isRunning: boolean,
): { lane: LineageLane; kind: LineageNodeKind; tone: LineageTone } {
  const ct = version.ct_lineage ?? null;
  const isPromoted = ct?.run_state === "applied";
  const lane: LineageLane = ct && !isPromoted ? "candidate" : "main";

  if (version.deletion_requested) {
    return { lane, kind: "deleting", tone: "warning" };
  }
  if (isRunning) {
    return { lane, kind: "running", tone: "success" };
  }
  if (!ct) {
    return { lane: "main", kind: "registered", tone: "primary" };
  }
  if (isPromoted) {
    return { lane: "main", kind: "ct_candidate_promoted", tone: "success" };
  }
  if (isActiveCtRunState(ct.run_state)) {
    return { lane: "candidate", kind: "ct_candidate_active", tone: "info" };
  }
  if (FAILED_CT_STATES.has(ct.run_state)) {
    return { lane: "candidate", kind: "ct_candidate_failed", tone: "danger" };
  }
  return { lane: "candidate", kind: "ct_candidate_held", tone: "warning" };
}

export function buildVersionLineageGraph(
  versions: ModelVersion[],
  runningId?: string,
): VersionLineageGraph {
  const ordered = chronologicalVersions(versions);
  const nodes: LineageNode[] = ordered.map((version, rowIndex) => {
    const isRunning = version.id === runningId;
    const { lane, kind, tone } = classifyNode(version, isRunning);
    return {
      version,
      lane,
      rowIndex,
      isRunning,
      kind,
      tone,
      ctLineage: version.ct_lineage ?? null,
    };
  });

  const byId = new Map(nodes.map((node) => [node.version.id, node]));
  const edges: LineageEdge[] = [];
  let lastMainNode: LineageNode | null = null;

  for (const node of nodes) {
    if (node.lane === "main") {
      if (node.ctLineage?.run_state === "applied") {
        const parentNode =
          byId.get(node.ctLineage.parent_version_id) ?? lastMainNode;
        if (parentNode) {
          edges.push({
            id: `${parentNode.version.id}->${node.version.id}`,
            fromRow: parentNode.rowIndex,
            fromLane: parentNode.lane,
            toRow: node.rowIndex,
            toLane: "main",
            kind: "ct_promoted",
            dashed: false,
            tone: "success",
            targetVersion: node.version,
            ctLineage: node.ctLineage,
          });
        }
      } else if (lastMainNode) {
        edges.push({
          id: `${lastMainNode.version.id}->${node.version.id}`,
          fromRow: lastMainNode.rowIndex,
          fromLane: "main",
          toRow: node.rowIndex,
          toLane: "main",
          kind: "mainline",
          dashed: false,
          tone: "neutral",
          targetVersion: node.version,
          ctLineage: null,
        });
      }
      lastMainNode = node;
    } else if (node.ctLineage) {
      const parentNode =
        byId.get(node.ctLineage.parent_version_id) ?? lastMainNode;
      if (parentNode) {
        edges.push({
          id: `${parentNode.version.id}->${node.version.id}`,
          fromRow: parentNode.rowIndex,
          fromLane: parentNode.lane,
          toRow: node.rowIndex,
          toLane: "candidate",
          kind: "ct_branch",
          dashed: isActiveCtRunState(node.ctLineage.run_state),
          tone: node.tone,
          targetVersion: node.version,
          ctLineage: node.ctLineage,
        });
      }
    }
  }

  return {
    hasBranches: nodes.some((n) => n.lane === "candidate"),
    hasCtLineage: nodes.some((n) => Boolean(n.ctLineage)),
    nodes,
    edges,
  };
}
