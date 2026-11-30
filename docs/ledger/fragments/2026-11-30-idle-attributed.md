## 2026-11-30 — IDLE_ATTRIBUTED in the engine-health gate, and turn windows for G1 standing entries (hash-neutral, tools only)

Authority: orchestrator ruling §126, applying §117 B4/B5 (Fable consult 17 appendix A) and §125. The §6 G1 sitting (§125.3, unanimous 5/5) is recorded in AWWV-coordination `evidence/laneb_s51_20261130/laneb_s51_g1_s6_ruling.md`.

**Why.** §117 B4 lets a PR's idle reading exclude op-weeks that are defect-bought on main, op by op (§125.1). But CI's required `engine-health-188w` job checked the raw `idle_execution_op_weeks` against the ceiling, so a ruled B4 reading could never pass CI.

**Change.**
- **`tools/lib/idle_attributed.cjs` (new):** the dated `IDLE_ATTRIBUTED` list, shaped like EXPECTED_RED: `{ op, mode, weeks, ruling, pr, mechanism, recorded }`, with an optional `corps`.
  - `splitIdleAttributed` subtracts only op-weeks that match exactly on the run's own path (operation name, mode and week, plus corps when the entry names one).
  - An entry with no matching week is reported unused, and §89 deletes it.
  - The list lands EMPTY. The PR whose weeks a ruling attributes adds its own entry.
- **`tools/engine_health_gate.cjs`:** the `idle_execution_ops` check is on the NET.
  - It prints raw, ATTRIBUTED (never green) and net, and lists each attributed, unused or partial entry.
  - It reads the decision mode from the save's `meta.decision_mode` and the rows from `weekly_report.jsonl`'s `operation_diagnostics[].idle_execution_week`, the same rows the engine counts.
- **`tools/lib/farz_objective_gate.cjs`:** a G1 entry may carry `window: [lo, hi]` and `corps`.
  - A capture of the same cell inside the window, by that corps, matches. The cell and mode stay exact.
  - A malformed window, or a turn outside its own window, throws.

**Tests.** `tests/idle_attributed_contract.test.ts` (new):
- an exact match subtracts;
- a non-match subtracts nothing and is flagged unused;
- a partial match subtracts only its weeks;
- the net fails at 41 and passes at 40;
- malformed entries are rejected;
- the gate wiring is source-scanned.

`tests/g1_expected_red_contract.test.ts` adds a window-and-corps case.

**Measured.** No `src/` change. With the empty list, the gate reads main's ir3 run unchanged (36 <= 40, PASS) and MULTI-AXIS A's mxa3 unchanged (43, FAIL). CI's 188w must end on main's `1da9fe245aeeb13b`.
