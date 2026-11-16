## 2026-11-16 — `meta.peace_war_start_control_path` is stored repo-relative: game state no longer depends on where the repo is checked out

A determinism defect found while proving the army-stance retirement (#757), ruled must-fix by the orchestrator.

**Defect.** For a peace-start scenario, `scenario_runner.ts` wrote `resolveInitControlPath(...)` into `state.meta.peace_war_start_control_path`. That function returns an ABSOLUTE filesystem path. The field is serialized, so the final state hash of `sep1991_to_dayton` differed between two checkouts of the same commit (`…\batch-b\…` against `…\batch-b3\…`). This breaks the CLAUDE.md determinism rule and any byte test that compares runs across machines.

**Change.**
- The runner stores the path repo-relative with forward slashes, through a new `toRepoRelativePath(abs, baseDir)`. For example: `data/source/municipalities_1990_initial_political_controllers_apr1992.json`.
- The single read site, at the peace → war transition, resolves it against `baseDir`.
- Save compatibility: an older save that holds an absolute path still loads and works, because `path.resolve(baseDir, absolute)` returns the absolute path unchanged. No migration and no schema change.
- If the path cannot be made relative (another drive), the absolute path is kept, with forward slashes. This cannot happen for repo data.

**Sweep.** Every artifact of a sep1991 run and an apr1992 188w run was scanned for drive-letter paths. This field was the only one, in sep1991's initial and final saves.

**Proof.**
- `sep1991_to_dayton` at the same commit (3fd6a25ac) in two different checkouts (batch-b-next and batch-b): final hash `dc4bdaa79934cbb4` in both. Before the fix, the two checkouts gave different hashes.
- apr1992 historical 188w: `8c9fbf1d30e8a976`, the main pin (the field is null there); emergent `83f3147499aecc12`, unchanged.
- Against plain main at the same commit, sep1991 differs only in that one meta field.

**Tests.** New `tests/scenario_relative_control_path.test.ts`:
- the same stored string from two checkouts;
- forward slashes and not absolute;
- a legacy absolute value still resolves to itself.

The state and save round-trip tests pass (3 files, 50 tests); tsc 0.

Evidence: `C:/Pyrrhic/AWWV-worktrees/_logs/batch-b-20261116/` (path_*).
