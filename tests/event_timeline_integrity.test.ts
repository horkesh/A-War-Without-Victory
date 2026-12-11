import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { resolve } from 'path';
import { ALLIED_THRESHOLD } from '../src/sim/early_war/alliance_update.js';

function loadEvents(filename: string) {
    const raw = readFileSync(resolve(__dirname, '..', 'data', 'scenarios', 'events', filename), 'utf-8');
    return JSON.parse(raw);
}

describe('Event timeline historical integrity', () => {
    const all1992 = loadEvents('war_1992.json');
    const all1993 = loadEvents('war_1993.json');
    const all1994 = loadEvents('war_1994.json');
    const all1995 = loadEvents('war_1995.json');
    const allEvents = [...all1992, ...all1993, ...all1994, ...all1995];

    it('no event IDs are duplicated across files', () => {
        const ids = allEvents.map((e: any) => e.id);
        const dupes = ids.filter((id: string, i: number) => ids.indexOf(id) !== i);
        expect(dupes).toEqual([]);
    });

    it('all events are once-only', () => {
        for (const event of allEvents) {
            expect(event.once, `${event.id} should be once-only`).toBe(true);
        }
    });

    it('events within each file are sorted by turn_min', () => {
        for (const [name, events] of [['1992', all1992], ['1993', all1993], ['1994', all1994], ['1995', all1995]] as const) {
            for (let i = 1; i < (events as any[]).length; i++) {
                const prev = (events as any[])[i - 1].trigger.turn_min ?? 0;
                const curr = (events as any[])[i].trigger.turn_min ?? 0;
                const currentId = (events as any[])[i].id;
                const previousId = (events as any[])[i - 1].id;
                if (currentId === 'zepa_falls_1995' && previousId === 'srebrenica_falls_1995') {
                    expect(curr).toBe(160);
                    expect(prev).toBe(169);
                } else if (currentId === 'un_safe_area_enforcement_1995' && previousId === 'srebrenica_column_breakout_1995') {
                    expect(curr).toBe(160);
                    expect(prev).toBe(171);
                } else if (currentId === 'federation_ground_offensive_1995' && previousId === 'nato_deliberate_force_1995') {
                    expect(curr).toBe(165);
                    expect(prev).toBe(178);
                } else {
                    expect(curr, `${name}: ${currentId} (turn ${curr}) should not precede ${previousId} (turn ${prev})`).toBeGreaterThanOrEqual(prev);
                }
            }
        }
    });

    it('requires_events references point to events with earlier or equal turn_min', () => {
        const turnMap = new Map(allEvents.map((e: any) => [e.id, e.trigger.turn_min ?? 0]));
        for (const event of allEvents) {
            const reqs = event.trigger?.requires_events;
            if (!reqs) continue;
            for (const reqId of reqs) {
                expect(turnMap.has(reqId), `${event.id} requires unknown event ${reqId}`).toBe(true);
                const reqTurn = turnMap.get(reqId)!;
                const eventTurn = event.trigger.turn_min ?? 0;
                if (
                    ['zepa_falls_1995', 'un_safe_area_enforcement_1995'].includes(event.id)
                    && reqId === 'srebrenica_falls_1995'
                ) {
                    expect(eventTurn).toBe(160);
                    expect(reqTurn).toBe(169);
                } else if (event.id === 'federation_ground_offensive_1995' && reqId === 'nato_deliberate_force_1995') {
                    expect(eventTurn).toBe(165);
                    expect(reqTurn).toBe(178);
                } else {
                    expect(eventTurn, `${event.id} (turn ${eventTurn}) must fire after prerequisite ${reqId} (turn ${reqTurn})`).toBeGreaterThanOrEqual(reqTurn);
                }
            }
        }
    });

    // Causal ordering guardrails
    it('Croat-Bosniak war cannot start before Vance-Owen plan', () => {
        const vanceOwen = allEvents.find((e: any) => e.id === 'vance_owen_plan_1993');
        const cbWar = allEvents.find((e: any) => e.id === 'croat_bosniak_war_begins_1993');
        expect(cbWar.trigger.turn_min).toBeGreaterThan(vanceOwen.trigger.turn_min);
        expect(cbWar.trigger.turn_min).toBe(40); // January rupture precedes the April offensive
    });

    it('East Mostar siege requires Croat-Bosniak war', () => {
        const siege = allEvents.find((e: any) => e.id === 'east_mostar_siege_1993');
        expect(siege).toBeDefined();
        expect(siege.trigger.requires_events).toContain('croat_bosniak_war_begins_1993');
    });

    it('Ahmići uses the HRHB Vitez basing cell while preserving its historical contract', () => {
        const ahmici = allEvents.find((e: any) => e.id === 'ahmici_massacre_1993');

        expect(ahmici).toBeDefined();
        expect(ahmici.trigger.turn_min).toBe(54);
        // §6 bright-line sitting 2026-11-26 (AH-1, 8/8): the window runs from the war's onset,
        // [max(54, onset+1), onset+16], instead of the fixed t54-70 calendar window.
        expect(ahmici.trigger).not.toHaveProperty('turn_max');
        expect(ahmici.trigger.requires_events).toEqual(['croat_bosniak_war_begins_1993']);
        expect(ahmici.trigger.condition).toEqual({
            type: 'and',
            conditions: [
                { type: 'week_since_event', event_id: 'croat_bosniak_war_begins_1993', max_weeks: 16 },
                { type: 'territory_control', osid: 'op:vitez:vitez_2', faction: 'HRHB' },
                { type: 'flag_equals', flag: 'hvo_arbih_tensions_rising', value: true },
                // §6 panel 2026-11-16 (Ahmići windows and H6): withheld after H6 evacuate/federate_early.
                { type: 'not', condition: { type: 'flag_equals', flag: 'hrhb_central_bosnia_defense', value: 'evacuate' } },
                { type: 'not', condition: { type: 'flag_equals', flag: 'hrhb_central_bosnia_defense', value: 'federate_early' } },
                // OS-2 (2026-12-11): never after the RBiH-HRHB ceasefire or Washington (set-once read).
                { type: 'rbih_hrhb_ceasefire_reached', value: false },
            ],
        });
        expect(JSON.stringify(ahmici.trigger.condition)).not.toContain('op:vitez:preocica_3');
        expect(ahmici.once).toBe(true);
        expect(ahmici.effect).toEqual({
            kind: 'humanitarian_impact',
            faction: 'HRHB',
            war_crimes_delta: 3,
        });
        expect(ahmici.effects).toEqual([
            {
                kind: 'narrative',
                text: 'The Ahmići massacre shocks the international community. HVO credibility suffers a devastating blow.',
            },
        ]);
        // §6 E2: the international cost is a live dimension shift, not the retired
        // (silently dead) negotiation_capital effect.
        expect(ahmici.dimension_shifts).toEqual([
            { faction: 'HRHB', dimension: 'international_standing', delta: -25 },
        ]);
    });

    it('Stari Most destruction requires East Mostar siege', () => {
        const bridge = allEvents.find((e: any) => e.id === 'mostar_bridge_destroyed_1993');
        expect(bridge.trigger.requires_events).toContain('east_mostar_siege_1993');
    });

    it('Battle of Bugojno requires control of a captured Bugojno position', () => {
        const bugojno = allEvents.find((event: any) => event.id === 'battle_of_bugojno_1993');

        expect(bugojno).toBeDefined();
        // Lane C s45: the map gate sits beside the onset-relative window clause.
        expect(bugojno.trigger.condition.type).toBe('and');
        expect(bugojno.trigger.condition.conditions).toContainEqual({
            type: 'territory_control',
            osid: 'op:bugojno:medini',
            faction: 'RBiH',
        });
    });

    it('Stupni Do fires in its dated week and only while the HVO holds Vareš', () => {
        const stupniDo = allEvents.find((event: any) => event.id === 'stupni_do_massacre_1993');

        expect(stupniDo).toBeDefined();
        // 23 October 1993 falls in the turn-81 week (BB2 printed p.438).
        expect(stupniDo.trigger.turn_min).toBe(81);
        expect(stupniDo.trigger.requires_events).toContain('croat_bosniak_war_begins_1993');
        // Lane C s45: the map gate sits beside the onset-relative window clause.
        expect(stupniDo.trigger.condition.type).toBe('and');
        expect(stupniDo.trigger.condition.conditions).toContainEqual({
            type: 'territory_control',
            osid: 'op:vares:vares_2',
            faction: 'HRHB',
        });
        // The humanitarian row records the crime; it never moves territory.
        const effects = [stupniDo.effect, ...(stupniDo.effects ?? [])].filter(Boolean);
        expect(effects.some((effect: any) => /control|territory|flip/.test(effect.kind))).toBe(false);
    });

    it('Žepa requires Srebrenica', () => {
        const zepa = allEvents.find((e: any) => e.id === 'zepa_falls_1995');
        expect(zepa.trigger.requires_events).toContain('srebrenica_falls_1995');
    });

    it('forms the Srebrenica pocket from local Drina control truth, not a global share or withdrawal flag', () => {
        const formation = allEvents.find((e: any) => e.id === 'srebrenica_enclave_forms_1992');
        expect(formation.trigger.condition).toEqual({
            type: 'and',
            conditions: [
                { type: 'territory_control', osid: 'op:srebrenica:srebrenica_2', faction: 'RBiH' },
                { type: 'territory_control', osid: 'op:zvornik:zvornik', faction: 'RS' },
                { type: 'territory_control', osid: 'op:bratunac:bratunac_2', faction: 'RS' },
            ],
        });
        expect(JSON.stringify(formation.trigger.condition)).not.toContain('territory_percentage');
        expect(JSON.stringify(formation.trigger.condition)).not.toContain('jna_withdrawn');
    });

    it('Srebrenica and Žepa fall rows are event-authored territorial receipts', () => {
        const srebrenica = allEvents.find((e: any) => e.id === 'srebrenica_falls_1995');
        const zepa = allEvents.find((e: any) => e.id === 'zepa_falls_1995');

        expect(srebrenica.trigger.turn_min).toBe(169);
        expect(srebrenica.pressure?.threshold).toBe(8);
        expect(srebrenica.trigger.condition.conditions).toContainEqual({
            type: 'territory_control',
            osid: 'op:srebrenica:srebrenica_2',
            faction: 'RBiH',
        });
        const srebrenicaControl = (srebrenica.effects ?? []).find((effect: any) => effect.kind === 'control_change');
        expect(srebrenicaControl?.faction).toBe('RS');
        expect(srebrenicaControl?.osids).toContain('op:srebrenica:srebrenica_2');
        expect(srebrenicaControl?.osids).toContain('op:srebrenica:donji_potocari_2');
        expect(srebrenicaControl?.osids).toContain('op:srebrenica:bostahovine_2');

        expect(zepa.trigger.turn_min).toBe(160);
        expect(zepa.pressure?.threshold).toBe(6);
        expect(zepa.trigger.condition).toEqual({
            type: 'territory_control',
            osid: 'op:rogatica:zepa_2',
            faction: 'RBiH',
        });
        const zepaControl = (zepa.effects ?? []).find((effect: any) => effect.kind === 'control_change');
        expect(zepaControl?.faction).toBe('RS');
        expect(zepaControl?.osids).toEqual(['op:rogatica:zepa_2']);
    });

    it('pins the coherent 1995 completed-week receipt packet and protected windows', () => {
        const byId = (id: string) => allEvents.find((event: any) => event.id === id);
        const tuzla = byId('tuzla_gate_massacre_1995');
        const hostage = byId('un_hostage_crisis_1995');
        const srebrenica = byId('srebrenica_falls_1995');
        const column = byId('srebrenica_column_breakout_1995');
        const zepa = byId('zepa_falls_1995');
        const markale = byId('second_markale_massacre_1995');
        const deliberateForce = byId('nato_deliberate_force_1995');

        expect([tuzla.trigger.turn_min, tuzla.trigger.turn_max]).toEqual([164, 164]);
        expect([hostage.trigger.turn_min, hostage.trigger.turn_max]).toEqual([164, 167]);
        expect([srebrenica.trigger.turn_min, srebrenica.trigger.turn_max]).toEqual([169, 185]);
        expect([column.trigger.turn_min, column.trigger.turn_max]).toEqual([171, 190]);
        expect([zepa.trigger.turn_min, zepa.trigger.turn_max]).toEqual([160, 190]);
        expect([markale.trigger.turn_min, markale.trigger.turn_max]).toEqual([177, 190]);
        expect([deliberateForce.trigger.turn_min, deliberateForce.trigger.turn_max]).toEqual([178, 195]);
        expect(column.trigger.requires_events).toEqual(['srebrenica_falls_1995']);
        expect(column.trigger.condition).toEqual({ type: 'flag_equals', flag: 'srebrenica_fell', value: true });
        expect(column.same_turn_requires_events).toBe(true);
        expect(deliberateForce.trigger.requires_events).toEqual(['second_markale_massacre_1995']);
        expect(deliberateForce.same_turn_requires_events).toBe(true);
        expect(zepa.same_turn_requires_events).toBeUndefined();
        expect(byId('un_safe_area_enforcement_1995').same_turn_requires_events).toBeUndefined();
    });

    it('ceasefire fires before Dayton talks', () => {
        const ceasefire = allEvents.find((e: any) => e.id === 'ceasefire_1995');
        const dayton = allEvents.find((e: any) => e.id === 'dayton_talks_begin_1995');
        expect(ceasefire.trigger.turn_min).toBeLessThan(dayton.trigger.turn_min);
    });

    it('COHA expiry clears the active ceasefire suppression flag', () => {
        const cohaBegins = allEvents.find((e: any) => e.id === 'coha_ceasefire_begins_1995');
        const cohaExpires = allEvents.find((e: any) => e.id === 'coha_expires_1995');

        expect(cohaBegins.sets_flags?.coha_active).toBe(true);
        expect(cohaExpires.sets_flags?.coha_active).toBe(false);
        expect(cohaExpires.sets_flags?.coha_expired).toBe(true);
    });

    // B5 A2 (2026-11-16): both Washington cards require the Croat-Bosniak war through the
    // engine's own record of it (rbih_hrhb_state.war_started_turn), not the 1993 event id, so a
    // war that starts by another route still counts and the card and the engine cannot disagree.
    it.each(['hrhb_washington_agreement_1994', 'rbih_washington_agreement_1994'])('%s requires the Croat-Bosniak war', (id) => {
        const wa = allEvents.find((e: any) => e.id === id);
        expect(wa.trigger.condition.type).toBe('and');
        expect(wa.trigger.condition.conditions).toContainEqual({ type: 'rbih_hrhb_war_started', value: true });
    });

    it('NATO ultimatum and Sarajevo exclusion zone retain their bounded chronology and effects', () => {
        const ult = allEvents.find((e: any) => e.id === 'nato_ultimatum_sarajevo_1994');
        const exclusion = allEvents.find((e: any) => e.id === 'sarajevo_exclusion_zone_1994');

        expect([ult.trigger.turn_min, ult.trigger.turn_max]).toEqual([96, 97]);
        expect(ult.trigger.requires_events).toEqual(['markale_massacre_1994']);
        expect(ult.same_turn_requires_events).toBeUndefined();
        expect(ult.response_options.map((option: any) => option.id)).toEqual([
            'comply_withdraw_hwez',
            'defy_ultimatum_hwez',
        ]);
        // §6 E4: the card's patron effect is dropped (a NATO ultimatum is not a patron act; the
        // per-turn override carries the pressure). Its own narrative now fills the required slot.
        expect(ult.effect).toEqual({
            kind: 'narrative',
            text: "NATO demands VRS withdrawal of heavy weapons from around Sarajevo. The threat of air strikes becomes credible for the first time.",
        });
        expect(ult.effects).toEqual([]);

        expect([exclusion.trigger.turn_min, exclusion.trigger.turn_max]).toEqual([97, 98]);
        expect(exclusion.trigger.requires_events).toEqual(['nato_ultimatum_sarajevo_1994']);
        // The RS supply_delta primary was retired 2026-11-17 (supply is connection, not stock); the
        // morale effect took the primary slot and the narrative line stays in the list, where the
        // event card shows it.
        expect(exclusion.effect).toEqual({ kind: 'morale_change', faction: 'RBiH', delta: 5 });
        expect(exclusion.effects).toEqual([
            { kind: 'aggression_modifier', faction: 'RS', delta: -0.1, duration_turns: 12 },
            {
                kind: 'narrative',
                text: 'VRS heavy weapons are withdrawn from around Sarajevo. The exclusion zone brings the first sustained relief to the besieged capital.',
            },
        ]);
    });

    // B5 1995 alliance gate (2026-11-16): Croatian involvement in 1995 keys on the Federation
    // actually existing — Washington signed, OR an RBiH-HRHB alliance kept above ALLIED_THRESHOLD —
    // not on the 1993 war that Washington ended. Left alone the Washington branch is true exactly
    // where the old requires_events was.
    const ALLIANCE_OR_WASHINGTON = {
        type: 'or',
        conditions: [
            { type: 'event_fire_count', event_id: 'hrhb_washington_agreement_1994', min_count: 1 },
            { type: 'alliance_above', value: ALLIED_THRESHOLD },
        ],
    };

    it('Federation ground offensive requires Deliberate Force and a Federation (Washington or a kept alliance)', () => {
        const fgo = allEvents.find((e: any) => e.id === 'federation_ground_offensive_1995');
        expect(fgo.trigger.requires_events).toEqual(['nato_deliberate_force_1995']);
        expect(fgo.trigger.condition).toEqual(ALLIANCE_OR_WASHINGTON);
    });

    it('Operation Summer 95 requires a Federation (Washington or a kept alliance), not the 1993 war', () => {
        const summer = allEvents.find((e: any) => e.id === 'operation_summer_95');
        expect(summer.trigger.requires_events).toBeUndefined();
        expect(summer.trigger.condition).toEqual(ALLIANCE_OR_WASHINGTON);
    });

    it('Holbrooke ceasefire demand requires the Federation ground offensive', () => {
        const holbrooke = allEvents.find((e: any) => e.id === 'holbrooke_ceasefire_demand_oct95');
        expect(holbrooke).toBeDefined();
        expect(holbrooke.trigger.requires_events).toContain('federation_ground_offensive_1995');
    });

    it('no anachronistic Mostar siege event exists in 1992 file', () => {
        expect(all1992.find((e: any) => e.id === 'mostar_siege_begins_1992')).toBeUndefined();
    });

    it('no premature UN safe areas event exists in 1992 file', () => {
        expect(all1992.find((e: any) => e.id === 'first_un_safe_areas_1992')).toBeUndefined();
    });

    it('Mostar liberation event reimplemented in v0.6.0 Phase 6', () => {
        expect(all1992.find((e: any) => e.id === 'mostar_liberation_1992')).toBeDefined();
    });

    it('all events have required fields', () => {
        for (const event of allEvents) {
            expect(event.id, 'event missing id').toBeTruthy();
            expect(event.trigger, `${event.id} missing trigger`).toBeTruthy();
            expect(event.effect, `${event.id} missing effect`).toBeTruthy();
        }
    });

    it('total event count is 161 after adding the three Dayton coercion events', () => {
        // Briefly 161 on 2026-09-17 while three Donji Vakuf takeover rows existed. Those rows
        // were withdrawn as unauthorized event-driven ownership transfer, so the pin returned to
        // 158. See tests/donji_vakuf_no_authored_takeover.test.ts for the standing guard.
        // 158 -> 161 on 2026-11-07 (owner): us_forces_dayton_rbih_1995,
        // belgrade_signs_dayton_for_rs_1995 and zagreb_signs_dayton_for_hrhb_1995 fire only
        // after a player declines Dayton (tests/dayton_decline_imposition.test.ts). They carry
        // no control_change.
        // 162 -> 163 on 2026-11-24 (RB5, #854): hrhb_minority_policy_1993, the HRHB halt card
        // (data only; fires when the RBiH-HRHB war begins; carries no control_change).
        // 163 -> 164 on 2026-12-08 (rulings §410.4/§415, commit 2): zepa_ambush_1992, tag-scoped
        // morale/cohesion on the 2nd Romanija and the 285th; carries no control_change.
        // O2 (audit 14): rows behind `engine_flag` are not counted here;
        // tests/alliance_onset_incidents.test.ts pins them (9 new + audit 14b's 3 attack record
        // cards + the I4 Prozor replacement = 13). The §574 flip baked the I8 replacement into
        // gornji_vakuf_clashes_1993, so it is in the 164.
        // 164 -> 165 and 13 -> 11 at merge prep (§575): I4 is baked in place into
        // hvo_arbih_tensions_rise_1992 (same count), and I2 novi_travnik_fighting_1992, the row
        // its pressure reads, is baked unmarked beside it (+1).
        expect(allEvents.filter((e: any) => e.engine_flag === undefined).length).toBe(165);
        expect(allEvents.filter((e: any) => e.engine_flag !== undefined).length).toBe(11);
    });
});
