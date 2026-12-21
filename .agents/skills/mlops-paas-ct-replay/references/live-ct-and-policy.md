# Live evidence and B4

Trace production predictions through [Consumer](../../mlops-paas-backend/references/consumer.md) and the outbox. Distinguish ordinary Drift Monitor runs from CT-owned evidence. Inspect [tasks](../../../../services/control-plane/src/apps/ct/tasks.py) and [evidence](../../../../services/control-plane/src/apps/ct/evidence.py) for window closure, Version, baseline and linked drift results.

Check [Inbox](../../../../services/control-plane/src/apps/ct/inbox.py), audit selection and available feedback before interpreting quality or CBPE. Live uses real time. Preserve which labels were available at decision time.

Follow [policy](../../../../services/control-plane/src/apps/ct/policy.py) from evidence and budgets to MaintenanceDecision. For a missing retrain, inspect the admission reason, active runs, training reservations and heavy admission lock. At capacity preserve Hold with its reason and evaluate the next eligible window. Test simultaneous projects on PostgreSQL and repeated tasks for the same evidence.
