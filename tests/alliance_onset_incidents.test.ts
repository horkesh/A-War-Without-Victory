/**
 * O2 AWWV_ALLIANCE_ONSET_INCIDENTS (engine audit 14, §564): the sourced onset incidents I1-I10.
 * Design: AWWV-coordination evidence/engine_audit_12/onset_design.md §1, §7; text cleared by the
 * sensitive-history panel (evidence/engine_audit_14/panel.md, 4/4 ACCEPT).
 */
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
import type { EventDefinition, EventEffect } from '../src/sim/events/event_types.js';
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
];
const REPLACED_IDS = ['hvo_arbih_tensions_rise_1992', 'gornji_vakuf_clashes_1993'];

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
    it('is default OFF and reads the env', () => {
        const prev = process.env.AWWV_ALLIANCE_ONSET_INCIDENTS;
        delete process.env.AWWV_ALLIANCE_ONSET_INCIDENTS;
        expect(isAllianceOnsetIncidentsEnabled()).toBe(false);
        process.env.AWWV_ALLIANCE_ONSET_INCIDENTS = '1';
        expect(isAllianceOnsetIncidentsEnabled()).toBe(true);
        process.env.AWWV_ALLIANCE_ONSET_INCIDENTS = 'off';
        expect(isAllianceOnsetIncidentsEnabled()).toBe(false);
        if (prev === undefined) delete process.env.AWWV_ALLIANCE_ONSET_INCIDENTS;
        else process.env.AWWV_ALLIANCE_ONSET_INCIDENTS = prev;
    });
});

describe('O2 catalog', () => {
    it('OFF: no incident row loads and the replaced rows are the pre-O2 rows', () => {
        setAllianceOnsetIncidentsOverride(false);
        const events = loadEventDefinitions(0);
        const m = byId(events);
        for (const id of NEW_IDS) expect(m.has(id)).toBe(false);
        expect(events.some((e) => e.engine_flag !== undefined)).toBe(false);
        expect(m.get('hvo_arbih_tensions_rise_1992')!.effect).toEqual({ kind: 'alliance_change', delta: -0.1 });
        expect(m.get('gornji_vakuf_clashes_1993')!.effect).toEqual({ kind: 'alliance_change', delta: -0.15 });
    });

    it('ON: the incidents load, and the two replaced ids carry the O2 rows', () => {
        setAllianceOnsetIncidentsOverride(false);
        const off = loadEventDefinitions(0);
        setAllianceOnsetIncidentsOverride(true);
        const on = loadEventDefinitions(0);
        expect(on.length).toBe(off.length + NEW_IDS.length);
        const m = byId(on);
        for (const id of [...NEW_IDS, ...REPLACED_IDS]) expect(m.has(id)).toBe(true);
        expect(on.some((e) => e.id.endsWith('__onset'))).toBe(false);

        const prozor = m.get('hvo_arbih_tensions_rise_1992')!;
        expect(prozor.title).toBe('The HVO takes Prozor');
        expect(prozor.effect).toEqual({ kind: 'alliance_tension_release', share: 0.12, max: 0.04 });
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
        const s = makeState(0.1, 0.3, 42);
        const before = JSON.parse(JSON.stringify(s));
        applyEventEffects(s, [i10.effect, ...(i10.effects ?? [])]);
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
