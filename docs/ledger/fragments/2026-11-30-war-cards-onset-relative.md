## 2026-11-30 — 1993 war cards follow the war's onset (AH-1-CSQ, AH-1-SIBLINGS; hash-moving on main 1500e5d75, §152)

Authority: orchestrator rulings §24, §25, §122, §141 and §147.3. The 8-seat broader bright-line panel voted 8/8 GO in two rounds (lane C s45; AWWV-coordination `evidence/lanec_s45_20261130/`) and 8/8 GO on a delta sitting on main f14537449 (lane C s50; `evidence/lanec_s50_20261130/lanec50_war_cards_delta_packet.md`). War-or-game was not seated.

**Why.** The ten 1993 Croat-Bosniak war cards had fixed calendar windows. A played war that starts late would leave a card dead, or fire it under a false date.

**Change (data).**
- `data/scenarios/events/war_1993.json`, `consequences.json`: each card keeps its `turn_min` (the historical floor and the candidate sort key), drops `turn_max`, is `once`, and gains `week_since_event(croat_bosniak_war_begins_1993)[min_weeks, max_weeks]`.
- csq mirrors Ahmići's window and its Vitez and tension-flag gates.
- Dates move into an "In the historical record" sentence (EN and BCS).
- The Ahmići ticker row moves with a late receipt (display only).
- **Bugojno's `max_weeks` is 31** (delta sitting). On main f14537449 the card fired at t72, the old window's last turn. On main 1500e5d75 `medini` falls at t73, so main's own card was dead; the 31-week window fires it at t74, the window's last turn (slack 0; BUGOJNO-CARD-SLACK-0 is on the calibration list, and the window is not widened to fit the sim, §152.3).

**Docs.**
- SHDG §6 gains the war-cards record and a header line.
- The RF-5B record's "April wave" limit, and `DISPLACEMENT_MASTER.md`'s copy of it, drop the stale "Option C, post-1.0" and name HVO-1993-INITIATIVE (§122, held at Fable consult 19), with a dated note.

**Measured on main 1500e5d75** (the pin pair, hist = emer): the cards fire at 43/54/54/54/54/55/–/63/65/74/77/81. Travnik never fires, because `travnik:puticevo_2` never flips.

**Tests.** `tests/war_cards_1993_onset_relative.test.ts` covers:
- the window rule;
- no card dead for any onset t40-t80;
- the csq gates;
- dates only in the record register;
- the ticker anchor;
- Bugojno fires at t72, t73 and t74, does not fire with `medini` HRHB, and is closed at t75.

**Hash (rulings §152, §153).** Hash-moving on main 1500e5d75: the Bugojno card now fires (t74), and its writes (HRHB morale −3, RBiH 2 tanks and 3 artillery, RBiH military credibility +3) move combat from week 75.
- The §117 pair cp1 measured hist `99b68f5a5387ffed`, emer `8243ffd7911f822f` (main: `dd3baf2d1050f91c` / `c5580fd26016999b`). The baselines manifest is re-pinned; the structural fingerprint is unchanged.
- A and B pass in both modes (non-repeat battles 384 / 386; emer checkpoints 688 / 688 / 686 / 653; idle net 25). The historical verify is identical to main's.
- The emergent G3 reds (Donja and Gornja Bočinja) and the w188 tripwire leg (Vozuća and Spreča held) replay hash-equal on main's code from cp1's W156 save. They are recorded as ONE dated RED-EXPECTED record per gate in `tools/lib/farz_objective_gate.cjs` (§117 C; §153 grants the second cell), binding the freeze, not the merge. Mechanism: Uragan 95 takes Vozuća at t180 and ends `objectives_taken` before the Bočinja cells.
- §135.2: desktop hands-off t188 equals the runner's t188 save, both modes (see the PR).
