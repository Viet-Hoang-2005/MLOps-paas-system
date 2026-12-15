# Local self-service acceptance

Run `python scripts/acceptance/run_acceptance.py` from the harness branch or from
`integration/self-service` after merge. Install the Web dependencies with
`pnpm install --frozen-lockfile` and Chromium with
`pnpm exec playwright install chromium` from `web/`.

The runner fetches the integration head and checks that the Web source and the
existing `encantado` service bind mounts match it. Update the checkout already
mounted by Compose and restart its affected services before the run. Rebuild
images when the dependency set changes. Port 5173 must be free for Playwright's
Vite server. The runner uses the existing API on 8000, Model Server on 5001, and
MinIO on 9000. It does not start or reconfigure Compose.

Start the local stack with `SELF_SERVICE_AUTO_ENROLL=true` (the Compose default
`SELF_SERVICE_AUTO_ENROLL_EMAIL_PATTERN=.*` enrolls every local account; an empty
pattern enrolls nobody), `CT_SELF_SERVICE_ENABLED=true`, `SCORING_ENABLED=true`, and
`CT_CANDIDATE_ENABLED=true`. Set a local
`SCORING_SERVICE_TOKEN` shared by Control Plane and Model Server. Set
`EMAIL_BACKEND=django.core.mail.backends.console.EmailBackend` on the Control
Plane and Celery worker through an ignored Compose override. The runner refuses
the SMTP backend, so a run never sends real registration email. Replay
also needs the local Evaluator with session delivery enabled. Use
`--revision <commit>` to verify a combined local revision before merge.

Each run writes a Markdown report and a separate directory with the Playwright
JSON and per-Project cascade audits under `data/acceptance/`. The report includes
the integration and harness revisions. A nonzero exit means the run failed or
its environment did not match. An expected-pending step identifies the owner
lane and is not evidence that the feature passed.

Each account signs up with email and OTP through the Web. The harness reads
its own registration OTP from the local development cache as a mailbox
substitute. Account credentials stay in memory. The positive browser path uses
the shipped Bank Marketing HGB fixture. The API checks use each account's
ordinary credentials and test with the owner's resources present.

Dataset upload, CT configuration, and record-only Replay use the real Web
controls when the self-registered account is eligible. The harness checks
the Web's access gate and records an owner-lane pending entry when the
account lacks access. The Replay uses one window and private labels. It
checks the recorded decision and verifies that record-only did not create
a maintenance run. Candidate trials use synthetic label reversal on public
HGB fixture rows so B4 can see harm and the Gate can measure improvement.

- **6. Candidate and Gate** — Start with `automation-trial`. Wait for
  the Candidate Version and Gate verdict, then verify the Champion route
  still resolves to the original Version.
- **7. Deploy** — Approve both Gate-passing Candidates. Verify account A's
  Candidate stays in service. Stop only account B's disposable Docker
  Candidate during cutover and verify its original Champion returns.
- **8. Report** — Open the owning session's `replay-report` and capture the
  downloads from `report-export-json` and `report-export-csv`. Verify
  the contents match that session and the other account cannot read or export
  the report by UUID.

Run the read-only cascade audit separately with
`python scripts/acceptance/cascade_check.py --project <uuid> --tenant <T-uuid> --id <child-uuid>`.
Pass every known child UUID with a separate `--id`. The audit reports matching
Postgres table counts, MinIO prefix counts, local image tags, and runtime
container names. A store that cannot be read is a failure. UUID matches
may include retained audit or staging records, which the report lists for review.
Detached, unexpired staging receipts within the upload cleanup window appear
as temporary records. Expired receipts and any matching objects still fail the audit.
