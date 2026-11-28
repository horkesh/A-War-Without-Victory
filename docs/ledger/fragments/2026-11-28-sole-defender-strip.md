## 2026-11-28 — SOLE-DEFENDER-STRIP: an operation keeps the last brigade on a front cell, and returns only what its draw stripped

Authority: orchestrator rulings §73 (pre-freeze MUST-FIX), §78.3 (build as the seats designed it), §80 (the broad return tripped G1; narrow it), §82 (one optional op-scoped field), §84 (second early-leg release by cross-over; row SELF-MOVE-NO-REFILL).

**Defect.** An opportunity operation drew its roster with no regard for what each brigade was holding, so it could take the last own brigade off an enemy-adjacent own cell and leave that cell empty for the whole operation (measured: Prusac, Donji Vakuf, empty t182-185 on main emer).

**Change.**
- `src/sim/combat/sole_defender_gate.ts` (new leaf): the geometric test (own cell, tactically adjacent to a cell the faction may fight, no other staying own defender) and the return-target helpers.
- `src/sim/combat/operation_opportunities.ts`: the roster draw defers a sole defender whose cell is not the axis staging or approach cell; later roster entries substitute. SOFT: `admitSoleDefendersToFloor` re-admits deferred sole defenders until every counted axis has one participant and the operation reaches its minimum, so no launch is blocked (consult 9). The authored phased-axis handoff brigade is never deferred. At spawn the op records, in the optional `CorpsOperation.drawn_sole_defender_cells`, the cell each sole defender the gate let go was standing on (floor re-admissions and the exempt handoff brigade); keys sorted, omitted when empty.
- `src/sim/combat/sector_offensive.ts` (`issuePostOperationReturnMarches`): at op end only the recorded brigades march back, to the recorded cell if it is still own, enemy-adjacent and vacant, else to the nearest such cell of their own corps sector, else nowhere. Every other brigade takes main's unchanged path. An old save without the field means no return.
- `src/state/game_state.ts` (`@persistence optional-persisted`), `src/state/validateGameState.ts` (`validateDrawnSoleDefenderCells`).
- Tests: `tests/sole_defender_strip.test.ts` (25: draw gate, handoff, record, narrowed return, validation, round-trip, resume).

**Measured.** 188w pair sds2 on main 05839172a: hist `294a3f0bd8107ada`, emer `0a5c2b6444bf079d` (pins `2253776c29ff706f` / `9619f27210c45380`). Battles 476 / 473 (main 467 / 486; floor 442). Checkpoints hist 691/690/684/649, emer 691/690/684/653. Strict health, consistency and Washington pass in both modes; idle 34 / 31.
- Receipts: hist G1 RED-EXPECTED, the same Kastijelj t176 row as main (§77). Emer G1 passes. G2 and G3 pass in both modes. The emer early leg is 3 (main 2): new Vozuća t172 (Snijeg 2), engine by the §50 4b cross-over from W156 (continued on main's code, `03a6125dc9495b38`, the same three rows); released under §84; row SELF-MOVE-NO-REFILL.
- Resume: hist saves at w156 and at w177 (inside Operation Sana, which carries a record) continued on the branch's code end on `294a3f0bd8107ada`.
- Stage-2 live parity (RBiH a2, hands-off; hist defer, emer bot_equivalent), with the player branch reloaded at w120 and w177: full-save parity EQUAL (0 paths), control events equal, both modes.
- History moves (reported, not tuned): Prusac emer empty t181-183 (main t181-187). The field's copy in `last_completed_operation` is inert.
- Baselines re-pinned. The structural fingerprint is unchanged (`9f30ec0eafb7667b`).
