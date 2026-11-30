## 2026-11-30 — DIGIN-EXECUTION-RELEASE: an off-front participant's stale dig_in stands down once its operation is in execution (hash-moving)

Authority: rulings §103, §111.1 (the row), §117 item 5 (ii) (lands on its existing pair dg1, no new pair), Fable consult 17 appendices A and B. Operations seat: SIGN WITH CONDITIONS (`evidence/laneb_s49_20261129/digin_seat.md`).

**Change (`src/sim/combat/brigade_posture.ts`, the `!onFront` branch of `applyPostureCosts` only).** A brigade off the front keeps `dig_in` only while its live operation is still planning. Once the operation is in execution, the stale `dig_in` returns to `defend`, so the operation's own column order can move the brigade. On main, Usjek's column was issued and deleted at the dig_in lockout from t32 to t41, and the operation idled at its objective. The lockout, the front line, the planning release and the authorized-operation release are unchanged. MOVEMENT_AUTHORITY §3b records the hold and the release. No GameState field; save-compatible.

**Pair dg1 (5c3f98f15 = main 33dde2986 + the fix), read under §117's bar.**
- Engine gates (A): non-repeat battles 397 hist / 396 emer, against the floor of 354 / 353; consistency 0 / 0. The war first differs at week 35 (Usjek's column moves from t33).
  - Resume: DIGIN's code continued from its own W104 save reaches w110 on `deb1e040ee2e508b`, the straight run's hash.
- Score nets (B): jan1993 / apr1994 / apr1995 / oct1995 read 690 / 693 / 692 / 656 hist and 690 / 693 / 692 / 655 emer (main 693 / 689 / 687 / 652 and 656). Idle is 38 hist and 39 emer. All are inside 688 / 683 / 679 / 636 and 40.
- **Defect-bought cells (§117 B4, recorded for the calibration pass).** jan1993 is −3 against main. On main, the stalled Usjek op sits in execution in weeks 32-43, and the per-faction multi-axis penalty puts every RBiH defender at 0.9 (Fable 17 item 1).
  - `donji_vakuf:korenici` and `donji_vakuf:jemanlici`: main's Operacija Donji Vakuf takes them at t37 and t38. Korenići wins at 1.55 against 1.50. On dg1, Usjek succeeds and ends at week 36, so the same attack reads 1.40 (1.55 × 0.9 removed), and the op stalls before Jemanlići.
  - `trnovo:delijas`: a working Usjek takes it at week 35.
  - Idle by op moves the same way, one cause counted once: Usjek 3 → 1, while the burnt-out Donji Vakuf op sits 0 → 3.
- Cell guard (C): G4 fires in both modes at t109, `op:maglaj:donja_bocinja_2`, by the 327th in Operacija Svjetlost (t108).
  - §50 4b's cross-over replays it on main's code. Main continued from DIGIN's W104 and W39 saves reaches w110 on `deb1e040ee2e508b`, the PR's own hash, with the same fall.
  - It lands as a dated RED-EXPECTED entry, hist and emer (`tools/lib/farz_objective_gate.cjs`). It prints RED-EXPECTED, never green, and §89 deletes it when a later pair stops firing it.
- **§103's one-time emer idle release expires with this PR.** The idle ceiling is now §117's 40 for every PR.
- Seat condition (a):
  - Usjek ends `success` at t29-36 (main: `partial`, t29-43).
  - Podgrab has the same single t32 battle in both runs.
  - The 330th's moves from Janjići are identical through t44 (Jelen at t37, then Kačuni) and diverge only after the war splits at t35.

Tests: `tests/digin_execution_release.test.ts`; `tests/p2_ruling_d.test.ts` (header); the three EXPECTED_RED contract suites now read main's one G4 entry per mode.
