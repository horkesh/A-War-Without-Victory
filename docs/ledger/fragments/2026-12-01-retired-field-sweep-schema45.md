## 2026-12-01 — THE RETIRED-FIELD SWEEP: schema 44 -> 45 (hash-moving, behaviour-neutral)

Authority: orchestrator rulings §134.2a (the sweep, last of the engine retirements), §151 (SD2 dead, folded in), §142.4 (the lighter proof). Routing: systems-programmer (save compatibility) and sector-expert (SD2).

**Why.** Retired optional fields stayed in `GameState` "so old saves load". Five were still written into every new save as empty values: `meta.peace_scheduled_*`, `military.pending_convoy_decisions` / `convoy_decision_history`, and SD2's `front_segments` / `front_pressure`. State shape cannot change after 1.0.

**Change.**
- Save migration v45 deletes the retired fields from an old save: military `siege_turn_counters`, `general_supply_reserve`, `heavy_munitions_reserve`, `airdrop_allocation`, `smuggling_allocation`, `smuggling_routes`, `pending_convoy_decisions`, `convoy_decision_history`, `political_leaders`, `front_segments`, `front_pressure`; meta `supply_reserves_enabled`, `peace_scheduled_referendum_turn`, `peace_scheduled_war_start_turn`; political `enclaves`. It refuses a save in the retired peace phase (S2). It is idempotent. The canonical serializer re-runs every migration, so a written save never carries them.
- Types: the fields and their interfaces leave `game_state.ts`. `PhaseName` is `'war'`, and `validateGameState` knows only `war`. SD2's two maps stay OPTIONAL on `MilitaryState` only for the dormant legacy readers and their unit tests (register: LEGACY-FRONT-EDGE-READERS).
- SD2 (§151): the war step `sync-front-segments` is retired (step pin 191 -> 190). `accumulateFrontPressure` writes nothing without a segment map. The direct readers take `?.`. `normalizeFrontPosture` keeps "no segment map: strip every edge-posture assignment" as an explicit, tested rule (§151.2).
- The scenario runner and the warroom mock no longer create the empty maps or the `peace_scheduled_*` nulls. The UI's `?? 'peace'` defaults become `'war'`, so the phase-0 views are unreachable (deleting them is a hash-neutral follow-up).
- `sarajevo_overrides.integrity_floor` is retired (no reader since F1i-1/2; no scenario sets it).
- The startup snapshot is rebuilt: only the schema number and the five empty keys change.

**Tests (written first).** `tests/schema45_retired_field_sweep.test.ts`: the v44 fixture (`tests/fixtures/save_migration/v44_retired_field_sweep.json`) loses every retired field; v45 is idempotent; a peace-phase save is refused; a schema-44 save plays one war turn to exactly the clean save's state; the posture strip. It was 5 red before the change and 7 green after. The tests that pinned the old "kept as-is" behaviour now assert the deletion.

**Measured (pair sw1, ca2b7b249, against s2's h2 = main's pins):** at w39, w104, w156, the in-loop w188 and `final_save`, both modes, exactly 7 leaves differ (`schema_version`, `meta.peace_scheduled_*` x2, `military.front_segments`, `front_pressure`, `pending_convoy_decisions`, `convoy_decision_history`), with 0 outside the stripped set. `final_save` equals the in-loop t188. `verify_checkpoints`, consistency and strict health exit 0. The §135.2 desktop hands-off t188 equals the in-loop t188 at 0 paths, both modes. New pins: hist `8d015355f8ebbedc`, emer `acb352bc946cb6be`; the hist manifest is re-pinned.

**Re-measured on HVO-1993 hv5's main** (98584e7b6, merged in at 53baa3c31; lane C s52, §134.6). Pair sw2 against hv5's own pair, the exact control (hist `47507cbfa0e44982`, emer `676ce10b9af27a1a`):
- At w39, w104, w156, the in-loop w188 and `final_save`, in both modes, the same 7 stripped leaves differ, with 0 outside them.
- `final_save` equals the in-loop t188.
- Verify, consistency, strict health and the Washington guard exit 0 in both modes.
- §135.2: the desktop hands-off t188 equals the in-loop t188 at 0 paths in both modes.
- **Pins: hist `4bf1dc90ac612ebb`, emer `fda453c0e9e5c530`.** The hist manifest is re-pinned; the structural fingerprint is unchanged (`26d410251c7fd879`).
