## 2026-11-30 — MULTI-AXIS-SCOPE pair A: the multi-axis penalty counts per defending corps (hash-moving; BUILT, not yet measured)

Authority: ruling §119.2 (PER CORPS, one faction-blind rule, the commander's definition; no faction-wide fallback, no new field), §117.7, Fable consult 17 register 1. Seats: corps-army-commander (per corps, 75%) and historian (per corps safest as one rule). The notes are `laneb_s50_multiaxis_{corps,historian}_seat.md` in the orchestrator's side-session notes.

**Change (`src/sim/combat/active_offensives_count.ts`).**
- `countActiveOffensivesAgainstCorps` now counts an enemy operation in execution (not a probe, reorganization or strategic_defense) once against each defending corps whose `corps_front_sectors` territory holds one of its CURRENT objectives: each non-complete axis's `objectives[current_objective_index]`, or the flat list's when the operation has no axes.
- An objective outside every sector counts for no corps. Stalled axes still count; excluding them is row B, opened only if pair A shows a stalled-operation artifact.
- Before this change the count was per attacking faction over every listed objective, so a stalled VRS operation near Trnovo put every ARBiH defender at 0.9 and decided the 1992 Donji Vakuf cells (Fable 17 item 1).
- The reader (`combat_math.ts` E-A3) is unchanged and still reads the defender's `corps_id`. The count stays transient (FRESH-COUNT). `corps_front_sectors` is persisted, so a resumed save reads the same partition. No GameState field is added.
- The comment, the docstring and Systems Manual §7.4 now say "per corps".

**Measure:** preview pair A after DIGIN, INTEL-RESET and RESERVE-AS-SPENT (§119.2), read under §117's bar. It is a wide hash-mover, because the 1995 collapse was calibrated on the per-faction count.

Tests: `tests/multi_axis_per_corps.test.ts` (new, 7 tests; 5 red on main 33dde2986). `tests/fresh_count_active_offensives.test.ts`: the fixture gains sectors, and the per-faction expectation becomes per corps.
