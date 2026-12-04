## 2026-12-04 — R8 harness: map probes hit-test their click point; Command Authority levers honour the G1 gate (tools-only, hash-neutral)

Lane B s84; evidence: `AWWV-coordination/evidence/laneb_s84_20261204/run1_blocker.md`. The orchestrator ruled that both fixes are harness-only, that the package stays, and that the first run 1 attempt counts as harness-blocked, not a product attempt.

### 1. Directional map probes
- **Why:** R8 run 1 (RBiH 24, a2, package a85a96231) stopped at turn 0. The fixed south-west probe point (0.28w × 0.72h) landed on the "Map counters" legend, and Playwright reported that `<span>Strength / morale</span>` "intercepts pointer events". The legend is a deliberate overlay.
- **The change:** `tools/ui/paradox_local_qa.cjs`.
  - Each directional probe keeps its preferred fraction and gets its own quadrant (center: the middle 40%).
  - Just before the click, `resolveUncoveredDirectionalPoint` hit-tests the candidates from `directionalProbeCandidates` (a 2% grid in the quadrant, sorted by distance, with a fixed tie-break) using `elementFromPoint`. It clicks the first point whose topmost element is the map or inside it, the receiver test Playwright applies.
  - The chosen point is logged (`[map-probe]`, a `harness_note` event and the snapshot's `mapClick`).
  - The harness fails ("Map unclickable") only if the whole quadrant is covered.

### 2. Command Authority levers vs the G1 gate (#756)
- **Why:** since G1 (2026-11-16), the President's gestures (visit the front, address the nation, decorate a unit) are unavailable before their event's `turn_min` (week 84), and Issue is disabled. The turn-0 lever exercise still required a spend, so no `--strategic` packaged run could pass on a package built since then. The product is correct.
- **The change:**
  - Each lever reads its own read-only availability IPC (`getFrontVisitAvailability`, `getAddressNationAvailability`, `getDecorateUnitAvailability`).
  - A lever passes (`commandAuthorityLeverResultOk`) either when it is issued, spends more than 0 and its leadership event is answered, or, when the reason is `not_yet_available`, when the dated gate held: Issue disabled, 0 spent, no event staged, and `availableFromTurn > currentTurn`. The evidence records `gated` with `availableFromTurn`.
  - **The opened side:** the turn-0 exercise records the opening turn (`g1OpeningTurnFromLeverResults`). At the first checkpoint tour at or after that turn (turn 104 in the 188-turn campaigns), `playTurns` runs the levers again with `requireIssued`, so the gated branch fails there. A run that passes the opening turn without that proof fails. The proof is in `playtest.openedGateLeverProof`.

### Tests and package
- **Tests:** `tests/paradox_local_qa_harness.test.ts` covers candidate order and quadrant bounds, the clear, stepped and fully covered cases, the gated and issued pass rules, the opening-turn read, and the opened-gate wiring.
- **Package bytes untouched:** `tools/` is not in `package.json` `build.files`. The r8-final-20261204 `app.asar` (5,745 entries) has no `tools/` entry.
- **No sim code changes.** CI's Baseline pins are the proof: hist `a0eb0cc6afa217b0`, emer `8fbae11e973f14f2`, KR `cb7a26ef2aa6fea0`, KB `82887211a9f52ef2`.
