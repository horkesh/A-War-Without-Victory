/**
 * OS-2 (2026-12-11; orchestrator approval, option B): five 1993 war-crime and pocket cards are keyed on the
 * war's onset with no `turn_max` (rulings §24/§25, kept), so a played war that starts late still produces them.
 * They must never fire once the RBiH-HRHB war has reached a ceasefire or the Washington Agreement, which a
 * late onset could otherwise allow (Stupni Do as late as t121). The guard reads set-once state
 * (`rbih_hrhb_ceasefire_reached`), so it cannot reopen the window after Washington.
 */
import { describe, expect, it } from 'vitest';
import { loadEventDefinitions } from '../src/sim/events/event_loader.js';
import type { EventCondition, EventDefinition } from '../src/sim/events/event_types.js';
import { evaluateCondition, triggerMatches } from '../src/sim/events/event_types.js';
import type { GameState } from '../src/state/game_state.js';
import { CURRENT_SCHEMA_VERSION } from '../src/state/game_state.js';

const ONSET = 'croat_bosniak_war_begins_1993';
const GUARDED = [
    'ahmici_massacre_1993',
    'sovici_doljani_attack_1993',
    'trusina_killings_1993',
    'vitez_kiseljak_pockets_1993',
    'stupni_do_massacre_1993',
    // OS-2b (2026-12-11, panel 8/8): the Ahmići mirror carries the same guard (AH-1-CSQ: fires only where Ahmići can).
    'csq_hvo_central_bosnia_offensive_1993',
] as const;
/** Cards whose trigger has no map or flag gate, so the whole trigger can be evaluated on a bare state. */
const UNGATED = ['sovici_doljani_attack_1993', 'trusina_killings_1993', 'vitez_kiseljak_pockets_1993'] as const;

const registry = loadEventDefinitions(0);
function card(id: string): EventDefinition {
    const def = registry.find((row) => row.id === id);
    if (!def) throw new Error(`missing event ${id}`);
    return def;
}

function guardClause(def: EventDefinition): EventCondition {
    const c = def.trigger.condition as EventCondition & { conditions?: EventCondition[] };
    const all = c?.type === 'and' && Array.isArray(c.conditions) ? c.conditions : [c];
    const found = all.find((entry) => entry?.type === 'rbih_hrhb_ceasefire_reached');
    if (!found) throw new Error(`${def.id} has no rbih_hrhb_ceasefire_reached clause`);
    return found;
}

function stateAt(
    turn: number,
    onset: number,
    rhs: { ceasefire_since_turn?: number | null; washington_signed?: boolean } | null,
): GameState {
    return {
        schema_version: CURRENT_SCHEMA_VERSION,
        meta: { turn, seed: 'os2-ceasefire-guard', phase: 'war' },
        military: {
            formations: {},
            fired_event_ids: [ONSET],
            event_last_fired_turn: { [ONSET]: onset },
            event_flags: {},
        },
        political: {
            political_controllers: {},
            ...(rhs ? { rbih_hrhb_state: { war_started_turn: onset - 1, ceasefire_active: rhs.ceasefire_since_turn != null, ceasefire_since_turn: rhs.ceasefire_since_turn ?? null, washington_signed: rhs.washington_signed ?? false } } : {}),
        },
        factions: [],
        displacement: {},
    } as unknown as GameState;
}

describe('OS-2: 1993 war cards never fire after the RBiH-HRHB ceasefire', () => {
    it.each(GUARDED)('%s carries the guard and still has no turn_max (§24/§25 kept)', (id) => {
        const def = card(id);
        expect(def.trigger.turn_max).toBeUndefined();
        expect(guardClause(def)).toEqual({ type: 'rbih_hrhb_ceasefire_reached', value: false });
    });

    it.each(GUARDED)('%s guard passes before the ceasefire and fails once it is reached, by either record', (id) => {
        const clause = guardClause(card(id));
        expect(evaluateCondition(clause, stateAt(90, 80, null))).toBe(true);
        expect(evaluateCondition(clause, stateAt(90, 80, { ceasefire_since_turn: null, washington_signed: false }))).toBe(true);
        expect(evaluateCondition(clause, stateAt(90, 80, { ceasefire_since_turn: 89 }))).toBe(false);
        expect(evaluateCondition(clause, stateAt(90, 80, { ceasefire_since_turn: null, washington_signed: true }))).toBe(false);
    });

    it.each(UNGATED)('%s fires in a late war before the ceasefire and never after it', (id) => {
        const def = card(id);
        const onset = 80;
        // First turn the onset-relative window admits for a t80 onset.
        let open = -1;
        for (let turn = onset; turn <= onset + 30; turn++) {
            if (triggerMatches(def, stateAt(turn, onset, null), turn)) { open = turn; break; }
        }
        expect(open, `${id} never opens for a t80 onset`).toBeGreaterThan(0);
        expect(triggerMatches(def, stateAt(open, onset, { ceasefire_since_turn: null }), open)).toBe(true);
        for (let turn = open; turn <= onset + 30; turn++) {
            expect(triggerMatches(def, stateAt(turn, onset, { ceasefire_since_turn: open - 1 }), turn), `${id} t${turn}`).toBe(false);
            expect(triggerMatches(def, stateAt(turn, onset, { ceasefire_since_turn: null, washington_signed: true }), turn), `${id} t${turn}`).toBe(false);
        }
    });
});
