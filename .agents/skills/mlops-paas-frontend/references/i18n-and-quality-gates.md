# i18n and quality gates

## Namespaces

`common`, `apiKeys`, `auth`, `projects`, `deployments`, `training`, `evolution`, `monitoring`, `settings`, `notifications`, `overview`, `ct`, `experiments`, `admin`. See the [app registration](../../../../web/src/app/i18n/i18n.ts).

- Feature resources live in `features/<domain>/i18n/{en,vi}.ts`; shared copy lives in `shared/i18n/{en,vi}.ts`. Both locales must register every namespace, with non-empty leaves and matching interpolation variables. Vietnamese plurals use the CLDR other category; English uses one/other.
- Header selects language (instead of standalone New model); persist `mllife.language`, prefer saved choice then browser language then English. Update HTML lang before render/on language change. Never reset routes/forms/polling merely because translation functions change; use Effect Events for translated feedback inside data-loading effects. Use shared locale formatters for visible dates/numbers, never CSV/API/code.
- Use semantic keys, interpolation, and pluralization.
- Translate titles, labels, placeholders, buttons, tables, toasts, dialogs, tooltips, accessibility text, statuses, and frontend validation.
- Do not translate brands, URLs, UUIDs, filenames, API enum values, code samples, runtime logs, or backend error detail.
- Status maps store enum/key values and translate at render time.
- Technical literal exceptions require a narrow `i18n-ignore` explanation.

## Gates

`pnpm lint` runs ESLint including the import-boundary and query-key rules. `pnpm test:quality` runs the architecture graph checks and ESLint rule fixtures, plus the i18n and design-token checks. `pnpm build` performs TypeScript/Vite production validation. Preserve lazy Monaco and tooling chunks.

`pnpm test:run` runs all unit, router, and feature tests. `pnpm test:coverage` runs
tests with V8 coverage generation and reports terminal/LCOV results. The CI pipeline
runs `pnpm test:coverage` and exports JUnit results.
