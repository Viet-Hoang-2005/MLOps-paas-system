"""Owner-facing episode summaries and label cost reconciliation."""

from django.db.models import Max, Q, Sum
from rest_framework.exceptions import NotFound
from rest_framework.response import Response

from apps.ct.api import OwnerEndpoint, ordered_windows
from apps.ct.quality import episode_active
from ct_statistics import POOLS


class OverviewEndpoint(OwnerEndpoint):
    def get(self, request, project_id):
        project = self.project(request, project_id)
        budgets = project.label_budgets.order_by("-created_at", "-pk")
        keys = list(budgets.values_list("episode_key", flat=True))
        active = project.maintenance_policies.filter(is_active=True).first()
        episode = request.query_params.get("episode_key")
        if episode and episode not in keys:
            raise NotFound()
        if not keys:
            return Response({"configured": False})
        current = active.config.get("episode") if active else None
        episode = episode or (current if current in keys else keys[0])
        budget = budgets.get(episode_key=episode)
        windows = ordered_windows(project).filter(budget=budget)
        window = windows.first()
        if current == episode:
            policy = active
        elif window:
            policy = window.policy
        else:
            policy = project.maintenance_policies.filter(config__episode=episode).order_by("-version").first()
        champion = None
        if policy:
            if window and window.policy_id == policy.pk:
                champion = window.champion
            else:
                champion = project.versions.filter(pk=policy.config.get("champion_pk")).first()
        label = budget.requests.filter(window__project=project).order_by("-requested_at", "-pk").first()
        runs = project.maintenance_runs.filter(decision__window__budget=budget)
        run = runs.order_by("-created_at", "-pk").first()
        updates = [
            budget.updated_at, policy.updated_at if policy else None,
            windows.aggregate(last=Max("updated_at"))["last"], runs.aggregate(last=Max("updated_at"))["last"],
        ]
        return Response({
            "configured": True, "project_name": project.name, "episode_key": episode, "episode_keys": keys,
            "episode_active": episode_active(project, episode),
            "deadline_at": budget.deadline_at, "updated_at": max(value for value in updates if value),
            "mode": policy.config.get("mode") if policy else None,
            "champion_id": champion.public_id if champion else None,
            "champion_version": champion.version if champion else None,
            "policy_version": policy.version if policy else None, "policy_checksum": policy.checksum if policy else None,
            "latest_window": {"id": window.public_id, "ordinal": window.ordinal, "status": window.status} if window else None,
            "latest_request": {"id": label.public_id, "purpose": label.purpose, "status": label.status} if label else None,
            "latest_run": {"id": run.public_id, "state": run.state} if run else None,
        })


def budget_result(budget):
    pools = {}
    for pool in POOLS:
        quota = getattr(budget, f"{pool}_quota")
        held = getattr(budget, f"{pool}_held")
        used = getattr(budget, f"{pool}_used")
        pools[pool] = {
            "quota": quota, "held": held, "used": used, "available": quota - held - used,
            "ledger_used": getattr(budget, f"{pool}_committed"),
        }
    total = {key: sum(row[key] for row in pools.values()) for key in ("held", "used", "ledger_used")}
    total["quota"] = budget.total_quota
    total["available"] = budget.total_quota - total["held"] - total["used"]
    return {
        "episode_key": budget.episode_key, "pools": pools, "total": total,
        "unallocated": max(0, budget.total_quota - sum(row["quota"] for row in pools.values())),
    }


class LabelBudgetsEndpoint(OwnerEndpoint):
    def get(self, request, project_id):
        project = self.project(request, project_id)
        budgets = project.label_budgets.order_by("-created_at", "-pk")
        episode = request.query_params.get("episode_key")
        if episode:
            budgets = budgets.filter(episode_key=episode)
        # Read counters and committed units in one statement so concurrent feedback cannot skew reconciliation.
        budgets = budgets.annotate(**{
            f"{pool}_committed": Sum(
                "ledger_entries__units", default=0,
                filter=Q(ledger_entries__purpose=pool, ledger_entries__entry_type="commit"),
            ) for pool in POOLS
        })
        results = [budget_result(budget) for budget in budgets]
        if episode and not results:
            raise NotFound()
        return Response({"configured": bool(results), "results": results})
