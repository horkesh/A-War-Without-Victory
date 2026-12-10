/**
 * AH-1-CSQ + AH-1-SIBLINGS (rulings §24, §25; lane C s45 8-seat bright-line sitting, 8/8 GO).
 *
 * The 1993 Croat-Bosniak war cards are keyed on the onset event
 * `croat_bosniak_war_begins_1993` (t43 hands-off in both modes on main a9d357a02) instead of
 * fixed calendar windows, so a played war that starts late never leaves a card dead or
 * dated falsely. Rule: the authored `turn_min` stays (it is the candidate sort key, so the
 * fire order and the 188w hash are unchanged, and it is the historical floor), `turn_max` is
 * gone, and a `week_since_event(onset)` clause bounds the window from the onset.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { loadEventDefinitions } from '../src/sim/events/event_loader.js';
import type { EventCondition, EventDefinition } from '../src/sim/events/event_types.js';
import { evaluateCondition, triggerMatches } from '../src/sim/events/event_types.js';
import type { GameState } from '../src/state/game_state.js';
import { CURRENT_SCHEMA_VERSION } from '../src/state/game_state.js';
import { effectiveTickerTurn, getTickerEventsForTurn, onDate, PHASE0_TICKER_EVENTS } from '../src/ui/warroom/content/ticker_events.js';
import { withoutComments } from './helpers/sourceComments.js';

const ONSET = 'croat_bosniak_war_begins_1993';
const HANDS_OFF_ONSET = 43;

/** Card → its window's first turn hands-off (`turn_min`). Fire turns re-measured on main
 *  f14537449's pins (row B), hist = emer, lane C s50; unchanged from s45's pog3 table except Bugojno. */
const KEYED_CARDS: ReadonlyArray<readonly [string, number]> = [
    ['csq_hvo_central_bosnia_offensive_1993', 54], // fired 54
    ['sovici_doljani_attack_1993', 54], // fired 54
    ['trusina_killings_1993', 54], // fired 54
    ['vitez_kiseljak_pockets_1993', 55], // fired 55
    ['battle_of_travnik_1993', 60], // map-gated, never fires hands-off (puticevo_2 never flips)
    ['hvo_detention_camps_1993', 63], // fired 63
    ['maglaj_enclave_blockade_1993', 65], // fired 65
    ['battle_of_bugojno_1993', 66], // map-gated: on main 1500e5d75 medini is RBiH from t73, fired 74 (the window's last turn; slack 0, §152)
    ['stupni_do_massacre_1993', 81], // fired 81
    ['hrhb_camp_exposure_response_1993', 76], // window opens 76, fired 77
];

const registry = loadEventDefinitions(0);
function card(id: string): EventDefinition {
    const def = registry.find((row) => row.id === id);
    if (!def) throw new Error(`missing event ${id}`);
    return def;
}

function clauses(condition: EventCondition | undefined): EventCondition[] {
    if (!condition) return [];
    const c = condition as EventCondition & { conditions?: EventCondition[] };
    return c.type === 'and' && Array.isArray(c.conditions) ? c.conditions : [condition];
}

function onsetClause(def: EventDefinition): { min_weeks?: number; max_weeks?: number } & EventCondition {
    const found = clauses(def.trigger.condition).find(
        (c) => c.type === 'week_since_event' && (c as { event_id?: string }).event_id === ONSET,
    );
    if (!found) throw new Error(`${def.id} has no week_since_event(${ONSET}) clause`);
    return found as { min_weeks?: number; max_weeks?: number } & EventCondition;
}

/** The turns the window admits for a given onset: [max(turn_min, onset+min), onset+max]. */
function windowFor(def: EventDefinition, onset: number): [number, number] {
    const w = onsetClause(def);
    const low = Math.max(def.trigger.turn_min ?? 0, onset + (w.min_weeks ?? 0));
    const high = onset + (w.max_weeks ?? Number.MAX_SAFE_INTEGER);
    return [low, high];
}

function stateAt(turn: number, onset: number | null): GameState {
    return {
        schema_version: CURRENT_SCHEMA_VERSION,
        meta: { turn, seed: 'war-cards-1993', phase: 'war' },
        military: {
            formations: {},
            fired_event_ids: onset == null ? [] : [ONSET],
            event_last_fired_turn: onset == null ? {} : { [ONSET]: onset },
            event_flags: {},
        },
        political: { political_controllers: {} },
        factions: [],
        displacement: {},
    } as unknown as GameState;
}

describe('1993 war cards: onset-relative windows', () => {
    it.each(KEYED_CARDS)('%s keeps turn_min, drops turn_max, is once, and is keyed on the onset', (id, firstTurn) => {
        const def = card(id);
        expect(def.once).toBe(true);
        expect(def.trigger.turn_max).toBeUndefined();
        expect(def.trigger.turn_min).toBe(firstTurn);
        if (id !== 'hrhb_camp_exposure_response_1993') expect(def.trigger.requires_events).toContain(ONSET);
        onsetClause(def);
    });

    it.each(KEYED_CARDS)('%s opens hands-off (onset t43) exactly at its measured first turn', (id, firstTurn) => {
        const [low, high] = windowFor(card(id), HANDS_OFF_ONSET);
        expect(low).toBe(firstTurn);
        expect(high).toBeGreaterThanOrEqual(low);
    });

    it.each(KEYED_CARDS)('%s is never dead for any legal onset t40-t80', (id) => {
        for (let onset = 40; onset <= 80; onset++) {
            const [low, high] = windowFor(card(id), onset);
            expect(high, `${id} onset t${onset}`).toBeGreaterThanOrEqual(low);
        }
    });

    it.each(KEYED_CARDS)('%s follows a late onset (t80) instead of its calendar week', (id) => {
        // A window opening on the onset turn itself still fires the week after: candidates are
        // collected before any event fires (AH-1 record), so the onset is not yet recorded then.
        const [low, high] = windowFor(card(id), 80);
        expect(low).toBeGreaterThanOrEqual(80);
        expect(high).toBeGreaterThan(80);
    });

    it.each(KEYED_CARDS)('%s onset clause is false until the onset has fired', (id) => {
        const clause = onsetClause(card(id));
        const [low] = windowFor(card(id), HANDS_OFF_ONSET);
        expect(evaluateCondition(clause, stateAt(low, null))).toBe(false);
        expect(evaluateCondition(clause, stateAt(low, HANDS_OFF_ONSET))).toBe(true);
    });

    it('the evaluator admits an ungated card exactly on its onset-relative window', () => {
        const def = card('vitez_kiseljak_pockets_1993');
        for (const onset of [43, 70]) {
            const [low, high] = windowFor(def, onset);
            expect(triggerMatches(def, stateAt(low - 1, onset), low - 1)).toBe(false);
            expect(triggerMatches(def, stateAt(low, onset), low)).toBe(true);
            expect(triggerMatches(def, stateAt(high, onset), high)).toBe(true);
            expect(triggerMatches(def, stateAt(high + 1, onset), high + 1)).toBe(false);
        }
    });

    it('the Ahmići-day cluster shares the Ahmići card window (AH-1: turn_min 54, max_weeks 16)', () => {
        const ahmici = card('ahmici_massacre_1993');
        for (const id of ['csq_hvo_central_bosnia_offensive_1993', 'sovici_doljani_attack_1993', 'trusina_killings_1993']) {
            for (const onset of [40, 43, 60, 80]) {
                const [aLow, aHigh] = windowFor(ahmici, onset);
                expect([id, onset, ...windowFor(card(id), onset)]).toEqual([id, onset, Math.max(aLow, 54), aHigh]);
            }
        }
    });
});

describe('csq Ahmići card: only where the Ahmići card\'s own map and flag conditions hold', () => {
    function csqState(opts: { vitez?: string; tension?: boolean }): GameState {
        const state = stateAt(54, HANDS_OFF_ONSET);
        state.military.event_flags = {
            hrhb_political_goal: 'croat_republic',
            ...(opts.tension === false ? {} : { hvo_arbih_tensions_rising: true }),
        };
        (state.political as { war_alliance_rbih_hrhb?: number }).war_alliance_rbih_hrhb = -0.5;
        state.political.political_controllers = { 'op:vitez:vitez_2': (opts.vitez ?? 'HRHB') as never };
        return state;
    }
    const csq = card('csq_hvo_central_bosnia_offensive_1993');

    it('fires at t54 with Vitez held and the tension flag set', () => {
        expect(triggerMatches(csq, csqState({}), 54)).toBe(true);
    });
    it('does not fire where the HVO does not hold Ahmići', () => {
        expect(triggerMatches(csq, csqState({ vitez: 'RBiH' }), 54)).toBe(false);
    });
    it('does not fire without the tension flag the Ahmići card requires', () => {
        expect(triggerMatches(csq, csqState({ tension: false }), 54)).toBe(false);
    });
});

describe('Bugojno: a capture a week or two late still shows (§141 delta sitting, max_weeks 29 → 31)', () => {
    const bugojno = card('battle_of_bugojno_1993');
    function bugojnoState(turn: number, holder: string): GameState {
        const state = stateAt(turn, HANDS_OFF_ONSET);
        state.political.political_controllers = { 'op:bugojno:medini': holder as never };
        return state;
    }

    it('fires at t72 with medini RBiH (the s50 main f14537449, medini RBiH from t71), not with medini HRHB', () => {
        expect(triggerMatches(bugojno, bugojnoState(72, 'RBiH'), 72)).toBe(true);
        expect(triggerMatches(bugojno, bugojnoState(72, 'HRHB'), 72)).toBe(false);
    });

    it('fires when medini is first read RBiH one or two weeks after the t72 edge (t73, t74)', () => {
        expect(triggerMatches(bugojno, bugojnoState(73, 'RBiH'), 73)).toBe(true);
        expect(triggerMatches(bugojno, bugojnoState(74, 'RBiH'), 74)).toBe(true);
    });

    it('fires at t74 hands-off on main 1500e5d75 (medini RBiH from t73): the window\'s last turn, slack 0 (§152; the old t72 window deleted it)', () => {
        expect(triggerMatches(bugojno, bugojnoState(74, 'RBiH'), 74)).toBe(true);
        expect(triggerMatches(bugojno, bugojnoState(74, 'HRHB'), 74)).toBe(false);
        expect(windowFor(bugojno, HANDS_OFF_ONSET)[1]).toBe(74);
    });

    it('closes after onset + 31 weeks (t75 hands-off)', () => {
        expect(windowFor(bugojno, HANDS_OFF_ONSET)).toEqual([66, 74]);
        expect(triggerMatches(bugojno, bugojnoState(75, 'RBiH'), 75)).toBe(false);
    });
});

describe('1993 war cards: no calendar date outside the record register', () => {
    const DATE_WORDS = /\b(19\d\d|January|February|March|April|May|June|July|August|September|October|November|December|spring|summer|autumn|winter|januar\w*|februar\w*|mart\w*|april\w*|maj[au]?|jun[au]?|jul[au]?|august\w*|septemb\w*|oktob\w*|novemb\w*|decemb\w*|proljeć\w*|ljet\w*|jesen\w*|zim\w*)\b/i;
    const RECORD = /(In the historical record|U historijskom zapisu)/;

    function texts(def: EventDefinition): string[] {
        const out = [def.narrative ?? ''];
        const loc = (def as { localizations?: Record<string, { narrative?: string }> }).localizations ?? {};
        for (const entry of Object.values(loc)) if (entry?.narrative) out.push(entry.narrative);
        for (const effect of [def.effect, ...(def.effects ?? [])]) {
            if (effect && effect.kind === 'narrative') out.push((effect as { text: string }).text);
        }
        return out.filter((t) => t.length > 0);
    }

    // The camp-exposure decision card's own prose ("the defining humanitarian crisis of 1993") was
    // outside the sitting's text scope; only its window is keyed here. Registered as its own §6 item.
    const TEXT_SCOPE = KEYED_CARDS.filter(([id]) => id !== 'hrhb_camp_exposure_response_1993');

    it.each(TEXT_SCOPE)('%s states dates only inside an "In the historical record" sentence', (id) => {
        for (const text of texts(card(id))) {
            const cut = text.search(RECORD);
            const present = cut >= 0 ? text.slice(0, cut) : text;
            expect(present, `${id}: ${text}`).not.toMatch(DATE_WORDS);
            // A same-day link to the Ahmići card is a claim about another card's firing: record voice only.
            expect(present, `${id}: ${text}`).not.toMatch(/a day after|same day|dan nakon|istog dana/i);
        }
    });
});

describe('ticker: the Ahmići row is dated by its receipt (display only)', () => {
    const row = PHASE0_TICKER_EVENTS.find((event) => event.requiresEventId === 'ahmici_massacre_1993');

    it('is anchored on the Ahmići card\'s hands-off turn', () => {
        expect(row?.turn).toBe(onDate(1993, 4, 16));
        expect(row?.receiptAnchorTurn).toBe(54);
    });

    it('stays at its 16 April 1993 ticker turn when Ahmići fires on its historical turn', () => {
        expect(effectiveTickerTurn(row!, { firedEventIds: ['ahmici_massacre_1993'], firedEventTurns: { ahmici_massacre_1993: 54 } })).toBe(row!.turn);
        const shown = getTickerEventsForTurn(row!.turn, { firedEventIds: ['ahmici_massacre_1993'], firedEventTurns: { ahmici_massacre_1993: 54 } });
        expect(shown.map((event) => event.text)).toContain(row!.text);
    });

    it('moves with a late receipt and is hidden until then', () => {
        const ctx = { firedEventIds: ['ahmici_massacre_1993'], firedEventTurns: { ahmici_massacre_1993: 81 } };
        expect(effectiveTickerTurn(row!, ctx)).toBe(row!.turn + 27);
        expect(getTickerEventsForTurn(row!.turn + 26, ctx).map((event) => event.text)).not.toContain(row!.text);
        expect(getTickerEventsForTurn(row!.turn + 27, ctx).map((event) => event.text)).toContain(row!.text);
    });

    it('never writes state from the ticker', () => {
        for (const file of ['src/ui/warroom/content/ticker_events.ts', 'src/ui/warroom/components/NewsTicker.ts']) {
            const source = withoutComments(readFileSync(file, 'utf8'));
            expect(source, file).not.toMatch(/\b(?:gameState|state|military)\.[\w.?[\]'"]+\s*(?:=(?!=)|\+=|-=|\?\?=)/);
        }
    });
});
