from apps.ct.models import MaintenanceRun


def linked_run(cell, owner):
    if cell.ct_run_id:
        return (
            MaintenanceRun.objects.filter(
                public_id=cell.ct_run_id,
                project__owner=owner,
                project__is_active=True,
                decision__window__budget__episode_key=cell.row["episode"],
                decision__window__budget__seed=cell.row["seed"],
                decision__policy__policy_kind=cell.row["policy"].lower(),
            )
            .select_related("project")
            .first()
        )
    return None
