## 2026-11-30 — INTEL-RESET: sector intel survives a capture that re-keys the enemy sector (hash-moving)

Authority: orchestrator rulings §85 (fix (a)), §87, §93, §97, §114-§117, §120; Fable consult 17 item 1. Systems seat nit applied (the claimant rule names the same-faction exclusion).

**Defect.** The SE9 re-key in `src/sim/combat/sector_intel.ts` dropped a record whose ENEMY sector key no longer resolved. A capture that removes an enemy sector's lowest edge changes that sector's stable key, so the record was lost even though the same enemy body still faced the same own sector. The corps restarted at `FACTION_INITIAL_INTEL_CONFIDENCE`. Measured (§81, §85): the 3rd Corps on Gornja Bočinja had 1.0 at t163, lost it at t164 and again at t179, so Farz 95 started its intel clock from about 0.01.

**Change.** `resolveOrphanedIntel` places such an orphan with one claimant: a current sector of the record's enemy corps that shares a front edge with the own sector, holds ground the record observed, and has no exact or moved record for that pair. A split goes to the claimant holding the most observed OSIDs. In a merge, the highest confidence wins. Ties break by stable key and then by sector id (`strictCompare`). With no claimant, the record is dropped as before. No new state is added: this is a pure function of this turn's sectors and last turn's records.

**Tests.** `tests/sector_intel_orphan_rekey.test.ts` (11 cases). `tests/farz_expected_red_contract.test.ts`: EXPECTED_RED is empty, and the deleted PRESTAGE record is kept as a fixture.

**Measured.** Pair ir3 on main a9d357a02:
- Hashes: hist `1da9fe245aeeb13b`, emer `cf6663ad2d527df0`.
- Checkpoints: hist 689/684/683/654, emer 689/684/683/659. Both are inside §117 B.
- Idle: 36 / 39 against a ceiling of 40.
- Non-repeat battles: 373 / 375 against a floor of 354 / 353.
- Verify prints "guard intact" in both modes. G3 passes on all four Farz cells at t180-184: three are attacked by Farz/Uragan, and Spreča is taken by a 2nd Corps operation.

Under §89, main's PRESTAGE-OWNED-GUARD G3 entry (historical, Gornja Bočinja) does not fire on this path and is deleted. The baseline manifest and the structural fingerprint are re-pinned.
