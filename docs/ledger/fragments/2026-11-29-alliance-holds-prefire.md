## 2026-11-29 — ALLIANCE-HOLDS-PREFIRE: "An Alliance That Did Not Break" opens on the calendar in mid-May 1993 and reads every live sign of the HVO-ARBiH war

Authority: orchestrator rulings §62.1, §102 and its addendum (the §6 panel's conditions are the PR bar), §106. §6 panel (lane C s38): historian, scenario-creator-runner-tester, red team, systems/engine, polled independently, implementer excluded; 4/4 APPROVE WITH CONDITIONS. A historian seat (lane C s39) checked the new Silent Drift citation against the BB1 PDF and narrowed Ch.31 to PDF pp.195-196 / printed 158-159.

**Defect.** `csq_alliance_holds_past_w35` (design_counterfactual) fired at t35 in every hands-off run, months before the break it is the alternative to (cohesion +4 for RBiH and HRHB, an alliance floor of 0.10 for 12 turns). Its guards read `rbih_hrhb_war_active`, which nothing writes, and `hvo_arbih_war_active`, which the 1993 cards set only at t53-54. The rest of the alliance chain read the same dead keys.

**Change (data, one src metadata list, codex retirement).**
- Holds: `turn_min` 35 → 57 (about 10 May 1993), no `turn_max`. Guards: `alliance_above 0.2`, `flag_not_set hvo_arbih_war_active`, `rbih_hrhb_war_started = false`, and zero fires of `croat_bosniak_war_begins_1993`. The narrative puts the date only in the historical-record sentence (Lašva from 16 April, Mostar from 9 May 1993). Ids, title, effects and flags are unchanged (save compatibility).
- The Silent Drift (`csq_alliance_drift_silent_w20`): re-tiered to `balkan_battlegrounds` (BB1 Ch.31, PDF pp.195-196 / printed 158-159; n.274 cited only for the 26 Oct 1992 Mostar commission), capped at t38 (1992), negation retargeted to `hvo_arbih_war_active`, "no incident" → "no open break".
- `csq_separate_track_recovery`: negation retargeted to `hvo_arbih_war_active`.
- The camps card (`hrhb_camp_exposure_response_1993`): its pressure modifier reads `hvo_arbih_war_active` instead of the dead `croat_bosniak_war_active`; its t76-82 window and options are unchanged.
- Retired: `csq_alliance_revival_after_hostility`, `csq_alliance_reset_after_rupture`, `csq_tripartite_federation_overture`, its second-order `csq_partition_referendum_proposal` (needs a flag only the overture wrote), and `csq_winter_held_audit` with the codex ghost entry `winter_held` (EN + BCS bodies, predicate, BCS effect copy).
- `alliance_arc_ledger` (cost-ledger template metadata) names the live keys instead of the two dead flags.
- Tests: `tests/alliance_holds_prefire_contract.test.ts` (window, guards, wording, drift tier/cap, chain retargets, retirements). `tests/dead_flag_freeze_guard.test.ts`: the allowlist is empty, and a new src-reader scan fails on any src read of an event flag with no writer; twelve pre-existing dormant src reads are listed and may only shrink (registered).

**Measured.** See the PR: the 188w pair in both modes, the alliance chain's fire turns, stage-2 parity with a reload, the re-pin and fingerprint.
