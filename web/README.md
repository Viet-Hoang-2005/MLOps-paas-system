# MLlife frontend

The MLlife frontend is a React 19, TypeScript, Vite, and Tailwind CSS v4 application for the MLOps PaaS control plane. It follows a feature-oriented architecture and keeps backend lifecycle state in React Query.

## Local development

Requirements

- Node.js 22, matching CI
- pnpm
- A running Control Plane API (the default local URL is configured through Vite environment variables)

```bash
pnpm install
pnpm dev
```

Run these checks from `web/` when changing frontend code.

```bash
pnpm lint
pnpm test:quality
pnpm build
```

`pnpm lint` runs ESLint, including the import and query-key rules. `pnpm test:quality` runs the architecture tests, ESLint rule fixtures, i18n checks, and design-token checks. CI runs lint and build separately and includes the quality suite in `pnpm test:coverage`. Use `pnpm test:run` for the full Vitest suite or `pnpm test:e2e` for Playwright. [CI workflow](../.github/workflows/ci.yml)

Deployment history provides Re-build and Delete actions. Re-build creates a new
attempt from the current Preview or original training output; Delete asynchronously
cleans unregistered builds and their images. The deployment eligibility tests cover Build registration, deployability, and matching an attempt to its Build. [Deployment eligibility tests](src/features/deployments/deploymentEligibility.test.ts)

Deployment has two pages: `/dashboard/deployment/build/new?projectId=<uuid>`
selects Preview/Training, builds, and explicitly registers the immutable snapshot.
The Build URL also keeps `source/jobId` or `buildId` to restore selection/logs.
Registration polling continues until the API confirms `registered` and `version_id`,
then opens `/dashboard/deployment/run/<projectId>/<buildId>` without deploying.
Run's Terminal Deploy button creates the deployment; `?deploymentId=<uuid>` restores
its status/logs on reload. Version selection changes the Build in the route.
Evolution and registered history actions only open Run, never start a deployment.
Run refuses unregistered/deleting builds and mismatched project/version/attempt IDs.

Local Overview metrics use Docker SDK CPU/RAM snapshots and a short-lived shared gateway counter for RPS. Polling runs every 5 seconds while foregrounded; at most 60 samples/5 minutes are held in page memory, not localStorage or a history database. Leaving, refreshing or changing the Running deployment resets the window. Production retains Prometheus history mode.

API Health is separate from Deployment lifecycle: `succeeded` completes a deploy,
while ongoing health is `healthy/unhealthy/unknown`. Overview polls saved observations,
not the runtime directly. Stale observations (>45 seconds) or Control Plane read
errors show unknown without removing Running.

## Source architecture

```text
src/
  main.tsx   application entry point
  app/       router, providers, layouts, theme, i18n, and global styles
  assets/    static brand and product assets
  features/  domain APIs, pages, components, hooks, types, and query keys
  shared/    HTTP/error foundation, shared types, utilities, and UI primitives
```

The dependency direction is `main.tsx → app → features → shared`. The app router composes lazy-loaded feature pages. Within a feature, pages coordinate routes and sections, hooks own server state, and API modules own typed transport.

| Rule | Check |
| --- | --- |
| Every module in `shared/` stays independent of `features/` and `app/`. | ESLint and architecture tests |
| A feature uses components or hooks to collaborate with another feature. Its pages are composed by the app router or its own feature. | ESLint and architecture tests |
| API modules stay independent of components, pages, and UI hooks. Pages use feature APIs or hooks for transport. | ESLint and architecture tests |
| Query consumers reuse the owning feature's exports from `features/<domain>/queryKeys.ts`. Keep key arrays inside the factory and use its canonical name. | ESLint and architecture tests |
| Production TypeScript modules are reachable from the Web entry point. Module cycles and new two-way feature dependencies fail the graph checks. | Architecture tests |

Use `@/` across directories and `./` within a directory. Keep legacy source roots out of `src/`. Reuse `projectQueryKeys` and `evolutionQueryKeys` for Project and Version caches across features. When a recorded two-way dependency is resolved, remove its exception from the architecture test.

Read the [Frontend skill](../.agents/skills/mlops-paas-frontend/SKILL.md) for ownership, cache, i18n, and design-system conventions. The [ESLint rules](eslint/architecture.js) and [architecture tests](test/quality/architecture.test.ts) define what the checks enforce.

## UI conventions

- Use shared primitives before creating page-local buttons, dialogs, cards, tables, badges, loading states, or error states.
- Use semantic tokens instead of color literals in new code.
- Status must include text or an icon; color alone is not sufficient.
- Every interactive control needs a visible `focus-visible` state and a meaningful accessible name.
- Support `light`, `dark`, and `system` themes. Theme preference is persisted locally.
- Copy belongs to its feature i18n namespace. All registered namespaces have English and Vietnamese resources. The Header language dropdown replaces the standalone New model button; project creation remains in Model Project and the model-selector menu.
- Language selection uses `mllife.language` in localStorage, then the first supported browser language, then English. Switching updates UI and HTML `lang` without navigation, reload or clearing forms. Dates/numbers use `vi-VN`/`en-US`; browser timezone stays unchanged. Backend messages, logs, code, CSV, names and UUIDs are not translated.
- The i18n quality tests check resource parity, interpolation, plurals, and hardcoded UI strings. App i18n tests cover locale selection and persistence. [i18n quality tests](test/quality/i18n.test.ts), [app i18n tests](src/app/i18n/i18n.test.ts)

## Manual verification checklist

- Login, signup, OAuth, password recovery, and session refresh
- Header preserves a main section, but choosing a project from detail/create/account pages goes to its Overview; dirty forms confirm exit
- New/Edit Preview, immutable source/reference snapshots, explicit Build → Register → Deploy, prediction and runtime logs
- Training create, list, detail polling, cancel, retry, register, artifacts, and deployment
- Evolution snapshot comparison/lineage, Running badge and confirmed deploy; deployment failure keeps the old Running version
- Drift configure, run, runtime logs, report, and delete
- Profile, avatar, password, and the separate API Token feature
- English/Vietnamese on every page, including loading/error/empty states, tables, status badges and confirmation dialogs
- Change language with a dirty form, open modal or polling job; preserve input, route, selected project and progress. Refresh and logout must preserve the preference; blocked storage must not break switching.
- Header language menu on mobile (320 px and up), checked selection, keyboard access, tooltip and HTML `lang`; user content and technical logs remain unchanged
- Light/dark/system at 768 px, 1024 px, and 1440 px
- Keyboard navigation, visible focus, 200% zoom, WCAG AA contrast, and reduced motion

## Environment variables

Use `.env.example` as the source for supported local configuration. Never commit credentials or provider secrets into the frontend; browser-delivered values are public by definition.
