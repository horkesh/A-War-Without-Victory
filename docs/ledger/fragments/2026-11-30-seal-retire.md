## 2026-11-30 — SEAL-RETIRE: final_save.json is the game's last-turn state (hash-moving, behaviour-neutral)

Authority: orchestrator ruling §144.3 (SEAL-RETIRE opens as a pre-freeze runner item for lane A; §136's principle that the runner equals the game; §139.3's acceptance of the seal as "report truth" withdrawn), proved under §142.4's lighter proof.

**Why.** After its last turn the scenario runner re-derived sector truth for the final save: it recomputed `war_front_edges_osid`, ran a full-geometry `reconcileFinalSectorTruth`, and then `sealFinalSectorTruthFromCurrentSectors`. It wrote that sealed view as `final_save.json`. The desktop game never runs this seal. On row B's rb3 hist it rewrote 339 `corps_front_sectors` leaves and 30 `formations` leaves, and `validate_run_consistency` found two failures on the sealed file that the game's own in-loop t188 save does not have (§144.1).

**Change.** `scenario_runner.ts` drops the final-save reconcile and seal block, with its edge and spatial recompute and the now-unused imports. `final_save.json` is the serialized state the last turn left, and `final_state_hash` hashes it. The per-turn reconcile and seal steps inside the turn pipeline (`war_phase_reconciliation_steps.ts`) are unchanged.

**Tests (written first, 2 red before the code):** `tests/runner_final_save_is_game_state.test.ts`. The final-save block re-derives no sector truth, and a 3-turn run writes `final_save.json` byte-equal to the last turn's state, with `run_summary.final_state_hash` equal to its hash. The runner-seal static contract in `tests/sector_partition_instrumentation.test.ts` is inverted. `tests/scenario_runner_final_seal_contract.test.ts` (which required the seal) is folded into the new file.

**Measured (§142.4), pair on f14537449 (row B), hist and emer, saves at w39/w104/w156/w188:**
- `final_save.json` equals the in-loop t188 save **byte for byte** in both modes. Both equal rb3's in-loop t188 (main's code): hist `e15713330c7fa925` (was `382da53a9406cb83`, the sealed file); emer `c232986de9fe6510`, unchanged (the seal changed nothing in emer).
- Behaviour is equal by construction (the block ran after the last turn): checkpoints 687/686/680/654 hist and 687/685/680/649 emer, as rb3.
- `validate_run_consistency` on `final_save.json`: 0 failures in both modes (the sealed hist file had 2). Strict engine health exit 0 in both modes.

**Re-measured on P2-F3's main (ce520ec09 + #937, branch f07928c92), hist and emer:** `final_save.json` again equals the in-loop t188 save byte for byte, and both equal lane B s55's pf1 in-loop t188.
- **New pins:** hist `3e58388fc292e7c9` (was the sealed `17c68604a0e9767b`); emer `0adef6cb2008e615` (was the sealed `92ae733427bbbb4c`). On this main the seal moved emer too.
- Checkpoints equal pf1's: 688/688/686/655 hist, 688/688/686/657 emer. Consistency 0, strict health 0 in both modes.
- The hist baseline manifest is re-pinned (`final_save.json`, `run_summary.json`, `end_report.md`).

**Follow-ups (HN-PRE-1.0, after THE SWEEP; orchestrator 2026-11-30).** `diagnose:engine-truth` still expects one `FINAL_SEAL kind=final_save` marker. The sector code's `finalSaveGeometryProjection` path is now unreached, because only this block set it; retiring it needs a sector-expert read first.
