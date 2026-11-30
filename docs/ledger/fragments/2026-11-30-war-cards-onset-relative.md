## 2026-11-30 — 1993 war cards follow the war's onset (AH-1-CSQ, AH-1-SIBLINGS; hash-neutral)

Authority: orchestrator rulings §24, §25, §122, §141 and §147.3. The 8-seat broader bright-line panel voted 8/8 GO in two rounds (lane C s45; AWWV-coordination `evidence/lanec_s45_20261130/`) and 8/8 GO on a delta sitting on main f14537449 (lane C s50; `evidence/lanec_s50_20261130/lanec50_war_cards_delta_packet.md`). War-or-game was not seated.

**Why.** The ten 1993 Croat-Bosniak war cards had fixed calendar windows. A played war that starts late would leave a card dead, or fire it under a false date.

**Change (data).**
- `data/scenarios/events/war_1993.json`, `consequences.json`: each card keeps its `turn_min` (the historical floor and the candidate sort key), drops `turn_max`, is `once`, and gains `week_since_event(croat_bosniak_war_begins_1993)[min_weeks, max_weeks]`.
- csq mirrors Ahmići's window and its Vitez and tension-flag gates.
- Dates move into an "In the historical record" sentence (EN and BCS).
- The Ahmići ticker row moves with a late receipt (display only).
- **Bugojno's `max_weeks` is 31** (delta sitting). Main fires the card at t72, the old window's last turn, and a `medini` capture one or two weeks later (as on HVO-1993's paths) would have deleted it.

**Docs.**
- SHDG §6 gains the war-cards record and a header line.
- The RF-5B record's "April wave" limit, and `DISPLACEMENT_MASTER.md`'s copy of it, drop the stale "Option C, post-1.0" and name HVO-1993-INITIATIVE (§122, held at Fable consult 19), with a dated note.

**Measured on main f14537449** (logs of the pin pair, hist = emer): the cards fire at 43/54/54/54/54/55/–/63/65/72/77/81. Travnik never fires, because `travnik:puticevo_2` never flips.

**Tests.** `tests/war_cards_1993_onset_relative.test.ts` covers:
- the window rule;
- no card dead for any onset t40-t80;
- the csq gates;
- dates only in the record register;
- the ticker anchor;
- Bugojno fires at t72, t73 and t74, does not fire with `medini` HRHB, and is closed at t75.

**Hash.** Neutral by construction: every card is `once` and fires at its first eligible turn on main, and `max_weeks` is read only by the `week_since_event` bound. CI's baseline-pin step must reproduce main's pins (hist `382da53a9406cb83`, emer `c232986de9fe6510`).
