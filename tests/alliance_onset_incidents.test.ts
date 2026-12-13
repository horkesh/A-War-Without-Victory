/**
 * O2 AWWV_ALLIANCE_ONSET_INCIDENTS (engine audit 14, §564): the sourced onset incidents I1-I10.
 * Design: AWWV-coordination evidence/engine_audit_12/onset_design.md §1, §7; text cleared by the
 * sensitive-history panel (evidence/engine_audit_14/panel.md, 4/4 ACCEPT).
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
    ALLIANCE_ONSET_INCIDENTS_FLAG,
    isAllianceOnsetIncidentsEnabled,
    resolveEngineFlagRows,
    setAllianceOnsetIncidentsOverride,
} from '../src/sim/early_war/alliance_onset_incidents.js';
import { ensureRbihHrhbState } from '../src/sim/early_war/alliance_update.js';
import { applyEventEffects } from '../src/sim/events/apply_effects.js';
import { loadEventDefinitions } from '../src/sim/events/event_loader.js';
import type { EventDefinition, EventEffect, PendingEventDecision } from '../src/sim/events/event_types.js';
import { resolveEventDecision } from '../src/sim/events/resolve_decision.js';
import { warPhases } from '../src/sim/turn_phases/war_phases.js';
import type { TurnContext } from '../src/sim/turn_pipeline_types.js';
import type { GameState } from '../src/state/game_state.js';
import { CURRENT_SCHEMA_VERSION } from '../src/state/game_state.js';

const NEW_IDS = [
    'gv_clash_1992',
    'novi_travnik_fighting_1992',
    'ahmici_roadblock_1992',
    'ahmici_attack_oct_1992',
    'gv_split_1992',
    'sarajevo_restraint_1992',
    'central_bosnia_buildup_1992',
    'gv_attack_1993',
    'busovaca_attack_1993',
    // Gate 2 (audit 14b): record cards that fire only on the HRHB "attack" answer.
    'prozor_attack_oct_1992',
    'gv_attack_jan_1993',
    'busovaca_attack_jan_1993',
];
/** Gate 2: the HRHB decisions and their attack record cards. */
const HRHB_DECISIONS: Array<{ id: string; record: string; flag: string }> = [
    { id: 'hvo_arbih_tensions_rise_1992', record: 'prozor_attack_oct_1992', flag: 'prozor_attack_ordered_1992' },
    { id: 'gv_attack_1993', record: 'gv_attack_jan_1993', flag: 'gv_attack_ordered_1993' },
    { id: 'busovaca_attack_1993', record: 'busovaca_attack_jan_1993', flag: 'busovaca_attack_ordered_1993' },
];
const REPLACED_IDS = ['hvo_arbih_tensions_rise_1992', 'gornji_vakuf_clashes_1993'];
/** Merge prep (§575): I2 is baked unmarked with I4, whose pressure reads it, so it loads with the flag OFF too. */
const BAKED_NEW_IDS = ['novi_travnik_fighting_1992'];

function byId(events: EventDefinition[]): Map<string, EventDefinition> {
    return new Map(events.map((e) => [e.id, e]));
}

function allEffects(ev: EventDefinition): EventEffect[] {
    return [ev.effect, ...(ev.effects ?? []), ...(ev.response_options ?? []).flatMap((o) => o.effects)];
}

function makeState(alliance: number, tension: number, turn: number): GameState {
    const state = {
        schema_version: CURRENT_SCHEMA_VERSION,
        meta: { turn, seed: 'onset-incidents-test', phase: 'war', referendum_held: true, war_start_turn: 1 },
        factions: [],
        political: { war_alliance_rbih_hrhb: alliance } as any,
        military: { formations: {}, front_segments: {}, front_posture: {}, front_posture_regions: {}, front_pressure: {}, militia_pools: {} } as any,
    } as unknown as GameState;
    ensureRbihHrhbState(state);
    state.political.rbih_hrhb_state!.prewar_tension = tension;
    return state;
}

afterEach(() => setAllianceOnsetIncidentsOverride(null));

describe('O2 flag', () => {
    it('is default ON since the §574 flip and reads the env', () => {
        const prev = process.env.AWWV_ALLIANCE_ONSET_INCIDENTS;
        delete process.env.AWWV_ALLIANCE_ONSET_INCIDENTS;
        expect(isAllianceOnsetIncidentsEnabled()).toBe(true);
        process.env.AWWV_ALLIANCE_ONSET_INCIDENTS = '1';
        expect(isAllianceOnsetIncidentsEnabled()).toBe(true);
        for (const off of ['0', 'false', 'off', 'no', ' OFF ']) {
            process.env.AWWV_ALLIANCE_ONSET_INCIDENTS = off;
            expect(isAllianceOnsetIncidentsEnabled()).toBe(false);
        }
        if (prev === undefined) delete process.env.AWWV_ALLIANCE_ONSET_INCIDENTS;
        else process.env.AWWV_ALLIANCE_ONSET_INCIDENTS = prev;
    });
});

describe('O2 catalog', () => {
    it('OFF: no incident row loads except the baked I2; Prozor and Gornji Vakuf are the baked O2 rows (§574 flip, §575 bake)', () => {
        setAllianceOnsetIncidentsOverride(false);
        const events = loadEventDefinitions(0);
        const m = byId(events);
        for (const id of NEW_IDS) expect(m.has(id)).toBe(BAKED_NEW_IDS.includes(id));
        expect(events.some((e) => e.engine_flag !== undefined)).toBe(false);
        const prozor = m.get('hvo_arbih_tensions_rise_1992')!;
        expect(prozor.title).toBe('Stand-off at Prozor');
        expect(prozor.effect.kind).toBe('narrative');
        const gv = m.get('gornji_vakuf_clashes_1993')!;
        expect(gv.title).toBe('Ultimatum at Gornji Vakuf');
        expect(gv.effect.kind).toBe('narrative');
    });

    it('the flip baked I8 in place; merge prep baked I4 in place with I2, the row its pressure reads (§575)', () => {
        const file = (f: string) => readFileSync(resolve(__dirname, '..', 'data', 'scenarios', 'events', `${f}.json`), 'utf8');
        for (const f of ['war_1992', 'war_1993']) {
            expect(file(f)).not.toContain('__onset');
            expect(file(f)).not.toContain('replaces_event_id');
        }
        const w92 = JSON.parse(file('war_1992'));
        const rows: EventDefinition[] = Array.isArray(w92) ? w92 : (w92.events ?? Object.values(w92).find(Array.isArray));
        const i4 = rows.find((e) => e.id === 'hvo_arbih_tensions_rise_1992')!;
        expect(i4.engine_flag).toBeUndefined();
        expect(JSON.stringify((i4 as any).pressure)).toContain('novi_travnik_fighting_1992');
        const i2 = rows.find((e) => e.id === 'novi_travnik_fighting_1992')!;
        expect(i2.engine_flag).toBeUndefined();
        expect(rows.findIndex((e) => e.id === 'novi_travnik_fighting_1992')).toBe(rows.indexOf(i4) + 1);
    });

    it('ON: the incidents load, and the two replaced ids carry the O2 rows', () => {
        setAllianceOnsetIncidentsOverride(false);
        const off = loadEventDefinitions(0);
        setAllianceOnsetIncidentsOverride(true);
        const on = loadEventDefinitions(0);
        expect(on.length).toBe(off.length + NEW_IDS.length - BAKED_NEW_IDS.length);
        const m = byId(on);
        for (const id of [...NEW_IDS, ...REPLACED_IDS]) expect(m.has(id)).toBe(true);
        expect(on.some((e) => e.id.endsWith('__onset'))).toBe(false);

        const prozor = m.get('hvo_arbih_tensions_rise_1992')!;
        expect(prozor.title).toBe('Stand-off at Prozor');
        expect(prozor.effect.kind).toBe('narrative');
        expect(prozor.response_options!.find((o) => o.id === 'order_attack')!.effects)
            .toEqual([{ kind: 'alliance_tension_release', share: 0.12, max: 0.04 }]);
        expect(prozor.dimension_shifts).toBeUndefined();
        expect(prozor.sets_flags).toEqual({ hvo_arbih_tensions_rising: true });

        const gv = m.get('gornji_vakuf_clashes_1993')!;
        expect(gv.effect.kind).toBe('narrative');
        const escalate = gv.response_options!.find((o) => o.id === 'escalate')!;
        expect(escalate.effects).toContainEqual({ kind: 'alliance_tension_release', share: 0.4, max: 0.12 });
        expect(escalate.effects.some((e) => e.kind === 'alliance_change')).toBe(false);
    });

    it('ON: no incident row changes territory or books a war crime (Ring 3; design §3)', () => {
        setAllianceOnsetIncidentsOverride(true);
        const m = byId(loadEventDefinitions(0));
        for (const id of [...NEW_IDS, ...REPLACED_IDS]) {
            const kinds = allEffects(m.get(id)!).map((e) => e.kind);
            expect(kinds).not.toContain('control_change');
            expect(kinds).not.toContain('humanitarian_impact');
        }
    });

    it('ON: the I3 Hold description carries no harm text; I3b carries the record, with no options', () => {
        setAllianceOnsetIncidentsOverride(true);
        const m = byId(loadEventDefinitions(0));
        const i3 = m.get('ahmici_roadblock_1992')!;
        expect(i3.historical_default_response_id).toBe('hold_roadblock');
        const hold = i3.response_options!.find((o) => o.id === 'hold_roadblock')!;
        expect(hold.description).toBe('HVO forces will try to clear the roadblock by force.');
        expect(hold.sets_flags).toEqual({ ahmici_roadblock_held_1992: true });
        const i3b = m.get('ahmici_attack_oct_1992')!;
        expect(i3b.response_options).toBeUndefined();
        expect(i3b.effect.kind).toBe('narrative');
        expect(i3b.effects).toBeUndefined();
        expect(i3b.trigger.condition).toEqual({ type: 'flag_equals', flag: 'ahmici_roadblock_held_1992', value: true });
    });
});

describe('resolveEngineFlagRows', () => {
    const base = (id: string, extra: Partial<EventDefinition> = {}): EventDefinition =>
        ({ id, trigger: {}, effect: { kind: 'narrative', text: id }, ...extra }) as EventDefinition;

    it('returns the same rows in the same order with no marked rows', () => {
        const rows = [base('a'), base('b')];
        const out = resolveEngineFlagRows(rows);
        expect(out).toEqual(rows);
        expect(out[0]).toBe(rows[0]);
    });

    it('ON: a replacement takes the replaced id and place', () => {
        setAllianceOnsetIncidentsOverride(true);
        const rows = [base('a'), base('b'), base('b2', { engine_flag: ALLIANCE_ONSET_INCIDENTS_FLAG, replaces_event_id: 'b' }), base('c', { engine_flag: ALLIANCE_ONSET_INCIDENTS_FLAG })];
        expect(resolveEngineFlagRows(rows).map((e) => `${e.id}:${(e.effect as any).text}`)).toEqual(['a:a', 'b:b2', 'c:c']);
        setAllianceOnsetIncidentsOverride(false);
        expect(resolveEngineFlagRows(rows).map((e) => e.id)).toEqual(['a', 'b']);
    });

    it('fails on an unknown flag, a missing target, or a replacement without a flag', () => {
        setAllianceOnsetIncidentsOverride(true);
        expect(() => resolveEngineFlagRows([base('a', { engine_flag: 'AWWV_NOPE' })])).toThrow(/unknown engine_flag/);
        expect(() => resolveEngineFlagRows([base('a', { engine_flag: ALLIANCE_ONSET_INCIDENTS_FLAG, replaces_event_id: 'zz' })])).toThrow(/no such event/);
        expect(() => resolveEngineFlagRows([base('a', { replaces_event_id: 'b' }), base('b')])).toThrow(/needs engine_flag/);
    });
});

describe('alliance_tension_ease', () => {
    it('eases the store and leaves the meter', () => {
        const s = makeState(0.3, 0.2, 30);
        applyEventEffects(s, [{ kind: 'alliance_tension_ease', amount: 0.05 }]);
        expect(s.political.war_alliance_rbih_hrhb).toBe(0.3);
        expect(s.political.rbih_hrhb_state!.prewar_tension).toBeCloseTo(0.15, 12);
        applyEventEffects(s, [{ kind: 'alliance_tension_ease', amount: 1 }]);
        expect(s.political.rbih_hrhb_state!.prewar_tension).toBe(0);
    });

    it('is a no-op on an empty store', () => {
        const s = makeState(0.3, 0, 30);
        const before = JSON.stringify(s);
        applyEventEffects(s, [{ kind: 'alliance_tension_ease', amount: 0.05 }]);
        expect(JSON.stringify(s)).toBe(before);
    });
});

describe('I9/I10 priority shift (panel: objective only, no war-crimes or displacement write)', () => {
    it('applying the I10 effects writes only the meter, the store and the priority shift', () => {
        setAllianceOnsetIncidentsOverride(true);
        const i10 = byId(loadEventDefinitions(0)).get('busovaca_attack_1993')!;
        const attack = i10.response_options!.find((o) => o.id === 'order_attack')!;
        const s = makeState(0.1, 0.3, 42);
        const before = JSON.parse(JSON.stringify(s));
        applyEventEffects(s, [i10.effect, ...(i10.effects ?? []), ...attack.effects]);
        const after = JSON.parse(JSON.stringify(s));
        expect(after.political.war_alliance_rbih_hrhb).toBeCloseTo(0.02, 12);
        expect(after.political.rbih_hrhb_state.prewar_tension).toBeCloseTo(0.22, 12);
        expect(after.military.bot_priority_shifts).toHaveLength(1);
        expect(after.military.bot_priority_shifts[0]).toMatchObject({ faction: 'HRHB', add_objectives: ['busovaca'] });
        delete after.military.bot_priority_shifts;
        after.political.war_alliance_rbih_hrhb = before.political.war_alliance_rbih_hrhb;
        after.political.rbih_hrhb_state.prewar_tension = before.political.rbih_hrhb_state.prewar_tension;
        expect(after).toEqual(before);
    });
});

describe('Gate 2 (audit 14b, §570/§571): I4, I9 and I10 are HRHB decisions; the attack is narrated only on record cards', () => {
    const rng = () => { throw new Error('rng'); };
    const readinessStep = warPhases.find((phase) => phase.name === 'update-event-readiness')!;
    const step = warPhases.find((phase) => phase.name === 'evaluate-events')!;
    type PauseHook = (state: GameState, decisions: PendingEventDecision[]) => Promise<void> | void;

    async function runStep(state: GameState, defs: EventDefinition[], hook?: PauseHook): Promise<void> {
        const context = {
            state,
            rng,
            input: { seed: 's', eventDefinitions: defs, ...(hook ? { onPlayerDecisionsPending: hook } : {}) },
            report: { seed: 's', phases: [] },
        } as unknown as TurnContext;
        await readinessStep.run(context);
        await step.run(context);
    }

    function liveState(turn: number, player: string | null): GameState {
        const s = makeState(0.3, 0.4, turn);
        (s.meta as any).turn = turn;
        if (player) {
            (s.meta as any).player_faction = player;
            (s.meta as any).autonomy_level = 1;
        }
        (s.military as any).fired_event_ids = [];
        (s as any).displacement = {};
        return s;
    }

    /** The shipped decision and record rows, with the decision's trigger reduced to its first turn. */
    function pair(m: Map<string, EventDefinition>, d: { id: string; record: string }): EventDefinition[] {
        const dec = m.get(d.id)!;
        const turn = dec.trigger.turn_min!;
        const { pressure: _p, ...rest } = dec;
        return [{ ...rest, trigger: { turn_min: turn, turn_max: turn, phase: 'war' } } as EventDefinition, m.get(d.record)!];
    }

    it('each is an HRHB decision whose historical default is the attack; hold back releases nothing and costs HRHB cohesion 2', () => {
        setAllianceOnsetIncidentsOverride(true);
        const m = byId(loadEventDefinitions(0));
        for (const d of HRHB_DECISIONS) {
            const ev = m.get(d.id)!;
            expect(ev.responding_faction).toBe('HRHB');
            expect(ev.requires_player_response).toBe(true);
            expect(ev.historical_default_response_id).toBe('order_attack');
            expect(ev.effect.kind).toBe('narrative');
            expect(ev.effects).toBeUndefined();
            const attack = ev.response_options!.find((o) => o.id === 'order_attack')!;
            expect(attack.effects.some((e) => e.kind === 'alliance_tension_release')).toBe(true);
            expect(attack.sets_flags).toEqual({ [d.flag]: true });
            const hold = ev.response_options!.find((o) => o.id === 'hold_back')!;
            expect(hold.effects).toEqual([]);
            expect(hold.sets_flags).toBeUndefined();
            expect(hold.dimension_shifts).toEqual([{ faction: 'HRHB', dimension: 'internal_cohesion', delta: -2 }]);
        }
    });

    it('the record cards carry the attack narration: no options, a narrative effect only, same turn, gated on the attack flag', () => {
        setAllianceOnsetIncidentsOverride(true);
        const m = byId(loadEventDefinitions(0));
        for (const d of HRHB_DECISIONS) {
            const rec = m.get(d.record)!;
            expect(rec.response_options).toBeUndefined();
            expect(rec.effect.kind).toBe('narrative');
            expect(rec.effects).toBeUndefined();
            expect(rec.same_turn_requires_events).toBe(true);
            expect(rec.trigger.requires_events).toEqual([d.id]);
            expect(rec.trigger.condition).toEqual({ type: 'flag_equals', flag: d.flag, value: true });
        }
    });

    it('the pre-choice text narrates no attack, shelling, burning, killing or flight', () => {
        setAllianceOnsetIncidentsOverride(true);
        const m = byId(loadEventDefinitions(0));
        for (const d of HRHB_DECISIONS) {
            const ev = m.get(d.id)!;
            const shown = [ev.title, ev.narrative, ev.staff_assessment ?? '', ev.source_note ?? '',
                ...ev.response_options!.map((o) => o.description ?? '')].join(' ');
            expect(shown).not.toMatch(/shell|burn|kill|flee|fled|arrest|Dusina|Kaonik|attacks |attacked|record card/i);
        }
        // I8 (panel 14b Q5): its pre-choice text no longer narrates the 18 January attack.
        const i8 = m.get('gornji_vakuf_clashes_1993')!;
        expect([i8.title, i8.narrative, i8.staff_assessment ?? ''].join(' ')).not.toMatch(/18 January|attacked|Fighting Erupts/i);
    });

    it('I6 follows the Prozor attack record and I9 follows an enforced ultimatum (I8 "escalate")', () => {
        setAllianceOnsetIncidentsOverride(true);
        const m = byId(loadEventDefinitions(0));
        expect(m.get('sarajevo_restraint_1992')!.trigger.requires_events).toEqual(['prozor_attack_oct_1992']);
        const escalate = m.get('gornji_vakuf_clashes_1993')!.response_options!.find((o) => o.id === 'escalate')!;
        expect(escalate.sets_flags).toEqual({ gv_ultimatum_enforced_1993: true });
        expect(JSON.stringify(m.get('gv_attack_1993')!.trigger.condition))
            .toContain('{"type":"flag_equals","flag":"gv_ultimatum_enforced_1993","value":true}');
        expect(JSON.stringify(m.get('busovaca_attack_1993')!.trigger.condition)).not.toContain('gv_ultimatum_enforced_1993');
    });

    it('headless: the bot answers "attack" and the record card fires the same turn', async () => {
        setAllianceOnsetIncidentsOverride(true);
        const m = byId(loadEventDefinitions(0));
        for (const d of HRHB_DECISIONS) {
            const defs = pair(m, d);
            const s = liveState(defs[0].trigger.turn_min!, null);
            await runStep(s, defs);
            expect(s.military.fired_event_ids).toEqual([d.id, d.record]);
            expect(s.military.event_decision_log).toEqual([
                expect.objectContaining({ event_id: d.id, response_id: 'order_attack', faction: 'HRHB' }),
            ]);
            expect(s.political.rbih_hrhb_state!.prewar_tension).toBeLessThan(0.4);
        }
    });

    it('a human HRHB who holds back: no release, no record card, HRHB internal_cohesion -2', async () => {
        setAllianceOnsetIncidentsOverride(true);
        const m = byId(loadEventDefinitions(0));
        for (const d of HRHB_DECISIONS) {
            const defs = pair(m, d);
            const s = liveState(defs[0].trigger.turn_min!, 'HRHB');
            let shown: PendingEventDecision | undefined;
            await runStep(s, defs, (working, decisions) => {
                shown = decisions.find((x) => x.event_id === d.id);
                resolveEventDecision(working, d.id, 'hold_back');
            });
            expect(shown?.faction).toBe('HRHB');
            expect(s.military.fired_event_ids).toEqual([d.id]);
            expect(s.military.event_flags?.[d.flag]).toBeUndefined();
            expect(s.political.rbih_hrhb_state!.prewar_tension).toBe(0.4);
            expect(s.political.war_alliance_rbih_hrhb).toBe(0.3);
        }
    });

    it('a human HRHB who orders the attack at the pause: the record card fires the same turn (panel 14b round 2)', async () => {
        setAllianceOnsetIncidentsOverride(true);
        const m = byId(loadEventDefinitions(0));
        for (const d of HRHB_DECISIONS) {
            const defs = pair(m, d);
            const s = liveState(defs[0].trigger.turn_min!, 'HRHB');
            await runStep(s, defs, (working) => {
                resolveEventDecision(working, d.id, 'order_attack');
            });
            expect(s.military.fired_event_ids).toEqual([d.id, d.record]);
            expect(s.military.event_flags?.[d.flag]).toBe(true);
            expect(s.military.event_decision_log).toEqual([
                expect.objectContaining({ event_id: d.id, response_id: 'order_attack', faction: 'HRHB' }),
            ]);
            expect(s.political.rbih_hrhb_state!.prewar_tension).toBeLessThan(0.4);
        }
    });

    it('I8 "negotiate" leaves no enforced-ultimatum flag, so the I9 decision and its record never fire; "escalate" lets them fire', async () => {
        setAllianceOnsetIncidentsOverride(true);
        const m = byId(loadEventDefinitions(0));
        // I8 reduced to fire at t41 (its pressure and requires_enabled opener gate are not under test here).
        const { pressure: _p8, requires_enabled: _r8, ...i8rest } = m.get('gornji_vakuf_clashes_1993')!;
        const i8 = { ...i8rest, trigger: { turn_min: 41, turn_max: 41, phase: 'war' } } as EventDefinition;
        const { pressure: _p9, ...i9rest } = m.get('gv_attack_1993')!;
        // The shipped I9 trigger, keeping its I8 link and flag gate (the territory and week clauses are not under test here).
        const i9 = {
            ...i9rest,
            trigger: {
                turn_min: 42, turn_max: 42, phase: 'war', requires_events: ['gornji_vakuf_clashes_1993'],
                condition: { type: 'flag_equals', flag: 'gv_ultimatum_enforced_1993', value: true },
            },
        } as EventDefinition;
        for (const answer of ['negotiate', 'escalate'] as const) {
            const s = liveState(41, 'HRHB');
            await runStep(s, [i8], (working) => { resolveEventDecision(working, 'gornji_vakuf_clashes_1993', answer); });
            (s.meta as any).turn = 42;
            await runStep(s, [i9, m.get('gv_attack_jan_1993')!]);
            expect(s.military.fired_event_ids).toEqual(answer === 'negotiate'
                ? ['gornji_vakuf_clashes_1993']
                : ['gornji_vakuf_clashes_1993', 'gv_attack_1993', 'gv_attack_jan_1993']);
        }
    });

    it('a hands-off human HRHB (silence) gets the historical answer, as headless does', async () => {
        setAllianceOnsetIncidentsOverride(true);
        const m = byId(loadEventDefinitions(0));
        for (const d of HRHB_DECISIONS) {
            const defs = pair(m, d);
            const headless = liveState(defs[0].trigger.turn_min!, null);
            await runStep(headless, defs);
            const live = liveState(defs[0].trigger.turn_min!, 'HRHB');
            await runStep(live, defs);
            expect(live.military.fired_event_ids).toEqual(headless.military.fired_event_ids);
            expect(live.political.rbih_hrhb_state!.prewar_tension).toBe(headless.political.rbih_hrhb_state!.prewar_tension);
        }
    });
});

describe('N7: effect preview copy for the tension effects', () => {
    it('acknowledgement lines keep the space before the signed cap (EN and BCS)', async () => {
        const { formatAcknowledgementEventEffect } = await import('../src/ui/map/App');
        const { setLocale } = await import('../src/ui/map/i18n/index.js');
        try {
            setLocale('en', undefined);
            expect(formatAcknowledgementEventEffect({ kind: 'alliance_tension_release', max: 0.12 })).toBe('RBiH–HRHB alliance: up to -12, from built-up tension');
            expect(formatAcknowledgementEventEffect({ kind: 'alliance_tension_ease' })).toBe('RBiH–HRHB tension eases');
            setLocale('bcs', undefined);
            expect(formatAcknowledgementEventEffect({ kind: 'alliance_tension_release', max: 0.12 })).toBe('Savez RBiH–HRHB: do -12, iz nagomilane napetosti');
            expect(formatAcknowledgementEventEffect({ kind: 'alliance_tension_ease' })).toBe('Napetost RBiH–HRHB popušta');
        } finally {
            setLocale('en', undefined);
        }
    });
});
