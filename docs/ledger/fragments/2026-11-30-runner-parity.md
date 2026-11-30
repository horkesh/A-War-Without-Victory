## 2026-11-30 — RUNNER-PARITY: the scenario runner equals the desktop game by construction (hash-moving)

Authority: orchestrator rulings §135 and §136. The trace is in AWWV-coordination `evidence/laneb_s54_20261130/rowb_split_trace.md`. Seats (read-only): systems-programmer and scenario-harness-engineer.

**Why.** Owner rules: a hands-off live game equals the headless sim, and LIVE calibration is the target. The game the player plays (`desktop_sim.advanceTurn` from the startup snapshot) is the reference; the scenario runner is the calibration instrument.
- Saving every turn on both paths (main c424f72e0 plus row B), the two agree at t0 and split at **t1 in both modes**: displacement, faction exhaustion, recruitment, militia pools and formations.
- The split was pre-existing on main. rs2 matched its pair on control at the four checkpoints, but the final saves differed in thousands of leaves.
- Two writes that only the runner made explain all of it. A runner copy without them equalled the desktop path at 0 differing leaves for t1-t110, historical and emergent.

**Change.**
- **A, harness-only pressure removed from the calibrated line.** `use_harness_bots` is dropped from `apr1992_definitive_188w.json` and `apr1992_definitive_188w_dayton_close.json`. The desktop-default 52w sister (`apr1992_definitive_52w.json`) drops it as well, which keeps `scenario_sister_parity` (52w ⊆ 188w) true. That line has no baseline pins. The local emergent twin drops it too: it is the historical scenario plus `decision_mode`.
  - The flag made `scenario_loader.ts` inject a Phase H `baseline_ops` action every week. The runner then added exhaustion and displacement for it after each turn, which the game never does.
  - The code and its opt-in stay for the sensitivity tools. Nothing is ported into the game.
- **B, a defect fixed (`src/scenario/scenario_runner.ts`).** `oobCreated` now has one owner: `buildScenarioStartupState` returns it, and a fresh run's weekly loop reads it. A resume still reads the save.
  - Before, the loop re-derived a local flag from scenario fields, which is false for `recruitment_mode: player_choice` although setup had already run `createOobFormations`.
  - So it ran AGAIN after week 1: recruitment was re-initialised, bot recruitment re-ran (4 extra HVO brigades) and brigades were re-spread.

- **C, the runner's second staff pass removed (rulings §139).** After each turn the runner called `autoResolveOpportunityProposalReviews` and `applyBotOpportunityDecisions(state, turn, null)`. The game never does: the pipeline's `apply-bot-opportunity-decisions` step is its only staff pass.
  - On the first pair (rp1), in emer at t178, the extra pass approved Operation Jajce Recovery, which the pipeline had left pending. Hist never triggered it.
  - The helpers keep their unit tests.
- **D, declared report-only (§139).** After the last turn the runner still recomputes `war_front_edges_osid` and seals final sector truth into `final_save.json`, for the validators. It never feeds a turn. The full-save bar compares the runner's in-loop t188 save with the desktop's.

**Tests.**
- New: `tests/runner_desktop_turn_parity.test.ts`.
  - The runner from t0 against `advanceTurn` from the startup snapshot, for 3 turns, historical and emergent: the canonical saves are byte-identical every turn.
  - Recruitment is initialised once (setup's `createOobFormations` is the only one).
  - The definitive scenario carries no `baseline_ops`.
  - The runner's source names neither opportunity helper. A 3-turn byte check cannot reach t178, so (C) is pinned at the source.
  - It was red before the change (3 of 3) and is green after.
- Updated: `tests/desktop_midrun_execution_contract.test.ts` and `tests/desktop_calibration_compare.test.ts`, which pinned the old flag.
- The startup snapshot is unchanged (`desktop:startup-snapshot:check`).

**Measured (rulings §137, §139).** The pair rp2 ran on main c424f72e0.
- **Hashes:** hist `b5044d83bb956540`, emer `8eb93392b3191af3`.
- **Full-save bar:** the runner's in-loop t188 save equals main's desktop hands-off t188 save at 0 leaves, in both modes. (D) is 18 leaves in hist and 0 in emer.
- **Engine gates:** consistency PASS and strict health exit 0, in both modes. Battles 483 / 472 and non-repeat 392 / 380, identical to main.
- **Calibration:** checkpoints 688/685/680/655 hist and 688/685/681/656 emer. Idle net 35 / 34.
- **B4's counterfactual (§136.3)** is main's desktop run. No cell moves, so the runner-measured calibration stands.
- **Re-pin:** hist `b5044d83bb956540`. The structural fingerprint is unchanged at `3b2222dafc131abd`.
- **Live parity, RBiH a2, with reloads at t20/104/170:** 0 differing in both modes.
