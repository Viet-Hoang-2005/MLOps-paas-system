# Web task routing

Resolve the route in [AppRouter](../../../../web/src/app/router/AppRouter.tsx) and check ProjectRouteBoundary. Start at the owning page, follow its hook to API and DTO, then inspect the canonical query key and invalidation after mutation. See [API state](api-and-server-state.md) and [architecture](code-architecture.md).

| Feature under [features](../../../../web/src/features/) | Trace |
|---|---|
| projects, overview | Project metadata and Preview, active deployment, logs and prediction |
| deployments, evolution | Build console, registration, Run Deployment and Version history |
| monitoring | Drift setup, reference, run and report |
| training | Workspace Editor, autosave, variables, immutable Job and assignment |
| ct | ContinuousTrainingPage, Setup, Datasets, revisions, Replay, Matrix, Automation and Candidate |
| experiments, admin | Reports, benchmark, resilience run and restricted user management |
| auth, settings, api-keys, notifications | Session, profile, credentials and notices |

- Compare Overview Stop with Run Deployment Stop. Overview Deploy should navigate to the console. Trace active state, selected Build and pending actions before changing disabled conditions.
- [Prediction hook](../../../../web/src/features/overview/hooks/useModelPrediction.ts) owns row requests. Test label mapping, unlabeled rows, failed requests and successful labeled predictions. Accuracy uses the last group as denominator. Keep failures visible separately.
- [CT](../../../../web/src/features/ct/) uses pages, components, hooks, api, lib, types, queryKeys and i18n. For session controls inspect command responses and polling, including expired access and project changes. Verify server permissions before interpreting disabled Web controls.
- From web use `pnpm test:run` with a targeted file, then `pnpm lint`, `pnpm test:quality` and `pnpm build` as applicable. Check [scripts](../../../../web/package.json) for coverage and Playwright.
