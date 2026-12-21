# Session control and delayed feedback

- Trace UI commands through [replay API](../../../../services/control-plane/src/apps/experiments/replay_api.py), [sessions](../../../../services/control-plane/src/apps/experiments/replay_sessions.py) and the scheduled task. Inspect Step versus Auto, cursor, pause/resume, terminal stop and in-flight work. Check the maintenance run separately before promising that pause stops rollout.
- For [dataset replay](../../../../services/control-plane/src/apps/experiments/dataset_replay.py), distinguish simulated observation and label availability from wall time for scheduling, expiry and execution deadlines. Preserve delayed labels across retries and pauses. Compare adjacent windows around the cutoff.
- Check [scoring](../../../../services/control-plane/src/apps/scoring/service.py) and its client against the pinned Version, sample IDs and result contract. A Champion change during a session must not silently redirect pinned scoring.
- Follow session_feedback.build_request and deliver to the Evaluator in session-v1 mode. Check eligible IDs, digest and expiry of the private labels GET, signed /deliver request, feedback return and persistence. Never print the URL, signature, key or labels. Test duplicate delivery, wrong session and premature feedback.

The evaluator releases eligible feedback. Evaluation Gate scores a Candidate for the maintenance pipeline. Diagnose these processes independently.
