import { Link, useSearchParams } from "react-router-dom";
import type { Cell } from "@/features/experiments/types";
import { policyName } from "@/features/experiments/metrics";

export function CellLink({
  cell,
  children,
}: {
  cell: Cell;
  children?: string;
}) {
  const [params] = useSearchParams();
  const next = new URLSearchParams(params);
  next.set("cell", cell.cell_id);
  const policy = policyName(cell.policy, cell.ablation);
  return (
    <Link
      to={`?${next}`}
      className="text-color-primary underline underline-offset-4 focus-visible:ring-2 focus-visible:ring-ring"
      aria-label={[
        cell.model,
        cell.scenario,
        cell.variant,
        cell.seed,
        policy,
        children,
      ].join(" ")}
    >
      {children ?? policy}
    </Link>
  );
}
