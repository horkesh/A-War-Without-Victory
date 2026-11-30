## 2026-11-30 — B5-9a: the mutable `political_leaders` state is retired (hash-moving, behaviour-neutral)

Authority: orchestrator rulings §5 (retire into the sweep), §134.2a and §142.4 (shared behaviour-neutral pair with F1i-1/2 and D1-5).

**Why.** `applyPoliticalLeaderData` (`src/sim/political/political_leader_data_loader.ts`) wrote `state.military.political_leaders` at scenario setup. Nothing in `src/` read it. It was untyped on `MilitaryState` and unvalidated. `political_leader_data` (the profiles) stays.

**Change.**
- The write and its now-unused `buildInitialLeaderState` are removed.
- The startup snapshot `data/derived/startup/apr_1992_initial_save.json` is rebuilt (`npm run desktop:startup-snapshot:build`). Only the `political_leaders` block leaves, so live still equals headless.
- `tests/tg_schema_freeze.test.ts` drops the key from the military key-set literal.
- An old save that carries the key keeps it, unread, until THE RETIRED-FIELD SWEEP (schema 45) strips it.

**Tests (written first; `tests/b2_political_leader_data.test.ts` T3, T7b, T13; 3 red before, all 14 green after).** The snapshot contract tests pass (5 files, 44 tests).

**Measured:** passed in the shared pair (§142.4); the numbers are in `2026-11-30-retire-enclave-integrity.md`.
