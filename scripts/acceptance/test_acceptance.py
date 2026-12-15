import unittest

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
            ["control_plane.datasets: 1 row(s)"],
        )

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
