## 2026-12-04 — R8 harness: directional map probes hit-test their click point (tools-only, hash-neutral)

- **Why:** R8 run 1 (RBiH 24, a2, package a85a96231) stopped at turn 0. The harness's fixed south-west map probe point (0.28w × 0.72h) landed on the "Map counters" legend, and Playwright reported that `<span>Strength / morale</span>` "intercepts pointer events". The legend is a deliberate overlay. The orchestrator ruled that the fix is harness-only and the package stays (lane B s84; evidence `AWWV-coordination/evidence/laneb_s84_20261204/run1_blocker.md`).
- **The change:** `tools/ui/paradox_local_qa.cjs`.
  - Each directional probe keeps its preferred fraction and gets its own quadrant (center: the middle 40%).
  - Just before each click, `resolveUncoveredDirectionalPoint` hit-tests candidate points with `elementFromPoint`. The candidates come from `directionalProbeCandidates`, on a 2% grid inside the quadrant, sorted by distance from the preferred point with a fixed tie-break.
  - It clicks the first point whose topmost element is the map or inside it, the same receiver test Playwright applies.
  - The chosen point, whether it moved, and the element that covered the preferred point are logged as `[map-probe]` and kept in a `harness_note` event and in the snapshot's `mapClick`.
  - The harness fails ("Map unclickable") only if no point in the quadrant reaches the map.
- **The test:** `tests/paradox_local_qa_harness.test.ts`.
  - Candidate order is deterministic and stays inside the quadrant.
  - A clear point is used as-is.
  - A legend-covered point steps to the nearest uncovered point in the same quadrant.
  - A fully covered quadrant fails.
- **Package bytes untouched:** `tools/` is not in `package.json` `build.files`. The r8-final-20261204 `app.asar` (5,745 entries) has no `tools/` entry.
- **No sim code changes.** CI's Baseline pins are the proof: hist `a0eb0cc6afa217b0`, emer `8fbae11e973f14f2`, KR `cb7a26ef2aa6fea0`, KB `82887211a9f52ef2`.
