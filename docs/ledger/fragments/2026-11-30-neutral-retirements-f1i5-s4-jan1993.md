## 2026-11-30 — Freeze backlog, lane A: F1i-5, S4 and the jan1993 start data are retired (hash-neutral)

Authority: orchestrator rulings §1, §6 and §134.2 (a) and (b). Working list: AWWV-coordination `evidence/orchestrator_20261130/freeze_reconciliation.md`.

**F1i-5 (`src/state/patron_pressure.ts`).** The IVP Sarajevo siege visibility no longer multiplies by 0.7 while `sarajevo_tunnel_operational` is set.
- Nothing in `src/` or `data/` writes that flag (`tools/hooks/whowrites.mjs`: no production writer), so the branch never ran on a new game.
- Wiring it to `isTunnelActive()` was refused (§134.2b): that would switch on an unmeasured effect before the freeze.
- The flag stays an optional save field, read by the lifeline path (behind `ENABLE_SARAJEVO_LIFELINE`) and the UI. The Systems Manual note is corrected.

**S4 (`src/sim/turn_phases/early_war_phases.ts`).** The steps `minority-militia-decay`, `early-war-bot-posture` and `minority-erosion` are retired with their modules (`minority_militia_decay.ts`, `bot_early_war.ts`, `minority_erosion.ts`), their report types and their unit tests.
- `turn_pipeline.ts` runs only the six bottom-up steps of `earlyWarPhases`, and only under `recruitment_mode === 'bottom_up'`, which no shipped scenario sets. None of the three is among the six, so they never ran.
- PLAYER_TURN_GUIDE and PIPELINE_ENTRYPOINTS drop the three rows.
- Not in this change: the `bottom_up` path itself and its canon lines (inventory S4-canon). The other `earlyWarPhases` steps outside the bottom-up six are equally unreached; they are registered, not retired here.

**jan1993 (§1: one start at 1.0).** Removed `data/scenarios/jan1993_start.json`, `data/scenarios/jan_93/control.json`, `tools/generate_jan93_scenario_full.ts` and `tools/generate_control_json.ts`.
- The caller check (src, tests, tools, scripts, data) found no reader except the two generators. `data/derived/A1_viewer.html` fetches `jan_93/control.json` behind an `r.ok` guard, so it degrades to nothing; protected data is left untouched.
- `generate_control_json.ts` wrote only to `jan_93/control.json` (it ignored the arguments SCENARIO_PAINTER_TOOL.md describes). The painter doc now says so.
- The provenance pins under `docs/provenance/` are a historical record and stay.
- Registered, not built: `tools/formation/enrich_historical_oob.js` would recreate `jan1993_start.json` and rewrites the protected `oob_brigades.json`.

**Tests (`tests/freeze_backlog_neutral_retirements.test.ts`, written first, 4 red before the change, 4 green after):**
- the visibility is identical with the flag true, false or absent;
- the three steps are not registered;
- the three modules are gone;
- the four jan1993 files are gone.

**Measured.** tsc 0; the touched test files pass (9 files, 173 tests). The byte-identity proof is CI's Baseline Pins job: the eight apr1992 188w artifact hashes must equal main's manifest.
