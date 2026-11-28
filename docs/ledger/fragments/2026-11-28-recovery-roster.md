## 2026-11-28 — RECOVERY-ROSTER: a recovering operation that never executed no longer takes its participants off their own sector's defence roster

Authority: orchestrator ruling §88 (design adopted with both seats' changes, on §82's save-compatibility conditions), §89 (EXPECTED_RED equals what the merge pair fires), §92 (order and bar).

**Defect.** The standing-OG defence roster treated every participant of a recovering operation as committed, even when the operation never executed (planning ended, `political_blocked`, `zero_eligible_axis`). Those brigades stood on their own front but did not count toward its defence.

**Change.**
- `src/state/game_state.ts`: one optional field, `CorpsOperation.execution_started_turn` (`@persistence optional-persisted`).
- `src/sim/combat/tactical_group_lifecycle.ts` (`markOperationExecuting`): stamps it only if absent, from `op.phase_started_turn`; all four execution writers call it right after setting that field to the current turn.
- `src/sim/combat/sector_offensive.ts` (`confirmLaunchedOperationOrders`): deletes a stamp written this turn, before the same-turn demote and the `zero_eligible_axis` end.
- `src/state/validateGameState.ts`: accepted only as a non-negative integer.
- `src/sim/combat/standing_og_defense.ts` (`isStandingOgDefenseBrigadeAvailable`): with `planningParticipantsDefend` (own-sector roster only), a recovering operation with no stamp is skipped, as a planning one is. The empty-sector fallback still excludes every participant; movement-side participant sets are unchanged.
- Tests: `tests/standing_og_defense.test.ts` (the Obala 2 case, red on main), `tests/launch_order_confirmation.test.ts` (stamp, deletion, kept on a confirmed launch, round-trip, bad value rejected, resume), `tests/farz_end_reopen.test.ts` (kept across reopen, backfilled on an old save), `tests/strict_null_inventory_progress.test.ts` (627 -> 628, sim 381 -> 382).

**Save compatibility.** An old save without the field reads as "never executed"; a reopen backfills it. Known limit accepted by §88 with no fallback: an old save loaded while an operation is executing has no stamp, so when it ends its participants count as never-executed for one recovery.

**Measured (merge pair rr2 on f4d68a1d1, main 5971f4ca6; main's reference run reproduced its pins).** hist `533f85e1030bab74`, emer `a1172a0ddf37ff0c` (main `d22556e5a6b57cf7` / `53ecb8ac9a8a21cb`).
- `verify_checkpoints` output identical to main in both modes: G1 and G2 pass; hist G3 RED-EXPECTED on Gornja Bočinja only (FARZ-NEVER-LAUNCHES, §83/§89), as on main; emer G3 and the tripwire within bounds. No new red, so no §50 cross-over.
- Strict health, consistency and Washington pass in both modes; idle 31 / 30, as main. Battles 459 / 466, the same as main (2.44 / 2.48 per week; floor 2.35).
- First differences: hist t179 Operation Sana at Gornja Suvaja (power ratio 1.24 -> 1.14), emer t139 the 2nd Corps probe at Boljanić (1.26 -> 1.08); same defenders and outcomes.
- t173 receipt: emer, the 15th Bihać is in Operacija Grab (recovery, `political_blocked`, no stamp) and stays on its own sector `vrs_2nd_krajina:0` line roster; hist, it is in no operation, on `vrs_2nd_krajina:1`'s line roster.
- Stage-2 live parity on 9299bf301 (hands-off RBiH, autonomy 2, save and reload at t103 and t165): the full save EQUAL outside the live-only allowlist (0 paths) in both modes, 0 differing cells at all four checkpoints.
- Re-pin: `apr1992_188w` hist hashes from rr2. The 40w structural fingerprint is unchanged.
- Full vitest suite (balanced) on 9299bf301: 1,773 files passed, 4 skipped; 18,813 tests passed, 33 skipped; exit 0.
