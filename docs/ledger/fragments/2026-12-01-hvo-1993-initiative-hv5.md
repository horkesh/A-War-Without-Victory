## 2026-12-01 — HVO-1993-INITIATIVE hv5: the HVO's 1993 initiative emerges (hash-moving on main f177d8685, #943)

Authority: orchestrator rulings §121-§123, §128, §133, §145-§149, §153. Fable consults 18 and 19 (appendix A: BILATERAL-OBJECTIVE-RANK). Seats: corps-army-commander and operations-expert GO with conditions, all met (lane C s51). The historian read Preočica and Putiš against ICTY Kordić & Čerkez TJ and Blaškić TJ: PLAUSIBLE-WITH-NOTE.

**Why.** On main the HVO never attacked the ARBiH in 1993 (§121): the at-war defensive rule beat the HQ override, the Central Bosnia pocket had no supply source, and a bilateral plan picked its objective by approach count and name.

**Change (engine).**
- An HRHB supply head at Vitez (§133.2; `data/derived/startup/apr_1992_initial_save.json`).
- The at-war defensive rule yields to a live HQ offensive override; the bilateral diversion is faction-blind (D1-D4, §122-§123).
- BILATERAL-OBJECTIVE-RANK (§148.1): when `briefing.bilateral_offensive` is true, `selectOpportunityTargets` orders candidates by `estimateSectorDefensePower` on the turn's terrain, weakest first; approach count and name break ties. One rule for both sides; it prices nothing; non-bilateral plans are byte-identical.
- `corps_plan` receipts name the corps' HQ overrides and mean fatigue (observation only).

**Measured (the §117 pair at 0a6760e9c):** hist `47507cbfa0e44982`, emer `676ce10b9af27a1a`.
- A: consistency, strict health and Washington (t91; main t93) pass in both modes; non-repeat battles 388 / 373 (floor 354 / 353); no corps silent. First divergence w32 (ratio-only, the Vitez head), first plan change w42 (hist, the HVO's Oseka).
- B: hist 688 / 686 / 680 / 651, emer 688 / 689 / 686 / 650 (floors 688 / 683 / 679 / 636); idle net 34 / 31.
- C: G3, G4 and the tripwire pass in both modes.
- G1: emer t161 `op:lopare:jablanica_2` (the 2nd Corps' Osvit 2, led by the General Staff's 120th) replays hash-equal on main's code from W104 and W156; admitted to `G1_RECORDED` with this PR as the owner of record (cap 1 of 3). It prints AHISTORICAL-RECORDED and binds the freeze (D3), not the merge.
  - **§155.2 per-row sitting** (the five §149 seats, unanimous 5/5 in round 2). §149 replaced §140 condition 2 only, so §140's launch-turn and stall tests bind every admission. Osvit 2 launched at t140, so it is admitted as a named per-row exception: one operation held through the COHA ceasefire, as main's 2nd Corps also does, capturing as the war resumed.
  - Its stall is 18 weeks with ceasefire weeks counted, under 24.
  - The validator now requires `launch_turn` and `stall_weeks`, throws at 24 or more stalled weeks, and throws on a pre-t160 launch without a `per_row_ruling`.
- §135.2: desktop hands-off t188 equals the runner's t188 save at 0 paths in both modes.
- The baselines manifest is re-pinned to hist `47507cbfa0e44982` (main `99b68f5a5387ffed`); the structural fingerprint is unchanged (`26d410251c7fd879`).

**What the HVO does (hands-off).** Historical: Central Bosnia plans from January 1993, aims twice at Gornja Rovna (t42, t63) without attacking, and takes Preočica (Vitez) on 3 May 1993 (t56), holding it. Putiš and Gornja Rovna never fall. Emergent: no HVO attack until Prozor, August 1993 (a recorded reading, §128).

**Named cost.** One Lašva cell, hist only: Preočica, HRHB from t56 (painted RBiH at every checkpoint).

**Lists (§89).** hv5's emergent pair fires none of the war cards' Uragan 95 records (G3 Bočinja, TRIP_HELD_188 Vozuća/Spreča), so they are deleted from `EXPECTED_RED` and kept as a test fixture. `G1_LOPARE_STANDING` stays (its expiry is the D4 count).

**Docs.** SHDG: the RF-5B "April wave" limit is re-read on hv5's map, and the war-cards record gains a dated Bugojno re-read (hist `medini` t72, card t73, slack 1; emer slack 0). `DISPLACEMENT_MASTER.md`'s copy of the limit follows.
