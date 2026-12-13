# Frontend code architecture

## Dependency direction

```text
main.tsx -> app -> features -> shared
                 app -> shared
```

- `app/` assembles the router, providers, layouts, theme, i18n registration, and global styles.
- `features/<domain>/` owns pages, components, server-state hooks, typed APIs and DTOs, query keys, i18n, and domain helpers.
- Every module in `shared/` stays independent of `features/` and `app/`. Shared HTTP, UI, utilities, hooks, and types serve callers across domains.
- A feature can reuse another feature's component or hook. Compose feature pages in the app router or within the owning feature.
- Feature and shared API modules stay independent of components, pages, and UI hooks. Pages coordinate route state and call feature hooks or APIs for server operations.
- Use `@/` across directories and `./` within a directory. The source roots are `app/`, `assets/`, `features/`, `shared/`, and `main.tsx`.

## Server state

Declare key arrays in the owning feature's `queryKeys.ts`. Import the canonical factory by its original name for queries, invalidation, and direct cache access. When multiple features need the same Project or Version state, reuse `projectQueryKeys` or `evolutionQueryKeys` and the owner's hooks or query options. See [API and server state](api-and-server-state.md).

## Enforcement

`pnpm lint` checks import boundaries and query-key use in production source. `pnpm test:quality` verifies lint rule fixtures and the module graph, including type imports, literal dynamic imports, and re-exports. It reports source modules unreachable from the Web entry point, module cycles, new two-way feature dependencies, and redundant query-key definitions. The test records existing two-way feature pairs. Remove an exception when either dependency direction is resolved. [ESLint rules](../../../../web/eslint/architecture.js), [architecture tests](../../../../web/test/quality/architecture.test.ts)
