## 2026-11-29 — EVENT-ANCHORS + AREA-BANDS: verify_checkpoints scores the Type 2 event anchors and the area-share bands (tool only, hash-neutral)

Authority: orchestrator rulings §61 (ANCHOR-XOR-CHECK re-scoped to a tool-only EVENT-ANCHORS SHAPE row, form (a)) and §63 (AREA-BANDS as a RECORDED row in the same PR, not a merge bar).

**Gap.** The Type 2 event anchors (`HISTORICAL_EVENT_ANCHORS_*`, with `xor_with` alt legs) and the area-share bands (`HISTORICAL_AREA_BANDS_*`) had no runtime scorer: only tests read their shape. The 31/31 anchor contract reads settlement, osid and control-band anchors only.

**Change.**
- `tools/lib/historical_anchor_rows.cjs` (new): reads the anchor and band lists from `src/scenario/historical_anchors.ts` (one source; no copy) and builds both rows.
- `tools/verify_checkpoints.cjs`: prints an EVENT-ANCHORS SHAPE row and an AREA-BANDS RECORDED row. Neither changes the exit code.
  - EVENT-ANCHORS, hands-off historical runs: the primary leg fired by `expected_week_max + tolerance` with no alt leg passes; both legs fired FAILS; the alt leg alone is a red "alt-path pass"; late or unfired FAILS. Emergent and player runs: either leg passes, and both legs firing is noted. Fire turns come from `military.event_last_fired_turn` (turn 1 = the first simulated week).
  - AREA-BANDS: area-weighted settlement control (`osid_areas.json`) replayed from `control_events` at each band's `at_week`; a missing week is reported as a gap. `diagnostic_only` bands are shown as such.
- `src/scenario/historical_anchors.ts` and `tests/scenario_historical_painted_anchors.test.ts`: comments only (the stale "authoritative PASS/FAIL" band note and the "DEFERRED" header now point to the tool row).
- Tests: `tests/verify_checkpoints_event_anchors.test.ts`.

**Measured** on main 309635ea9's pins (run rr2): verify exit codes are unchanged (0/0).
- Hist EVENT-ANCHORS: 21 compared, 20 pass, 1 FAIL: `srebrenica_falls_1995` fires both legs (alt `csq_srebrenica_stalemate_1995` t170, primary t171). That is the pre-fire the held SREB-STALEMATE-PREFIRE PR (#904) fixes. Emer: 21 pass, 1 both-legs noted.
- Hist AREA-BANDS: 12 compared, 6 in, 6 out, 0 gaps; authoritative 1/4 in. The OCT1995 RS Dayton band reads 0.5263 against 0.47-0.51 (OUT), recorded under the calibration hold.
- No engine, runner or state change; no baseline moves.
