## 2026-11-30 — S2: the scenario runner's in-sim peace branch is retired (hash-neutral)

Authority: orchestrator rulings §1 (retirement order S4, S2, SD2, SWEEP), §134.2a (lane A owns the retirements) and §142.6 (S2 waits for RUNNER-PARITY, which is on main).

**Why.** Every scenario starts in war: the loader refuses `start_lifecycle_phase: "peace"` (`scenario_loader.ts`), and the only writes to `meta.phase` set `'war'`. The runner still had a `phase === 'peace'` branch that ran `runOneTurn` and then created OOB formations a second time. It could run only on a pre-v40 save that still holds phase `'peace'`. The desktop game refuses to advance such a save (`desktop_sim.advanceTurn`: "Unknown phase"), so the runner played on where the game stops (§136: the runner equals the game).

**Change.** `scenario_runner.ts` throws `Unknown phase: <phase>` for any phase other than `'war'`, as the desktop game does, and runs the war turn unconditionally. The `runOneTurn` import goes. Not in this change: `PhaseName` `'peace'`, `validateGameState`'s known phases, `meta.peace_scheduled_*` and the UI's phase-0 views of an old peace save. Saves still carry these, so they go with THE SWEEP's migration (schema 45).

**Tests (written first, 2 red before the code):** `tests/runner_peace_phase_retired.test.ts`. The runner source holds no peace-phase turn path, and a peace-phase save (the April 1992 startup snapshot with `meta.phase = 'peace'`) is refused with `Unknown phase: peace`. `tests/runner_desktop_turn_parity.test.ts` still passes (3 turns, both modes, byte-identical).

**Measured.** The branch never ran on a war-start scenario, so no hash moves; CI's Baseline Pins is the byte proof.
