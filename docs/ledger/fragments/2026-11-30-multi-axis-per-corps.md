## 2026-11-30 — MULTI-AXIS-SCOPE pair A: the multi-axis penalty counts per defending corps (hash-moving)

Authority: ruling §119.2 (PER CORPS, one faction-blind rule, the commander's definition; no faction-wide fallback, no new field), §117.7, Fable consult 17 register 1. Seats: corps-army-commander (per corps, 75%) and historian (per corps safest as one rule). The notes are `laneb_s50_multiaxis_{corps,historian}_seat.md` in the orchestrator's side-session notes.

**Change (`src/sim/combat/active_offensives_count.ts`).**
- `countActiveOffensivesAgainstCorps` now counts an enemy operation in execution (not a probe, reorganization or strategic_defense) once against each defending corps whose `corps_front_sectors` territory holds one of its CURRENT objectives: each non-complete axis's `objectives[current_objective_index]`, or the flat list's when the operation has no axes.
- An objective outside every sector counts for no corps. Stalled axes still count; excluding them is row B, opened only if pair A shows a stalled-operation artifact.
- Before this change the count was per attacking faction over every listed objective, so a stalled VRS operation near Trnovo put every ARBiH defender at 0.9 and decided the 1992 Donji Vakuf cells (Fable 17 item 1).
- The reader (`combat_math.ts` E-A3) is unchanged and still reads the defender's `corps_id`. The count stays transient (FRESH-COUNT). `corps_front_sectors` is persisted, so a resumed save reads the same partition. No GameState field is added.
- The comment, the docstring and Systems Manual §7.4 now say "per corps".

**Measured (§123, §124, §125).** Pair mxa3 on main f8651f9cc:
- **Hashes:** hist `d1f5b4d4e518dd9c`, emer `d5e907c73ffa3101`.
- **A passes:** consistency in both modes, and non-repeat battles 385 / 372.
- **B, checkpoints:** 688/685/680/653 hist and 688/685/681/656 emer, inside the nets.
- **B, idle: 43 / 43, read under B4.** Bosanska Krupa Takeover's 3 burnt-out weeks (w6-8) are DEFECT-BOUGHT on main. Main's decisive w3 battle at 2.57 exists only because four unrelated RS operations put the 5th Corps defender at 0.7; per corps it is 1.92, no capture. Idle without those weeks is 40 / 40.
- **Calibration list:** Krupa Takeover's w3 battle.
- **Stalled-op artifact (§119.2 row B): one marginal example.** At w70, an idle Pracha River is counted against the 1st Corps at Trnovo (2.03 against 1.83 without it).
- **C, hist G1:** Lopare `jablanica_2` at t169 (Magla 2, 2nd Corps) is a §6 STANDING READING (§125.3, unanimous 5/5). Main's code takes it from the PR's W104 and W156 saves; the per-corps count does not buy it (multiplier 1.0 under either rule). It is one historical G1 entry, printed RED-EXPECTED.
- **C, emer:** guard intact.
- The tables are in AWWV-coordination `evidence/laneb_s51_20261130/` (`laneb_s51_mxa3_b4_table.md`, `laneb_s51_g1_s6_ruling.md`).

Tests: `tests/multi_axis_per_corps.test.ts` (new, 7 tests; 5 red on main 33dde2986). `tests/fresh_count_active_offensives.test.ts`: the fixture gains sectors, and the per-faction expectation becomes per corps.
