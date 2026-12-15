import unittest
from datetime import datetime, timedelta, timezone

from cascade_check import copy_counts
from run_acceptance import rows


class AcceptanceHelpersTest(unittest.TestCase):
    def test_postgres_matches_only_copy_rows(self):
        self.assertEqual(
            copy_counts([
                "COPY control_plane.datasets (id, name) FROM stdin;\n",
                "1\ttarget\n",
                "2\tunrelated\n",
                "\\.\n",
                "-- target\n",
            ], ["target"]),
            (["control_plane.datasets: 1 row(s)"], []),
        )

    def test_only_unexpired_detached_staging_receipts_are_expected(self):
        table = "control_plane.catalog_datasetstagingcleanup"
        prefix = "users/tenant/models/target/"
        future = datetime.now(timezone.utc) + timedelta(minutes=15)
        past = future - timedelta(hours=1)
        self.assertEqual(copy_counts([
            f"COPY {table} (key, expires_at, dataset_id) FROM stdin;\n",
            f"{prefix}data/staging.csv\t{future.isoformat()}\t\\N\n",
            f"{prefix}data/staging.csv\t{past.isoformat()}\t\\N\n",
            f"{prefix}data/staging.csv\t{future.isoformat()}\t1\n",
        ], ["target"], prefix), (
            [f"{table}: 2 row(s)"],
            [f"{table}: 1 temporary late-upload cleanup receipt(s)"],
        ))

    def test_detached_training_audit_and_released_reservations_are_retained_by_design(self):
        events = "control_plane.observability_lifecycleevent"
        reservations = "control_plane.training_localtrainingreservation"
        null, end = chr(92) + "N", chr(92) + ".\n"
        self.assertEqual(copy_counts([
            f"COPY {events} (aggregate_type, aggregate_id, project_id) FROM stdin;\n",
            "training_job\ttarget\t" + null + "\n",
            "training_job\ttarget\t7\n",
            "deployment\ttarget\t" + null + "\n",
            end,
            f"COPY {reservations} (job_id, active) FROM stdin;\n",
            "target\tf\n",
            "target\tt\n",
            end,
        ], ["target"]), (
            [f"{events}: 2 row(s)", f"{reservations}: 1 row(s)"],
            [f"{events}: 1 detached training-job audit row(s)", f"{reservations}: 1 released training reservation(s)"],
        ))

    def test_report_distinguishes_failed_steps_and_pending_lanes(self):
        report = list(rows([{"specs": [
            {"title": "Run", "tests": [{
                "status": "unexpected",
                "results": [{"status": "failed", "steps": [
                    {"title": "Build", "error": {"message": "internal details"}},
                    {"title": "2. Upload"},
                ]}],
                "annotations": [{"type": "pending", "description": "2 — Enrollment"}],
            }]},
            {"title": "Replay", "tests": [{"status": "skipped", "results": []}]},
        ]}]))
        self.assertEqual(report, [
            "- **failed** — Run",
            "  - **failed** — Build",
            "  - **pending** — 2. Upload",
            "  - **pending** — 2 — Enrollment",
            "- **pending** — Replay",
        ])


if __name__ == "__main__":
    unittest.main()
