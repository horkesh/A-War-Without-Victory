## 2026-12-02 — The standing arm pair and the eastern scorer move under tools/ (hash-neutral)

- **Rulings:** §172, §173.5b and §173.6; Fable consult 24. Lane B s59.
- **`tools/calibration_arms/standing_arms.cjs`:** the two throwaway arm edits that fire EASTERN-1995-BALANCE:
  - k_rate emer: `REINFORCEMENT_RATE_SUSTAINED` 0.01 → 0.0101;
  - k_bfsd hist: `.reverse()` on the neighbour order in `findNearestFriendlyOsidDestination`.

  It has `list`, `check` and `apply` commands, and refuses any anchor that does not occur exactly once.
- **`tools/calibration_arms/eastern_score.cjs`:** lane C s54's spike scorer (tests T1-T8), unchanged in logic and wrapped as a function.
- **The pair's identity:** with no row applied, from w0 on main `aebd6c257`, k_rate emer lands on `9d0720467f97b433` and k_bfsd hist on `4b1cdcd09977ac74`. Lane B s59 measured this once per arm through this tool.
- **The test:** `tests/calibration_standing_arms.test.ts` checks that each anchor is found once in the current source, that applying an arm changes one line, that the pair is pinned, and that the scorer gives PASS/FAIL on a synthetic pair.
- **No sim code changes.** CI's pins are the proof.
