# API and server state

- Axios configuration and error normalization are shared infrastructure.
- Each domain owns its API modules and DTOs.
- React Query hooks own fetching, mutations, invalidation, polling, and retries.
- Define query-key arrays in the owning feature's `queryKeys.ts`. Use the canonical factory for query options, filters, invalidation, and direct cache access. Avoid renamed imports, re-exports, and forwarding aliases.
- Share Project keys from `projects/queryKeys.ts` and Version keys from `evolution/queryKeys.ts` across features. Use the owning feature's hooks and query options for shared reads. Invalidate the same key or its canonical prefix after a mutation.
- Pages must not call Axios or the shared HTTP client directly.
- Prefer PostgreSQL-backed API lifecycle status over Redis log completion guesses.

## Errors

- Normalize nested API error objects before rendering.
- Prefer backend `detail` when present; translate only the frontend fallback.
- Handle validation dictionaries and `non_field_errors` without rendering objects as React children.
- Distinguish transport/network errors, authorization, conflict, and server failure.

## Runtime logs

Production uses signed Loki cursors through existing authorized Control Plane
task APIs; local Docker retains offset-based Redis logs. Poll at two seconds,
bound visible output, drain exit logs after terminal status, and preserve cursors
during outages. `unconfirmed` deployment means callback missing, not successful.

`TerminalViewer` is presentation-only: title, copy action, optional header actions, placeholder, and supplied log content. Pages/hooks own polling, stream cursors, Run/Stop/Retry behavior, and lifecycle callbacks.

## Profile avatar

A profile has one optional avatar. Settings provides upload/crop/replace/remove, without avatar history queries or selection. Header and Settings share settingsQueryKeys.profile(); invalidate that key after successful avatar changes. Keep the previous image and the crop dialog when upload fails. The shared AvatarDialog accepts only current-image presentation/actions, never feature-owned history types.
