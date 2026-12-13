# Application contracts

- Keep the v2 ride schema contract in `src/lib/ride-schema.ts`, based on the checked-in v2 migration, and reuse the generated client's session through `ride-data.ts`; this avoids editing Cloud-managed files while typing the existing v2 queries.
- Resolve Deno-only module specifiers to their matching installed packages for frontend test typechecking; production edge-function imports remain unchanged.