@AGENTS.md

# Project conventions

## Commands (run from `api/`)

  - `npm run start:dev` — API on :3000
  - `npm test` / `npm run test:e2e` — Vitest (unit beside code as `*.spec.ts`, e2e in `test/`)
  - `npm run db:generate -- --name <snake_case>` → review SQL → `npm run db:migrate`
  - `npx drizzle-kit check` — schema vs migrations drift

## Architecture

  - Module per domain: `src/<domain>/` with `*.schema.ts` (Drizzle table),
    `*.schemas.ts` (zod request schemas), service, controller.
  - Services return `null` / `boolean` for "not found", never throw HTTP exceptions:
    the same service will be called by the LLM agent and MCP server, where HTTP means
    nothing. Controllers map `null` → 404 and PG errors → HTTP
    (`src/database/pg-errors.ts`, e.g. `23505` → 409).
  - Validation: zod schemas via `@Body({ schema })` / `@Query({ schema })` /
    `@Param('id', { schema })`. Query params are strings → use `z.coerce`.
  - DB is injected as `@Inject(DRIZZLE) db: NodePgDatabase`.

## Rules

  - Never edit an applied migration in `drizzle/`: fix with a new migration,
    because applied migrations already ran on other databases.
  - Invariants go into the DB as CHECK/UNIQUE constraints, not only zod:
    zod guards HTTP only; imports, scripts and agents write past it.
    Name constraints `<table>_<column>_<rule>` (names are schema-global).
  - Money is integer cents (`priceCents`), never floats.
  - Types used in decorated signatures must be `import type`
    (`isolatedModules` + `emitDecoratorMetadata` → TS1272 otherwise).
  - Never change DI imports (classes injected via constructor) to `import type`:
    Nest resolves them from decorator metadata at runtime; `tsc` won't complain,
    but the app fails with "Nest can't resolve dependencies".
  - ESM: relative imports end in `.js`; mocks are `vi.fn()`, not `jest.fn()`.
  - Pagination is keyset (`after` = last id, fetch `limit + 1`), not OFFSET.

## Tests

  - Unit tests mock the Drizzle chain (`mockReturnThis`, last call resolves rows);
    see `src/products/products.service.spec.ts`. They check JS logic only —
    SQL correctness belongs to e2e against real Postgres.
  - A new test must fail when the code under test is broken: break it once
    and confirm. Empty `it()` blocks pass silently.