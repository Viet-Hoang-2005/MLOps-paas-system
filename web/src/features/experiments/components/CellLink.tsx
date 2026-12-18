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
  const includesMeta = Boolean(children && children.includes(cell.scenario));
  const parts = includesMeta
    ? [cell.model, children]
    : [cell.model, cell.scenario, cell.variant, cell.seed, policy, children].filter(
        (part) => part !== undefined && part !== "",
      );
  return (
    <Link
      to={`?${next}`}
      className="rounded-compact text-color-primary underline underline-offset-4 hover:no-underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      aria-label={parts.join(" ")}
    >
      {children ?? policy}
    </Link>
  );
}
