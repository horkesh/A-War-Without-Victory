/**
 * ALLIANCE-HOLDS-PREFIRE contract (orchestrator rulings §62.1, §102 and its addendum; the lane C s38
 * §6 panel, 4/4 APPROVE WITH CONDITIONS, whose consolidated conditions are this PR's bar).
 *
 * "An Alliance That Did Not Break" fired at t35 in every hands-off run, before the break it is the
 * alternative to. Its window now opens on the calendar at t57 (about 10 May 1993: Lašva from 16 April,
 * Mostar from 9 May 1993), and it is closed by every live sign of the HVO-ARBiH war: the cards' key
 * `hvo_arbih_war_active`, the engine's own war start (`rbih_hrhb_war_started`) and any fire of
 * `croat_bosniak_war_begins_1993`. "The Silent Drift" is 1992 history (BB1 Ch.31), capped in 1992.
 * The alliance chain reads the live key; the chain events that could only fire on dead keys are retired.
 *
 * Data plus the real trigger evaluator; no simulation is run.
 */
import { describe, it, expect } from 'vitest';
import { loadEventDefinitions } from '../src/sim/events/event_loader.js';
import { triggerMatches } from '../src/sim/events/event_types.js';
import type { EventDefinition } from '../src/sim/events/event_types.js';
import type { GameState } from '../src/state/game_state.js';

const ALL: EventDefinition[] = loadEventDefinitions(0);
const byId = (id: string): EventDefinition => {
    const def = ALL.find((e) => e.id === id);
    if (!def) throw new Error(`missing event ${id}`);
    return def;
};

const HOLDS = 'csq_alliance_holds_past_w35';
const DRIFT = 'csq_alliance_drift_silent_w20';
const SEPARATE = 'csq_separate_track_recovery';
const CAMPS = 'hrhb_camp_exposure_response_1993';
const WAR_EVENT = 'croat_bosniak_war_begins_1993';
const LIVE_KEY = 'hvo_arbih_war_active';
const DEAD_KEYS = ['rbih_hrhb_war_active', 'alliance_low_water_mark_below_0_10', 'croat_bosniak_war_active'];

function stateAt(turn: number, opts: {
    alliance?: number; flags?: Record<string, unknown>; warStartedTurn?: number | null; fireCounts?: Record<string, number>;
} = {}): GameState {
    return {
        meta: { turn, phase: 'war', scenario_start_date: '1992-04-06' },
        political: {
            political_controllers: {},
            war_alliance_rbih_hrhb: opts.alliance ?? 0.5,
            rbih_hrhb_state: { war_started_turn: opts.warStartedTurn ?? null },
        },
        military: {
            formations: {},
            event_flags: opts.flags ?? {},
            event_fire_counts: opts.fireCounts ?? {},
            event_last_fired_turn: {},
            fired_event_ids: [],
        },
    } as unknown as GameState;
}

function flagReads(node: unknown, out: string[] = []): string[] {
    if (Array.isArray(node)) { node.forEach((n) => flagReads(n, out)); return out; }
    if (!node || typeof node !== 'object') return out;
    const obj = node as Record<string, unknown>;
    if (typeof obj.type === 'string' && obj.type.startsWith('flag_') && typeof obj.flag === 'string') out.push(obj.flag);
    for (const [k, v] of Object.entries(obj)) if (k !== 'sets_flags') flagReads(v, out);
    return out;
}

describe('ALLIANCE-HOLDS-PREFIRE: "An Alliance That Did Not Break" (rulings §102)', () => {
    const holds = byId(HOLDS);

    it('opens on the calendar at t57 (about 10 May 1993) with no turn_max; title and ids stay for save compatibility', () => {
        expect(holds.trigger.turn_min).toBe(57);
        expect(holds.trigger.turn_max).toBeUndefined();
        expect(holds.title).toBe('An Alliance That Did Not Break');
        expect(holds.sets_flags).toEqual({ washington_agreement_alt_path: true, alliance_held_past_w35: true });
    });

    it('reads only live keys, and claims no date in its own voice (the date sits in the historical-record sentence)', () => {
        const reads = flagReads(holds.trigger);
        expect(reads).toEqual([LIVE_KEY]);
        expect(holds.narrative).not.toMatch(/week thirty-five|December 1992/);
        expect(holds.narrative).toContain('In the historical record');
        expect(holds.narrative).toContain('Mostar (from 9 May)');
        expect((holds.effect as { text?: string }).text).toBe('RBiH-HRHB alliance survives past mid-May 1993; Washington alt-path opens.');
    });

    it('fires at t57 when the alliance is intact and no sign of the HVO-ARBiH war exists', () => {
        expect(triggerMatches(holds, stateAt(57), 57)).toBe(true);
        expect(triggerMatches(holds, stateAt(120), 120)).toBe(true);
    });

    it('does not fire before t57 (the t35 pre-fire is gone)', () => {
        expect(triggerMatches(holds, stateAt(35), 35)).toBe(false);
        expect(triggerMatches(holds, stateAt(56), 56)).toBe(false);
    });

    it('is closed by each live sign of the war: the cards key, the engine war start, and the war event (S1, R1, Y1)', () => {
        expect(triggerMatches(holds, stateAt(60, { flags: { [LIVE_KEY]: true } }), 60)).toBe(false);
        expect(triggerMatches(holds, stateAt(60, { warStartedTurn: 52 }), 60)).toBe(false);
        expect(triggerMatches(holds, stateAt(60, { fireCounts: { [WAR_EVENT]: 1 } }), 60)).toBe(false);
        // A late post-Washington recovery above 0.2 cannot make it say the alliance "is still holding".
        expect(triggerMatches(holds, stateAt(110, { alliance: 0.6, warStartedTurn: 70 }), 110)).toBe(false);
    });

    it('needs the alliance above 0.2', () => {
        expect(triggerMatches(holds, stateAt(60, { alliance: 0.2 }), 60)).toBe(false);
    });
});

describe('ALLIANCE-HOLDS-PREFIRE: "The Silent Drift" is 1992 history (historian C1-C3, red team R3)', () => {
    const drift = byId(DRIFT);

    it('is re-tiered to Balkan Battlegrounds with the Ch.31 citation, and n.274 only for the Mostar commission', () => {
        expect(drift.source_tier).toBe('balkan_battlegrounds');
        expect(drift.historical_source).toContain('PDF pp.195-196 / printed 158-159');
        expect(drift.source_note).toContain('n.274 (PDF p.205 / printed 168)');
        expect(drift.source_note).toContain('26 October 1992');
        expect(drift.source_note).not.toMatch(/conditional simulation consequence/);
    });

    it('is capped in 1992 and its negation reads the live war key', () => {
        expect(drift.trigger.turn_min).toBe(20);
        expect(drift.trigger.turn_max).toBe(38);
        expect(flagReads(drift.trigger)).toEqual([LIVE_KEY]);
    });

    it('says "no open break", not "no incident"', () => {
        expect((drift.narrative ?? '').startsWith('No declaration, no open break')).toBe(true);
    });
});

describe('ALLIANCE-HOLDS-PREFIRE: the rest of the alliance chain', () => {
    it('separate-track recovery reads the live key', () => {
        expect(flagReads(byId(SEPARATE).trigger)).toContain(LIVE_KEY);
    });

    it('the camps card pressure builds on the live key, and its t76-82 window is unchanged (S3, Y4)', () => {
        const camps = byId(CAMPS);
        expect(camps.trigger.turn_min).toBe(76);
        // AH-1-SIBLINGS (SHDG record, 2026-11-30): the window is keyed on the war's onset instead of
        // turn_max. At the hands-off onset (t43) it is still exactly t76-82.
        expect(camps.trigger.turn_max).toBeUndefined();
        const found: Array<{ min_weeks?: number; max_weeks?: number }> = [];
        const walk = (node: unknown): void => {
            if (!node || typeof node !== 'object') return;
            const n = node as Record<string, unknown>;
            if (n.type === 'week_since_event' && n.event_id === WAR_EVENT) found.push(n);
            for (const v of Object.values(n)) walk(v);
        };
        walk(camps.trigger.condition);
        expect(found).toHaveLength(1);
        const [w] = found;
        expect([Math.max(76, 43 + (w.min_weeks ?? 0)), 43 + (w.max_weeks ?? Infinity)]).toEqual([76, 82]);
        const mods = (camps.pressure?.modifiers ?? []).map((m) => flagReads(m.condition)).flat();
        expect(mods).toEqual([LIVE_KEY]);
    });

    it('retires the events that could only fire on dead keys, the Washington-orphaned overture and the winter audit (Y2, Y3, R4)', () => {
        for (const id of [
            'csq_alliance_revival_after_hostility',
            'csq_alliance_reset_after_rupture',
            'csq_tripartite_federation_overture',
            'csq_winter_held_audit',
        ]) {
            expect(ALL.some((e) => e.id === id), `${id} must stay retired`).toBe(false);
        }
    });

    it('no event in the catalog reads a dead alliance key', () => {
        const offenders = ALL.filter((e) => flagReads(e).some((f) => DEAD_KEYS.includes(f))).map((e) => e.id);
        expect(offenders).toEqual([]);
    });
});
