import type { ModelVersion } from "@/features/versions/types";
import { buildVersionLineageGraph } from "@/features/versions/versionLineageLayout";
import { describe, expect, it } from "vitest";

function makeVersion(
  id: string,
  version: string,
  registeredAt: string,
  ctLineage: ModelVersion["ct_lineage"] = null,
): ModelVersion {
  return {
    id,
    project_id: "proj-1",
    version,
    source_job_id: null,
    requirements_snapshot: "",
    flavor: "sklearn",
    stage: "none",
    deployability: "deployable",
    deployability_reason: "",
    metrics_summary: {},
    params_summary: {},
    insights_summary: {},
    ct_lineage: ctLineage,
    artifacts: [],
    metrics: [],
    events: [],
    registered_at: registeredAt,
  };
}

describe("buildVersionLineageGraph", () => {
  it("keeps manual versions in a single mainline without branches", () => {
    const v1 = makeVersion("v1", "1", "2026-01-01T00:00:00Z");
    const v2 = makeVersion("v2", "2", "2026-01-02T00:00:00Z");

    const graph = buildVersionLineageGraph([v2, v1], "v2");
    expect(graph.hasBranches).toBe(false);
    expect(graph.hasCtLineage).toBe(false);
    expect(graph.nodes.map((n) => [n.version.id, n.lane, n.kind])).toEqual([
      ["v1", "main", "registered"],
      ["v2", "main", "running"],
    ]);
    expect(graph.edges).toHaveLength(1);
    expect(graph.edges[0]).toMatchObject({
      fromRow: 0,
      toRow: 1,
      kind: "mainline",
    });
  });

  it("places failed/active CT candidates on the candidate lane and promoted candidate on main lane", () => {
    const v1 = makeVersion("v1", "1", "2026-01-01T00:00:00Z");
    const v2 = makeVersion("v2", "2", "2026-01-02T00:00:00Z", {
      run_id: "run-1",
      run_display_name: "maintenance-1",
      parent_version_id: "v1",
      parent_version: "1",
      run_state: "held",
      gate_status: "fail",
      gate_metric_name: "balanced_accuracy",
      gate_candidate_value: 0.71,
      gate_champion_value: 0.75,
      gate_reason: "minimum_primary_improvement",
    });
    const v3 = makeVersion("v3", "3", "2026-01-03T00:00:00Z", {
      run_id: "run-2",
      run_display_name: "maintenance-2",
      parent_version_id: "v1",
      parent_version: "1",
      run_state: "awaiting_update",
      gate_status: "pass",
      gate_metric_name: "balanced_accuracy",
      gate_candidate_value: 0.81,
      gate_champion_value: 0.75,
      gate_reason: "",
    });
    const v4 = makeVersion("v4", "4", "2026-01-04T00:00:00Z", {
      run_id: "run-3",
      run_display_name: "maintenance-3",
      parent_version_id: "v1",
      parent_version: "1",
      run_state: "applied",
      gate_status: "pass",
      gate_metric_name: "balanced_accuracy",
      gate_candidate_value: 0.83,
      gate_champion_value: 0.75,
      gate_reason: "",
    });

    const graph = buildVersionLineageGraph([v1, v2, v3, v4], "v4");
    expect(graph.hasBranches).toBe(true);
    expect(graph.hasCtLineage).toBe(true);
    expect(graph.nodes.map((n) => [n.version.id, n.lane, n.kind])).toEqual([
      ["v1", "main", "registered"],
      ["v2", "candidate", "ct_candidate_held"],
      ["v3", "candidate", "ct_candidate_active"],
      ["v4", "main", "running"],
    ]);
    expect(graph.edges.map((e) => [e.id, e.kind, e.dashed])).toEqual([
      ["v1->v2", "ct_branch", false],
      ["v1->v3", "ct_branch", true],
      ["v1->v4", "ct_promoted", false],
    ]);
  });
});
