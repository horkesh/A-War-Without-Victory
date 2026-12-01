/**
 * Event evaluator tests: trigger matching, registry order, and determinism.
 * Same state and turn produce the same fired events in stable registry order.
 * Tests use inline event definitions passed via the registry parameter.
 */

import assert from 'node:assert';
import { test } from 'vitest';
import { compareEventCandidates, evaluateEvents, filterMutexCandidates } from '../src/sim/events/evaluate_events.js';
import { loadEventDefinitions } from '../src/sim/events/event_loader.js';
import { resolveEventDecision } from '../src/sim/events/resolve_decision.js';
import { updateEventReadiness } from '../src/sim/events/pressure_system.js';
import type { EventDefinition, Rng } from '../src/sim/events/event_types.js';
import { evaluateCondition, triggerMatches } from '../src/sim/events/event_types.js';
import type { GameState } from '../src/state/game_state.js';
import { CURRENT_SCHEMA_VERSION } from '../src/state/game_state.js';
import { strictCompare } from '../src/state/validateGameState.js';

/** Legacy callback supplied only to prove event evaluation never consumes it. */
const rejectRandomness: Rng = () => {
    throw new Error('Engine Invariants 11.1: event evaluator consumed RNG');
};

function minimalState(phase: 'peace' | 'war', turn: number): GameState {
    return {
        schema_version: CURRENT_SCHEMA_VERSION,
        meta: { turn, seed: 'events-test-seed', phase },
        military: { formations: {}, fired_event_ids: [] },
        political: {},
        factions: [],
        displacement: {},
    } as unknown as GameState;
}

const SAFE_AREA_FALL_EVENTS = ['srebrenica_falls_1995', 'zepa_falls_1995'] as const;

const SREBRENICA_FALL_OSIDS = [
    'op:srebrenica:srebrenica_2',
    'op:srebrenica:donji_potocari_2',
    'op:srebrenica:milacevici',
    'op:srebrenica:ljeskovik_2',
    'op:srebrenica:sulice_2',
    'op:srebrenica:bostahovine_2',
    'op:srebrenica:luka_2',
    'op:srebrenica:suceska',
    'op:srebrenica:radovcici',
    'op:srebrenica:brezovice_2',
];

const ZEPA_FALL_OSIDS = ['op:rogatica:zepa_2'];

function loadedEventById(id: string): EventDefinition {
    const event = loadEventDefinitions(0).find((def) => def.id === id);
    assert.ok(event, `expected loaded event ${id}`);
    return event;
}

function seedEventReadiness(state: GameState, event: EventDefinition): void {
    assert.ok(event.pressure, `${event.id} should be a pressure-gated event`);
    state.military.event_readiness ??= {};
    state.military.event_readiness[event.id] = event.pressure.threshold;
}

/** `onset` is the turn `croat_bosniak_war_begins_1993` fired (t49 on main, both modes). */
function makeAhmiciState(turn: number, onset = 49): GameState {
    const state = minimalState('war', turn);
    state.military.fired_event_ids = ['croat_bosniak_war_begins_1993'];
    state.military.event_last_fired_turn = { croat_bosniak_war_begins_1993: onset };
    state.military.event_flags = { hvo_arbih_tensions_rising: true };
    state.military.negotiation = {
        capital: {
            HRHB: {
                war_crimes_events: 0,
                international_credibility: 50,
            } as any,
        },
        patron_relationships: {},
        peace_plan_history: [],
        strategic_dimensions: {
            HRHB: {
                international_standing: { base_value: 50, event_modifier: 0, effective_value: 50 },
            },
        },
    } as any;
    return state;
}

function expectEventOwnedControl(
    state: GameState,
    expectedOsids: readonly string[],
    turn: number,
): void {
    for (const osid of expectedOsids) {
        assert.strictEqual(state.political.political_controllers?.[osid], 'RS');
    }

    const controlEvents = (state.political.control_events ?? []).filter(
        (event) => expectedOsids.includes(event.settlement_id) && event.turn === turn,
    );
    assert.strictEqual(controlEvents.length, expectedOsids.length);
    assert.deepStrictEqual(
        controlEvents.map((event) => event.settlement_id).sort(strictCompare),
        [...expectedOsids].sort(strictCompare),
    );
    assert.ok(controlEvents.every((event) => event.mechanism === 'event'));
    assert.ok(controlEvents.every((event) => event.from === 'RBiH'));
    assert.ok(controlEvents.every((event) => event.to === 'RS'));
    assert.ok(controlEvents.every((event) => !('operation_id' in event)));
    assert.ok(controlEvents.every((event) => !('operation_name' in event)));
}

/** Test event definitions (inline, not from JSON files). */
const TEST_HISTORICAL: EventDefinition[] = [
    {
        id: 'test_early_war',
        trigger: { turn_min: 0, turn_max: 80, phase: 'war' },
        effect: { kind: 'narrative', text: 'Early war event.' },
        once: true,
    },
    {
        id: 'test_mid_war',
        trigger: { turn_min: 40, turn_max: 150, phase: 'war' },
        effect: { kind: 'narrative', text: 'Mid war event.' },
        once: true,
    },
    {
        id: 'test_late_war',
        trigger: { turn_min: 80, turn_max: 120, phase: 'war' },
        effect: { kind: 'narrative', text: 'Late war event.' },
        once: true,
    },
    {
        id: 'test_full_war',
        trigger: { turn_min: 0, turn_max: 200, phase: 'war' },
        effect: { kind: 'narrative', text: 'Full war event.' },
        once: true,
    },
];

const TEST_RANDOM: EventDefinition[] = [
    {
        id: 'test_random_a',
        trigger: { phase: 'war' },
        effect: { kind: 'narrative', text: 'Random event A.' },
        probability: 0.08,
    },
    {
        id: 'test_random_b',
        trigger: { phase: 'war' },
        effect: { kind: 'narrative', text: 'Random event B.' },
        probability: 0.50,
    },
];

const TEST_REGISTRY: EventDefinition[] = [...TEST_HISTORICAL, ...TEST_RANDOM];

function makeEligibleEvent(
    id: string,
    options: { priority?: number; turnMin?: number; cooldownTurns?: number; mutexGroup?: string; asDecision?: boolean } = {},
): EventDefinition {
    return {
        id,
        trigger: {
            phase: 'war',
            ...(options.turnMin != null ? { turn_min: options.turnMin } : {}),
        },
        effect: { kind: 'narrative', text: `${id} fired.` },
        ...(options.priority != null ? { priority: options.priority } : {}),
        ...(options.mutexGroup != null ? { mutex_group: options.mutexGroup } : {}),
        ...(options.cooldownTurns != null
            ? { recurrence: { max_fires: 10, cooldown_turns: options.cooldownTurns, escalation: 'static' as const } }
            : {}),
        // The MAX_EVENTS_PER_TURN cap + overflow queue now apply ONLY to
        // player-decision events (events with non-empty response_options).
        // Auto/flag-setter events fire unconditionally. Cap/overflow tests opt
        // in via asDecision so the cap mechanics are exercised. See
        // fix(events): cap only player-facing decisions (silent-drop bug).
        ...(options.asDecision
            ? {
                  response_options: [
                      { id: `${id}_resp`, label: `${id} response`, effects: [] },
                  ],
              }
            : {}),
    };
}

/** Cap/overflow-test variant: every event is a player-decision event so the
 *  per-turn cap and overflow queue apply (auto/flag-setter events bypass both). */
function makeDecisionEvent(
    id: string,
    options: { priority?: number; turnMin?: number; cooldownTurns?: number; mutexGroup?: string } = {},
): EventDefinition {
    return makeEligibleEvent(id, { ...options, asDecision: true });
}

test('compareEventCandidates: sorts by priority, trigger turn_min, missing turn_min last, then event id', () => {
    const registry = [
        makeEligibleEvent('priority_10_turn_1', { priority: 10, turnMin: 1 }),
        makeEligibleEvent('priority_1_missing_turn', { priority: 1 }),
        makeEligibleEvent('priority_1_turn_3_b', { priority: 1, turnMin: 3 }),
        makeEligibleEvent('priority_0_turn_99', { priority: 0, turnMin: 99 }),
        makeEligibleEvent('priority_1_turn_3_a', { priority: 1, turnMin: 3 }),
        makeEligibleEvent('priority_1_turn_8', { priority: 1, turnMin: 8 }),
    ];

    const ids = [...registry].sort(compareEventCandidates).map((event) => event.id);

    assert.deepStrictEqual(ids, [
        'priority_0_turn_99',
        'priority_1_turn_3_a',
        'priority_1_turn_3_b',
        'priority_1_turn_8',
        'priority_1_missing_turn',
        'priority_10_turn_1',
    ]);
});

test('filterMutexCandidates: keeps first canonical event per mutex group and reports suppressed ids', () => {
    const sorted = [
        makeEligibleEvent('same_group_first', { priority: 1, turnMin: 12, mutexGroup: 'group_a' }),
        makeEligibleEvent('ungrouped_between', { priority: 1, turnMin: 12 }),
        makeEligibleEvent('same_group_second', { priority: 1, turnMin: 12, mutexGroup: 'group_a' }),
        makeEligibleEvent('other_group_first', { priority: 1, turnMin: 12, mutexGroup: 'group_b' }),
        makeEligibleEvent('other_group_second', { priority: 1, turnMin: 12, mutexGroup: 'group_b' }),
    ];

    const result = filterMutexCandidates(sorted);

    assert.deepStrictEqual(result.candidates.map((event) => event.id), [
        'same_group_first',
        'ungrouped_between',
        'other_group_first',
    ]);
    assert.deepStrictEqual(result.mutex_suppressed_ids, ['same_group_second', 'other_group_second']);
});

test('evaluateEvents: five eligible same-priority same-turn events fire four and report overflow exactly', () => {
    const state = minimalState('war', 12);
    const registry = [
        makeDecisionEvent('overflow_a', { priority: 1, turnMin: 12 }),
        makeDecisionEvent('overflow_b', { priority: 1, turnMin: 12 }),
        makeDecisionEvent('overflow_c', { priority: 1, turnMin: 12 }),
        makeDecisionEvent('overflow_d', { priority: 1, turnMin: 12 }),
        makeDecisionEvent('overflow_e', { priority: 1, turnMin: 12 }),
    ];

    const result = evaluateEvents(state, rejectRandomness, 12, registry);

    assert.deepStrictEqual(result.fired.map((event) => event.id), [
        'overflow_a',
        'overflow_b',
        'overflow_c',
        'overflow_d',
    ]);
    assert.strictEqual(result.candidates_considered, 5);
    assert.strictEqual(result.overflowed, true);
    assert.deepStrictEqual(result.overflowed_ids, ['overflow_e']);
    assert.ok(!state.military.fired_event_ids?.includes('overflow_e'), 'overflowed event must not be tracked as fired');
});

test('evaluateEvents: explicit empty definitions produce no catalog events', () => {
    const state = minimalState('war', 12);
    const result = evaluateEvents(state, rejectRandomness, 12, []);

    assert.deepStrictEqual(result.fired, []);
    assert.deepStrictEqual(state.military.fired_event_ids, []);
});

test('evaluateEvents: auto/flag-setter events bypass the cap; only player-decision events overflow', () => {
    // Silent-drop regression guard: five auto events (no response_options) plus
    // five player-decision events all eligible on the same turn. ALL five autos
    // must fire (cap does not apply to them); only the decision events are capped
    // at MAX_EVENTS_PER_TURN (4) with the fifth overflowed. An auto flag-setter on
    // the last turn of its window must never be silently dropped.
    const state = minimalState('war', 12);
    const registry = [
        makeEligibleEvent('auto_a', { priority: 1, turnMin: 12 }),
        makeEligibleEvent('auto_b', { priority: 1, turnMin: 12 }),
        makeEligibleEvent('auto_c', { priority: 1, turnMin: 12 }),
        makeEligibleEvent('auto_d', { priority: 1, turnMin: 12 }),
        makeEligibleEvent('auto_e', { priority: 1, turnMin: 12 }),
        makeDecisionEvent('dec_a', { priority: 1, turnMin: 12 }),
        makeDecisionEvent('dec_b', { priority: 1, turnMin: 12 }),
        makeDecisionEvent('dec_c', { priority: 1, turnMin: 12 }),
        makeDecisionEvent('dec_d', { priority: 1, turnMin: 12 }),
        makeDecisionEvent('dec_e', { priority: 1, turnMin: 12 }),
    ];

    const result = evaluateEvents(state, rejectRandomness, 12, registry);

    const firedIds = result.fired.map((event) => event.id);
    // All five autos fire (never capped).
    for (const id of ['auto_a', 'auto_b', 'auto_c', 'auto_d', 'auto_e']) {
        assert.ok(firedIds.includes(id), `auto event ${id} must fire (cap must not apply)`);
    }
    // Exactly four of the five decision events fire; the fifth overflows.
    const firedDecisions = firedIds.filter((id) => id.startsWith('dec_'));
    assert.strictEqual(firedDecisions.length, 4, 'decision events are still capped at 4');
    assert.deepStrictEqual(result.overflowed_ids, ['dec_e']);
    assert.deepStrictEqual(state.military.event_overflow_queue, ['dec_e']);
    // Total fired = 5 autos + 4 capped decisions = 9 (cap is decision-only).
    assert.strictEqual(result.fired.length, 9);
});

test('evaluateEvents: stores overflowed ids in the persisted overflow queue', () => {
    const state = minimalState('war', 13);
    const registry = [
        makeDecisionEvent('queue_a', { priority: 1, turnMin: 13 }),
        makeDecisionEvent('queue_b', { priority: 1, turnMin: 13 }),
        makeDecisionEvent('queue_c', { priority: 1, turnMin: 13 }),
        makeDecisionEvent('queue_d', { priority: 1, turnMin: 13 }),
        makeDecisionEvent('queue_e', { priority: 1, turnMin: 13 }),
        makeDecisionEvent('queue_f', { priority: 1, turnMin: 13 }),
    ];

    const result = evaluateEvents(state, rejectRandomness, 13, registry);

    assert.deepStrictEqual(result.overflowed_ids, ['queue_e', 'queue_f']);
    assert.deepStrictEqual(state.military.event_overflow_queue, ['queue_e', 'queue_f']);
});

test('evaluateEvents: clears queued ids outside war phase', () => {
    const state = minimalState('peace', 13);
    state.military.event_overflow_queue = ['queued_war_only'];

    const result = evaluateEvents(state, rejectRandomness, 13, [
        makeEligibleEvent('queued_war_only', { priority: 1, turnMin: 13 }),
    ]);

    assert.deepStrictEqual(result.fired, []);
    assert.deepStrictEqual(result.overflowed_ids, []);
    assert.deepStrictEqual(state.military.event_overflow_queue, []);
});

test('evaluateEvents: re-enters queued ids but canonical order controls firing and overflow', () => {
    const state = minimalState('war', 14);
    state.military.event_overflow_queue = ['queued_z', 'queued_z', 'missing_old'];
    const registry = [
        makeDecisionEvent('new_a', { priority: 1, turnMin: 14 }),
        makeDecisionEvent('new_b', { priority: 1, turnMin: 14 }),
        makeDecisionEvent('new_c', { priority: 1, turnMin: 14 }),
        makeDecisionEvent('new_d', { priority: 1, turnMin: 14 }),
        makeDecisionEvent('queued_z', { priority: 100, turnMin: 14 }),
    ];

    const result = evaluateEvents(state, rejectRandomness, 14, registry);

    assert.deepStrictEqual(result.fired.map((event) => event.id), [
        'new_a',
        'new_b',
        'new_c',
        'new_d',
    ]);
    assert.deepStrictEqual(result.overflowed_ids, ['queued_z']);
    assert.deepStrictEqual(state.military.event_overflow_queue, ['queued_z']);
});

test('evaluateEvents: drops queued ids that no longer pass normal gates', () => {
    const state = minimalState('war', 15);
    state.military.event_overflow_queue = ['stale_turn', 'blocked_by_cooldown'];
    state.military.event_last_fired_turn = { blocked_by_cooldown: 14 };
    const registry = [
        makeEligibleEvent('stale_turn', { priority: 1, turnMin: 16 }),
        makeEligibleEvent('blocked_by_cooldown', { priority: 1, turnMin: 15, cooldownTurns: 3 }),
    ];

    const result = evaluateEvents(state, rejectRandomness, 15, registry);

    assert.deepStrictEqual(result.fired, []);
    assert.deepStrictEqual(result.overflowed_ids, []);
    assert.deepStrictEqual(state.military.event_overflow_queue, []);
});

test('evaluateEvents: does not queue mutex-suppressed ids', () => {
    const state = minimalState('war', 16);
    const registry = [
        makeDecisionEvent('mutex_queue_a', { priority: 1, turnMin: 16, mutexGroup: 'shared' }),
        makeDecisionEvent('mutex_queue_b', { priority: 1, turnMin: 16, mutexGroup: 'shared' }),
        makeDecisionEvent('plain_queue_a', { priority: 1, turnMin: 16 }),
        makeDecisionEvent('plain_queue_b', { priority: 1, turnMin: 16 }),
        makeDecisionEvent('plain_queue_c', { priority: 1, turnMin: 16 }),
        makeDecisionEvent('plain_queue_d', { priority: 1, turnMin: 16 }),
    ];

    const result = evaluateEvents(state, rejectRandomness, 16, registry);

    assert.deepStrictEqual(result.mutex_suppressed_ids, ['mutex_queue_b']);
    assert.deepStrictEqual(result.overflowed_ids, ['plain_queue_d']);
    assert.deepStrictEqual(state.military.event_overflow_queue, ['plain_queue_d']);
    assert.ok(!state.military.event_overflow_queue.includes('mutex_queue_b'));
});

test('evaluateEvents: shuffled five-event registry fires canonical first four deterministically', () => {
    const state = minimalState('war', 20);
    const registry = [
        makeDecisionEvent('canonical_e', { priority: 1, turnMin: 20 }),
        makeDecisionEvent('canonical_c', { priority: 1, turnMin: 20 }),
        makeDecisionEvent('canonical_a', { priority: 1, turnMin: 20 }),
        makeDecisionEvent('canonical_d', { priority: 1, turnMin: 20 }),
        makeDecisionEvent('canonical_b', { priority: 1, turnMin: 20 }),
    ];

    const result = evaluateEvents(state, rejectRandomness, 20, registry);

    assert.deepStrictEqual(result.fired.map((event) => event.id), [
        'canonical_a',
        'canonical_b',
        'canonical_c',
        'canonical_d',
    ]);
    assert.deepStrictEqual(result.overflowed_ids, ['canonical_e']);
});

test('compareEventCandidates: loaded catalog preserves current stable priority-only effective order', () => {
    const loaded = loadEventDefinitions(0);
    const currentEffectiveIds = [...loaded]
        .sort((a, b) => (a.priority ?? 100) - (b.priority ?? 100))
        .map((event) => event.id);
    const canonicalIds = [...loaded].sort(compareEventCandidates).map((event) => event.id);

    assert.deepStrictEqual(canonicalIds, currentEffectiveIds);
});

test('evaluateEvents: Srebrenica and Zepa falls write event-owned control receipts without operations', () => {
    const srebrenica = loadedEventById('srebrenica_falls_1995');
    const zepa = loadedEventById('zepa_falls_1995');
    const state = minimalState('war', 169);
    state.military.event_flags = {
        srebrenica_enclave_formed: true,
        srebrenica_demilitarized: true,
    };
    state.political.political_controllers = Object.fromEntries(
        [...SREBRENICA_FALL_OSIDS, ...ZEPA_FALL_OSIDS].map((osid) => [osid, 'RBiH']),
    );
    state.political.control_events = [];

    assert.strictEqual(state.military.corps_command, undefined);
    assert.strictEqual(state.operation_history, undefined);

    seedEventReadiness(state, srebrenica);
    const srebrenicaResult = evaluateEvents(
        state,
        rejectRandomness,
        169,
        [srebrenica, zepa],
    );

    assert.deepStrictEqual(srebrenicaResult.fired.map((event) => event.id), ['srebrenica_falls_1995']);
    assert.ok(state.military.fired_event_ids.includes('srebrenica_falls_1995'));
    assert.strictEqual(state.military.event_flags.srebrenica_fell, true);
    expectEventOwnedControl(state, SREBRENICA_FALL_OSIDS, 169);
    assert.strictEqual(state.military.corps_command, undefined);
    assert.strictEqual(state.operation_history, undefined);

    state.meta.turn = 170;
    seedEventReadiness(state, zepa);
    const zepaResult = evaluateEvents(
        state,
        rejectRandomness,
        170,
        [srebrenica, zepa],
    );

    assert.deepStrictEqual(zepaResult.fired.map((event) => event.id), ['zepa_falls_1995']);
    assert.ok(state.military.fired_event_ids.includes('zepa_falls_1995'));
    expectEventOwnedControl(state, ZEPA_FALL_OSIDS, 170);
    assert.strictEqual(state.military.corps_command, undefined);
    assert.strictEqual(state.operation_history, undefined);
});

test('evaluateEvents: Srebrenica pocket formation uses local control truth below 48 percent RS', () => {
    const formation = loadedEventById('srebrenica_enclave_forms_1992');
    const state = minimalState('war', 6);
    state.political.political_controllers = {
        'op:srebrenica:srebrenica_2': 'RBiH',
        'op:zvornik:zvornik': 'RS',
        'op:bratunac:bratunac_2': 'RS',
        ...Object.fromEntries(Array.from({ length: 20 }, (_, index) => [`op:test:r${index}`, 'RBiH'])),
    };
    seedEventReadiness(state, formation);

    const result = evaluateEvents(state, rejectRandomness, 6, [formation]);

    assert.deepStrictEqual(result.fired.map((event) => event.id), ['srebrenica_enclave_forms_1992']);
    assert.strictEqual(state.military.event_flags?.srebrenica_enclave_formed, true);
});

test('evaluateEvents: each local Srebrenica pocket fact is required', () => {
    const formation = loadedEventById('srebrenica_enclave_forms_1992');
    const canonical = {
        'op:srebrenica:srebrenica_2': 'RBiH',
        'op:zvornik:zvornik': 'RS',
        'op:bratunac:bratunac_2': 'RS',
    } as const;
    const mutations = [
        ['op:srebrenica:srebrenica_2', 'RS'],
        ['op:zvornik:zvornik', 'RBiH'],
        ['op:bratunac:bratunac_2', 'RBiH'],
    ] as const;

    for (const [osid, controller] of mutations) {
        const state = minimalState('war', 6);
        state.political.political_controllers = { ...canonical, [osid]: controller };
        seedEventReadiness(state, formation);
        const result = evaluateEvents(state, rejectRandomness, 6, [formation]);
        assert.deepStrictEqual(result.fired, [], `${osid} mutation must block formation`);
    }
});

test('evaluateEvents: safe-area fall receipts require the enclave capital still be RBiH-held', () => {
    const srebrenica = loadedEventById('srebrenica_falls_1995');
    const zepa = loadedEventById('zepa_falls_1995');

    const srebrenicaState = minimalState('war', 160);
    srebrenicaState.military.event_flags = {
        srebrenica_enclave_formed: true,
        srebrenica_demilitarized: true,
    };
    srebrenicaState.political.political_controllers = {
        'op:srebrenica:srebrenica_2': 'RS',
    };
    seedEventReadiness(srebrenicaState, srebrenica);
    assert.deepStrictEqual(
        evaluateEvents(srebrenicaState, rejectRandomness, 160, [srebrenica]).fired,
        [],
    );

    const zepaState = minimalState('war', 161);
    zepaState.military.fired_event_ids = ['srebrenica_falls_1995'];
    zepaState.political.political_controllers = { 'op:rogatica:zepa_2': 'RS' };
    seedEventReadiness(zepaState, zepa);
    assert.deepStrictEqual(
        evaluateEvents(zepaState, rejectRandomness, 161, [zepa]).fired,
        [],
    );
});

test('evaluateEvents: recurrence cooldown-blocked event is excluded before overflow accounting', () => {
    const state = minimalState('war', 30);
    state.military.event_last_fired_turn = { blocked_by_cooldown: 29 };
    const registry = [
        makeDecisionEvent('included_a', { priority: 1, turnMin: 30 }),
        makeDecisionEvent('included_b', { priority: 1, turnMin: 30 }),
        makeDecisionEvent('included_c', { priority: 1, turnMin: 30 }),
        makeDecisionEvent('included_d', { priority: 1, turnMin: 30 }),
        makeDecisionEvent('overflow_after_gates', { priority: 1, turnMin: 30 }),
        makeDecisionEvent('blocked_by_cooldown', { priority: 1, turnMin: 30, cooldownTurns: 3 }),
    ];

    const result = evaluateEvents(state, rejectRandomness, 30, registry);

    assert.strictEqual(result.candidates_considered, 5);
    assert.deepStrictEqual(result.fired.map((event) => event.id), [
        'included_a',
        'included_b',
        'included_c',
        'included_d',
    ]);
    assert.deepStrictEqual(result.overflowed_ids, ['overflow_after_gates']);
    assert.ok(!result.overflowed_ids.includes('blocked_by_cooldown'));
});

test('evaluateEvents: mutex suppression happens after canonical sort and before the per-turn cap', () => {
    const state = minimalState('war', 40);
    const registry = [
        makeDecisionEvent('cap_d', { priority: 1, turnMin: 40 }),
        makeDecisionEvent('mutex_b', { priority: 1, turnMin: 40, mutexGroup: 'shared' }),
        makeDecisionEvent('cap_c', { priority: 1, turnMin: 40 }),
        makeDecisionEvent('overflow_e', { priority: 1, turnMin: 40 }),
        makeDecisionEvent('mutex_a', { priority: 1, turnMin: 40, mutexGroup: 'shared' }),
        makeDecisionEvent('cap_f', { priority: 1, turnMin: 40 }),
    ];

    const result = evaluateEvents(state, rejectRandomness, 40, registry);

    assert.strictEqual(result.candidates_considered, 6);
    assert.deepStrictEqual(result.mutex_suppressed_ids, ['mutex_b']);
    assert.deepStrictEqual(result.fired.map((event) => event.id), [
        'cap_c',
        'cap_d',
        'cap_f',
        'mutex_a',
    ]);
    assert.deepStrictEqual(result.overflowed_ids, ['overflow_e']);
});

test('evaluateEvents: shuffled mutex registry yields deterministic suppression and overflow ids', () => {
    const makeRegistry = () => [
        makeDecisionEvent('z_overflow', { priority: 1, turnMin: 41 }),
        makeDecisionEvent('b_group_second', { priority: 1, turnMin: 41, mutexGroup: 'group_b' }),
        makeDecisionEvent('a_group_second', { priority: 1, turnMin: 41, mutexGroup: 'group_a' }),
        makeDecisionEvent('a_group_first', { priority: 1, turnMin: 41, mutexGroup: 'group_a' }),
        makeDecisionEvent('b_group_first', { priority: 1, turnMin: 41, mutexGroup: 'group_b' }),
        makeDecisionEvent('c_plain', { priority: 1, turnMin: 41 }),
        makeDecisionEvent('d_plain', { priority: 1, turnMin: 41 }),
    ];
    const stateA = minimalState('war', 41);
    const stateB = minimalState('war', 41);

    const resultA = evaluateEvents(stateA, rejectRandomness, 41, makeRegistry());
    const resultB = evaluateEvents(stateB, rejectRandomness, 41, makeRegistry().reverse());

    assert.deepStrictEqual(resultA.fired.map((event) => event.id), resultB.fired.map((event) => event.id));
    assert.deepStrictEqual(resultA.mutex_suppressed_ids, resultB.mutex_suppressed_ids);
    assert.deepStrictEqual(resultA.overflowed_ids, resultB.overflowed_ids);
    assert.deepStrictEqual(resultA.mutex_suppressed_ids, ['a_group_second', 'b_group_second']);
    assert.deepStrictEqual(resultA.overflowed_ids, ['z_overflow']);
});

test('triggerMatches: phase filter — war event does not match peace state', () => {
    const ev = TEST_HISTORICAL.find((e) => e.id === 'test_late_war')!;
    const state = minimalState('peace', 90);
    assert.strictEqual(triggerMatches(ev, state, 90), false);
});

test('triggerMatches: phase filter — war event matches war state', () => {
    const ev = TEST_HISTORICAL.find((e) => e.id === 'test_full_war')!;
    const state = minimalState('war', 10);
    assert.strictEqual(triggerMatches(ev, state, 10), true);
});

test('triggerMatches: turn_min — event with turn_min 40 does not match turn 39', () => {
    const ev = TEST_HISTORICAL.find((e) => e.id === 'test_mid_war')!;
    const state = minimalState('war', 39);
    assert.strictEqual(triggerMatches(ev, state, 39), false);
});

test('triggerMatches: turn_min — event with turn_min 40 matches turn 40', () => {
    const ev = TEST_HISTORICAL.find((e) => e.id === 'test_mid_war')!;
    const state = minimalState('war', 40);
    assert.strictEqual(triggerMatches(ev, state, 40), true);
});

const NERETVA_93 = "Operation Neretva '93";
const NERETVA_ATTACKED = { type: 'operation_attacked', operation_name_pattern: NERETVA_93, min_attacks: 1 } as const;

/** Live Neretva op on the 4th Corps; `axisAttacks` null means a legacy op without axes. */
function withLiveNeretva(state: GameState, phase: 'planning' | 'execution', axisAttacks: number[] | null): GameState {
    const op = axisAttacks === null
        ? { name: NERETVA_93, phase, started_turn: 70, attack_attempt_count: 0 }
        : {
            name: NERETVA_93,
            phase,
            started_turn: 70,
            axes: axisAttacks.map((attack_attempt_count, index) => ({ axis_id: `axis_${index}`, attack_attempt_count })),
        };
    state.military.corps_command = {
        arbih_4th_corps: { active_operations: [op] },
    } as unknown as GameState['military']['corps_command'];
    return state;
}

function neretvaReadyState(turn: number): GameState {
    const state = minimalState('war', turn);
    state.military.fired_event_ids = ['croat_bosniak_war_begins_1993'];
    return state;
}

test('operation_attacked: absent, planned-only and unattacked operations do not satisfy it', () => {
    assert.strictEqual(evaluateCondition(NERETVA_ATTACKED, minimalState('war', 76)), false);
    assert.strictEqual(evaluateCondition(NERETVA_ATTACKED, withLiveNeretva(minimalState('war', 76), 'planning', [0, 0])), false);
    assert.strictEqual(evaluateCondition(NERETVA_ATTACKED, withLiveNeretva(minimalState('war', 76), 'execution', [0, 0])), false);
    assert.strictEqual(evaluateCondition(NERETVA_ATTACKED, withLiveNeretva(minimalState('war', 76), 'execution', null)), false);

    const endedWithoutAttack = minimalState('war', 76);
    endedWithoutAttack.operation_history = [{
        operation_id: `arbih_4th_corps:${NERETVA_93}:t70`,
        operation_name: NERETVA_93,
        total_attacks: 0,
    }] as GameState['operation_history'];
    assert.strictEqual(evaluateCondition(NERETVA_ATTACKED, endedWithoutAttack), false);

    const otherOp = withLiveNeretva(minimalState('war', 76), 'execution', [2]);
    (otherOp.military.corps_command as any).arbih_4th_corps.active_operations[0].name = 'Operation Trebević';
    assert.strictEqual(evaluateCondition(NERETVA_ATTACKED, otherOp), false);
});

test('operation_attacked: an attacked operation satisfies it whether live or ended', () => {
    assert.strictEqual(evaluateCondition(NERETVA_ATTACKED, withLiveNeretva(minimalState('war', 76), 'execution', [0, 1])), true);

    const legacy = withLiveNeretva(minimalState('war', 76), 'execution', null);
    (legacy.military.corps_command as any).arbih_4th_corps.active_operations[0].attack_attempt_count = 1;
    assert.strictEqual(evaluateCondition(NERETVA_ATTACKED, legacy), true);

    const ended = minimalState('war', 76);
    ended.operation_history = [{
        operation_id: `arbih_4th_corps:${NERETVA_93}:t70`,
        operation_name: NERETVA_93,
        total_attacks: 1,
    }] as GameState['operation_history'];
    assert.strictEqual(evaluateCondition(NERETVA_ATTACKED, ended), true);

    // min_attacks is honoured above its floor of 1.
    assert.strictEqual(evaluateCondition(
        { ...NERETVA_ATTACKED, min_attacks: 3 },
        withLiveNeretva(minimalState('war', 76), 'execution', [1, 1]),
    ), false);
});

test('Operation Neretva 93 opens only in the t76 week, once the operation has attacked, with no morale bonus', () => {
    const event = loadedEventById('operation_neretva_93_1993');
    assert.strictEqual(event.trigger.turn_min, 76);
    assert.strictEqual(event.trigger.turn_max, 76);
    assert.deepStrictEqual(event.trigger.condition, NERETVA_ATTACKED);
    assert.strictEqual((event.effects ?? []).some((effect) => effect.kind === 'morale_change'), false);

    assert.strictEqual(triggerMatches(event, withLiveNeretva(neretvaReadyState(75), 'execution', [1]), 75), false);
    assert.strictEqual(triggerMatches(event, withLiveNeretva(neretvaReadyState(76), 'planning', [0]), 76), false);
    assert.strictEqual(triggerMatches(event, withLiveNeretva(neretvaReadyState(76), 'execution', [1]), 76), true);
    assert.strictEqual(triggerMatches(event, withLiveNeretva(neretvaReadyState(77), 'execution', [1]), 77), false);
});

test('evaluateEvents: Neretva 93 fires at t76 and the Grabovica/Uzdol record follows once at t77', () => {
    const neretva = loadedEventById('operation_neretva_93_1993');
    const grabovica = loadedEventById('grabovica_uzdol_massacres_1993');
    assert.strictEqual(grabovica.trigger.turn_min, 77);
    assert.strictEqual(grabovica.trigger.turn_max, 77);
    assert.deepStrictEqual(grabovica.trigger.requires_events, ['operation_neretva_93_1993']);
    assert.notStrictEqual(grabovica.same_turn_requires_events, true);
    const registry = [grabovica, neretva];

    const early = withLiveNeretva(neretvaReadyState(75), 'execution', [1]);
    assert.deepStrictEqual(evaluateEvents(early, rejectRandomness, 75, registry).fired, []);

    // Planning alone never satisfies the parent, so neither row ever fires.
    const unattacked = withLiveNeretva(neretvaReadyState(76), 'planning', [0]);
    assert.deepStrictEqual(evaluateEvents(unattacked, rejectRandomness, 76, registry).fired, []);
    unattacked.meta.turn = 77;
    assert.deepStrictEqual(evaluateEvents(unattacked, rejectRandomness, 77, registry).fired, []);

    const halted = neretvaReadyState(76);
    halted.military.corps_command = {
        arbih_4th_corps: {
            active_operations: [],
            halted_op_record: [{
                op_name: NERETVA_93,
                turn: 75,
                operation_id: `arbih_4th_corps:${NERETVA_93}:t70`,
                executed_attacks: 1,
            }],
        },
    } as unknown as GameState['military']['corps_command'];

    for (const state of [
        withLiveNeretva(neretvaReadyState(76), 'execution', [0, 2]),
        (() => {
            const ended = neretvaReadyState(76);
            ended.operation_history = [{
                operation_id: `arbih_4th_corps:${NERETVA_93}:t70`,
                operation_name: NERETVA_93,
                total_attacks: 1,
            }] as GameState['operation_history'];
            return ended;
        })(),
        halted,
    ]) {
        assert.deepStrictEqual(
            evaluateEvents(state, rejectRandomness, 76, registry).fired.map((fired) => fired.id),
            ['operation_neretva_93_1993'],
        );
        state.meta.turn = 77;
        assert.deepStrictEqual(
            evaluateEvents(state, rejectRandomness, 77, registry).fired.map((fired) => fired.id),
            ['grabovica_uzdol_massacres_1993'],
        );
        state.meta.turn = 78;
        assert.deepStrictEqual(evaluateEvents(state, rejectRandomness, 78, registry).fired, []);
        assert.deepStrictEqual(
            state.military.fired_event_ids,
            ['croat_bosniak_war_begins_1993', 'operation_neretva_93_1993', 'grabovica_uzdol_massacres_1993'],
        );
        assert.strictEqual(state.military.event_last_fired_turn?.operation_neretva_93_1993, 76);
        assert.strictEqual(state.military.event_last_fired_turn?.grabovica_uzdol_massacres_1993, 77);
        assert.strictEqual(state.military.event_fire_counts?.grabovica_uzdol_massacres_1993, 1);
    }
});

test('evaluateEvents: the t77 record is not displaced by competing decision rows', () => {
    const neretva = loadedEventById('operation_neretva_93_1993');
    const grabovica = loadedEventById('grabovica_uzdol_massacres_1993');
    const decisions = Array.from({ length: 6 }, (_, index) => ({
        id: `competing_decision_${index}`,
        trigger: { turn_min: 77, turn_max: 77, phase: 'war' },
        effect: { kind: 'narrative', text: 'decision' },
        once: true,
        responding_faction: 'RS',
        response_options: [{ id: 'ok', label: 'ok', effects: [] }],
    } as unknown as EventDefinition));
    const state = withLiveNeretva(neretvaReadyState(76), 'execution', [1]);
    evaluateEvents(state, rejectRandomness, 76, [neretva, grabovica, ...decisions]);
    state.meta.turn = 77;
    const result = evaluateEvents(state, rejectRandomness, 77, [neretva, grabovica, ...decisions]);
    assert.ok(result.fired.some((fired) => fired.id === 'grabovica_uzdol_massacres_1993'));
    assert.ok(result.overflowed);
    assert.ok(!result.overflowed_ids.includes('grabovica_uzdol_massacres_1993'));
});

test('Gornji Vakuf clashes cannot fire before January 1993', () => {
    const event = loadedEventById('gornji_vakuf_clashes_1993');
    const state = minimalState('war', 40);
    state.military.event_flags = { hrhb_1992_cooperation_state: 'friction_emerges' };
    state.political.war_alliance_rbih_hrhb = 0.4;
    assert.strictEqual(event.trigger.turn_min, 40);
    assert.strictEqual(triggerMatches(event, state, 39), false);
    assert.strictEqual(triggerMatches(event, state, 40), true);
});

test('Travnik victory event waits for an HVO position to be captured', () => {
    const event = loadedEventById('battle_of_travnik_1993');
    const state = minimalState('war', 60);
    state.military.fired_event_ids = ['croat_bosniak_war_begins_1993'];
    state.military.event_last_fired_turn = { croat_bosniak_war_begins_1993: 43 };
    state.political.political_controllers = {
        'op:travnik:travnik_2': 'RBiH',
        'op:travnik:cukle_2': 'RBiH',
        'op:travnik:puticevo_2': 'HRHB',
    };

    assert.strictEqual(triggerMatches(event, state, 60), false);
    state.political.political_controllers['op:travnik:puticevo_2'] = 'RBiH';
    assert.strictEqual(triggerMatches(event, state, 60), true);
});

test('Stupni Do waits for its dated week and requires HVO-held Vareš', () => {
    const event = loadedEventById('stupni_do_massacre_1993');
    const state = minimalState('war', 81);
    state.military.fired_event_ids = ['croat_bosniak_war_begins_1993'];
    state.military.event_last_fired_turn = { croat_bosniak_war_begins_1993: 43 };
    state.political.political_controllers = { 'op:vares:vares_2': 'HRHB' };

    assert.strictEqual(triggerMatches(event, state, 80), false);
    assert.strictEqual(triggerMatches(event, state, 81), true);
    state.political.political_controllers['op:vares:vares_2'] = 'RBiH';
    assert.strictEqual(triggerMatches(event, state, 81), false);
});

test('RBiH officer-corps posture breaks the opening decision drought in early summer 1992', () => {
    const event = loadedEventById('rbih_minority_retention_1992');
    const beforeWindow = minimalState('war', 11);
    beforeWindow.military.event_flags = { rbih_state_identity: 'civic' };
    const openingWindow = minimalState('war', 12);
    openingWindow.military.event_flags = { rbih_state_identity: 'civic' };

    assert.strictEqual(event.trigger.turn_min, 12);
    assert.strictEqual(event.trigger.turn_max, 16);
    assert.strictEqual(triggerMatches(event, beforeWindow, 11), false);
    assert.strictEqual(triggerMatches(event, openingWindow, 12), true);
});

test('London Conference can emerge on its historical week from the camp-revelation chain', () => {
    const event = loadedEventById('london_conference_1992');
    const beforeConference = minimalState('war', 19);
    beforeConference.military.event_last_fired_turn = {
        concentration_camps_revealed_1992: 17,
    };
    const conferenceWeek = minimalState('war', 20);
    conferenceWeek.meta.player_faction = 'RBiH';
    conferenceWeek.military.event_last_fired_turn = {
        concentration_camps_revealed_1992: 17,
    };

    assert.strictEqual(event.trigger.turn_min, 20);
    assert.strictEqual(triggerMatches(event, beforeConference, 19), false);
    assert.strictEqual(triggerMatches(event, conferenceWeek, 20), true);
    updateEventReadiness(conferenceWeek, [event]);
    const result = evaluateEvents(conferenceWeek, rejectRandomness, 20, [event]);
    assert.deepStrictEqual(result.fired.map((fired) => fired.id), ['london_conference_1992']);
});

test('explicitly dated spring 1993 events cannot surface before their first historical week', () => {
    const firstHistoricalTurns: ReadonlyArray<readonly [string, number]> = [
        ['csq_accelerated_safe_areas_1993', 61],
        ['csq_hvo_central_bosnia_offensive_1993', 54],
        ['ahmici_massacre_1993', 54],
        ['sovici_doljani_attack_1993', 54],
        ['trusina_killings_1993', 54],
        ['east_mostar_siege_1993', 57],
        ['un_safe_areas_declared_1993', 57],
    ];

    for (const [eventId, firstTurn] of firstHistoricalTurns) {
        const event = loadedEventById(eventId);
        assert.strictEqual(
            event.trigger.turn_min,
            firstTurn,
            `${eventId} should begin at turn ${firstTurn}`,
        );
        assert.strictEqual(
            triggerMatches(event, minimalState('war', firstTurn - 1), firstTurn - 1),
            false,
            `${eventId} must not match one week early`,
        );
    }
});

test('Ahmici fires from the HRHB Vitez basing cell at turn 54 and applies its direct effects once', () => {
    const event = loadedEventById('ahmici_massacre_1993');

    const beforeWindow = makeAhmiciState(53);
    beforeWindow.political.political_controllers = {
        'op:vitez:vitez_2': 'HRHB',
        'op:vitez:kruscica': 'RBiH',
        'op:vitez:preocica_3': 'RBiH',
    };
    assert.deepStrictEqual(evaluateEvents(beforeWindow, rejectRandomness, 53, [event]).fired, []);

    const missingPrerequisite = makeAhmiciState(54);
    missingPrerequisite.military.fired_event_ids = [];
    missingPrerequisite.political.political_controllers = {
        'op:vitez:vitez_2': 'HRHB',
        'op:vitez:kruscica': 'RBiH',
        'op:vitez:preocica_3': 'RBiH',
    };
    assert.deepStrictEqual(evaluateEvents(missingPrerequisite, rejectRandomness, 54, [event]).fired, []);

    const eligible = makeAhmiciState(54);
    eligible.political.political_controllers = {
        'op:vitez:vitez_2': 'HRHB',
        'op:vitez:kruscica': 'RBiH',
        'op:vitez:preocica_3': 'RBiH',
    };
    assert.deepStrictEqual(
        evaluateEvents(eligible, rejectRandomness, 54, [event]).fired.map((fired) => fired.id),
        ['ahmici_massacre_1993'],
    );
    assert.strictEqual((eligible.military.negotiation as any).capital.HRHB.war_crimes_events, 3);
    // §6 E2: the −25 international cost is a live international_standing shift; the raw
    // capital counter it used to (only nominally) target is untouched.
    assert.strictEqual((eligible.military.negotiation as any).capital.HRHB.international_credibility, 50);
    assert.strictEqual((eligible.military.negotiation as any).strategic_dimensions.HRHB.international_standing.event_modifier, -25);

    assert.deepStrictEqual(evaluateEvents(eligible, rejectRandomness, 55, [event]).fired, []);
    assert.strictEqual((eligible.military.negotiation as any).capital.HRHB.war_crimes_events, 3);
    assert.strictEqual((eligible.military.negotiation as any).capital.HRHB.international_credibility, 50);
    assert.strictEqual((eligible.military.negotiation as any).strategic_dimensions.HRHB.international_standing.event_modifier, -25);
});

/**
 * AH-1 (§6 bright-line sitting 2026-11-26, 8/8): the Ahmići window is [max(54, onset+1), onset+16].
 * Runs the real onset event and the real Ahmići row through `evaluateEvents` turn by turn, so the
 * onset fires on its own turn and Ahmići sees it only from the next turn (candidates are collected
 * before any event fires). Returns the turn Ahmići fired, or null.
 */
function ahmiciFiringTurn(onset: number | null, lastTurn: number, conditionsFrom = 0): number | null {
    const war = loadedEventById('croat_bosniak_war_begins_1993');
    const ahmici = loadedEventById('ahmici_massacre_1993');
    const state = makeAhmiciState(Math.min(onset ?? 54, 54));
    state.military.fired_event_ids = [];
    state.military.event_last_fired_turn = {};
    state.military.event_flags = {};
    state.political.political_controllers = {
        'op:vitez:vitez_2': 'HRHB',
        'op:vitez:kruscica': 'RBiH',
        'op:vitez:preocica_3': 'RBiH',
    };
    (state.political as any).war_alliance_rbih_hrhb = 0.05;
    let fired: number | null = null;
    for (let turn = 40; turn <= lastTurn; turn++) {
        state.meta.turn = turn;
        if (turn >= conditionsFrom) state.military.event_flags!.hvo_arbih_tensions_rising = true;
        state.military.event_readiness ??= {};
        state.military.event_readiness[war.id] = turn === onset ? war.pressure!.threshold : 0;
        const ids = evaluateEvents(state, rejectRandomness, turn, [war, ahmici]).fired.map((e) => e.id);
        if (turn === onset) assert.ok(ids.includes(war.id), `onset should fire at t${onset}`);
        if (ids.includes(ahmici.id)) {
            assert.strictEqual(fired, null, 'Ahmići fires once');
            fired = turn;
        }
    }
    return fired;
}

test('AH-1: the Ahmići window runs from the Croat-Bosniak war onset, [max(54, onset+1), onset+16]', () => {
    assert.strictEqual(ahmiciFiringTurn(40, 120), 54, 'onset t40 → t54');
    assert.strictEqual(ahmiciFiringTurn(49, 120), 54, 'onset t49 (main) → t54');
    assert.strictEqual(ahmiciFiringTurn(75, 120), 76, 'onset t75 → t76, never on the onset turn');
    // The other conditions come true late: it still fires at onset+16, and never after.
    assert.strictEqual(ahmiciFiringTurn(49, 120, 65), 65, 'conditions true at onset+16 → fires');
    assert.strictEqual(ahmiciFiringTurn(49, 120, 66), null, 'nothing after onset+16');
    assert.strictEqual(ahmiciFiringTurn(75, 120, 92), null, 'nothing after onset+16 (late onset)');
    assert.strictEqual(ahmiciFiringTurn(null, 120), null, 'never when the war did not fire');
});

test('AH-1: the loader accepts the Ahmići trigger with no turn_max', () => {
    const event = loadedEventById('ahmici_massacre_1993');
    assert.strictEqual(event.trigger.turn_max, undefined);
    assert.strictEqual(event.trigger.turn_min, 54);
});

test('Ahmici stays blocked when RBiH holds the Vitez basing cell despite HRHB control elsewhere in Vitez', () => {
    const event = loadedEventById('ahmici_massacre_1993');
    const state = makeAhmiciState(54);
    state.political.political_controllers = {
        'op:vitez:vitez_2': 'RBiH',
        'op:vitez:kruscica': 'HRHB',
        'op:vitez:preocica_3': 'HRHB',
    };

    assert.deepStrictEqual(evaluateEvents(state, rejectRandomness, 54, [event]).fired, []);
    assert.strictEqual((state.military.negotiation as any).capital.HRHB.war_crimes_events, 0);
    assert.strictEqual((state.military.negotiation as any).capital.HRHB.international_credibility, 50);
    assert.strictEqual((state.military.negotiation as any).strategic_dimensions.HRHB.international_standing.event_modifier, 0);
});

test('the general safe-areas card is the turn-57 Resolution 824 expansion, not a duplicate Resolution 819 card', () => {
    const event = loadedEventById('un_safe_areas_declared_1993');

    assert.match(event.title ?? '', /824/);
    assert.doesNotMatch(event.narrative ?? '', /Resolution 819/);
    assert.strictEqual(event.trigger.turn_min, 57);
    assert.strictEqual(event.trigger.turn_max, 57);
});

test('triggerMatches: turn_max — event with turn_max 80 does not match turn 81', () => {
    const ev = TEST_HISTORICAL.find((e) => e.id === 'test_early_war')!;
    const state = minimalState('war', 81);
    assert.strictEqual(triggerMatches(ev, state, 81), false);
});

test('triggerMatches: turn_max — event with turn_max 80 matches turn 80', () => {
    const ev = TEST_HISTORICAL.find((e) => e.id === 'test_early_war')!;
    const state = minimalState('war', 80);
    assert.strictEqual(triggerMatches(ev, state, 80), true);
});

test('evaluateEvents: war turn 10 fires matching historical events (via registry param)', () => {
    const state = minimalState('war', 10);
    const result = evaluateEvents(state, rejectRandomness, 10, TEST_REGISTRY);
    const ids = result.fired.map((f) => f.id).sort(strictCompare);
    assert.ok(ids.includes('test_early_war'));
    assert.ok(ids.includes('test_full_war'));
    assert.ok(!ids.includes('test_mid_war')); // turn_min 40
    assert.ok(!ids.includes('test_late_war')); // turn_min 80
    assert.strictEqual(result.fired.every((f) => typeof f.text === 'string'), true);
});

test('evaluateEvents: war turn 100 fires late and mid war events', () => {
    const state = minimalState('war', 100);
    const result = evaluateEvents(state, rejectRandomness, 100, TEST_REGISTRY);
    const ids = result.fired.map((f) => f.id);
    assert.ok(ids.includes('test_late_war'));
    assert.ok(ids.includes('test_mid_war'));
    assert.ok(ids.includes('test_full_war'));
});

test('evaluateEvents: same state + turn produces the same events_fired', () => {
    const state1 = minimalState('war', 50);
    const state2 = minimalState('war', 50);
    const result1 = evaluateEvents(state1, rejectRandomness, 50, TEST_REGISTRY);
    const result2 = evaluateEvents(state2, rejectRandomness, 50, TEST_REGISTRY);
    assert.deepStrictEqual(
        result1.fired.map((f) => ({ id: f.id, text: f.text })),
        result2.fired.map((f) => ({ id: f.id, text: f.text }))
    );
});

test('evaluateEvents: registry order stable — two calls produce identical fired order', () => {
    const state1 = minimalState('war', 100);
    const state2 = minimalState('war', 100);
    const a = evaluateEvents(state1, rejectRandomness, 100, TEST_REGISTRY).fired;
    const b = evaluateEvents(state2, rejectRandomness, 100, TEST_REGISTRY).fired;
    assert.strictEqual(a.length, b.length);
    for (let i = 0; i < a.length; i += 1) {
        assert.strictEqual(a[i]!.id, b[i]!.id);
        assert.strictEqual(a[i]!.text, b[i]!.text);
    }
});

test('evaluateEvents: peace phase returns empty fired', () => {
    const state = minimalState('peace', 10);
    const result = evaluateEvents(state, rejectRandomness, 10, TEST_REGISTRY);
    assert.strictEqual(result.fired.length, 0);
});

test('evaluateEvents: once-only events tracked and not re-fired', () => {
    const state = minimalState('war', 10);
    const r1 = evaluateEvents(state, rejectRandomness, 10, TEST_REGISTRY);
    assert.ok(r1.fired.some(f => f.id === 'test_early_war'));
    // Second call with same state (fired_event_ids now populated)
    const r2 = evaluateEvents(state, rejectRandomness, 10, TEST_REGISTRY);
    assert.ok(!r2.fired.some(f => f.id === 'test_early_war'), 'once-only event should not re-fire');
});

test('evaluateEvents: probability metadata cannot suppress a state-eligible event', () => {
    const state = minimalState('war', 95);
    let rngCalls = 0;
    const result = evaluateEvents(state, () => {
        rngCalls += 1;
        throw new Error('Engine Invariants 11.1: event evaluator consumed RNG');
    }, 95, TEST_RANDOM);

    assert.strictEqual(rngCalls, 0);
    assert.deepStrictEqual(
        result.fired.map((event) => event.id),
        TEST_RANDOM.map((event) => event.id).sort(strictCompare),
    );
});

test('triggerMatches: skips event when requires_events prerequisite not met', () => {
    const state = minimalState('war', 6);
    const prerequisite: EventDefinition = {
        id: 'prerequisite_event',
        trigger: { turn_min: 5, turn_max: 5, phase: 'war' },
        effect: { kind: 'narrative', text: 'Prerequisite event.' },
        once: true,
    };
    const dependent: EventDefinition = {
        id: 'dependent_event',
        trigger: { turn_min: 6, turn_max: 10, phase: 'war', requires_events: ['prerequisite_event'] },
        effect: { kind: 'narrative', text: 'Dependent event.' },
        once: true,
    };
    // Prerequisite has NOT fired — fired_event_ids is empty
    const result = evaluateEvents(state, rejectRandomness, 6, [prerequisite, dependent]);
    assert.ok(!result.fired.some(f => f.id === 'dependent_event'), 'dependent should not fire without prerequisite');
});

test('triggerMatches: fires event when requires_events prerequisite is met', () => {
    const state = minimalState('war', 6);
    // Simulate prerequisite already fired
    (state.military as { fired_event_ids: string[] }).fired_event_ids = ['prerequisite_event'];
    const dependent: EventDefinition = {
        id: 'dependent_event',
        trigger: { turn_min: 6, turn_max: 10, phase: 'war', requires_events: ['prerequisite_event'] },
        effect: { kind: 'narrative', text: 'Dependent event.' },
        once: true,
    };
    const result = evaluateEvents(state, rejectRandomness, 6, [dependent]);
    assert.ok(result.fired.some(f => f.id === 'dependent_event'), 'dependent should fire when prerequisite is met');
});

test('triggerMatches: requires ALL listed events in requires_events (not just one)', () => {
    const state = minimalState('war', 6);
    // Only one of two prerequisites fired
    (state.military as { fired_event_ids: string[] }).fired_event_ids = ['event_a'];
    const dependent: EventDefinition = {
        id: 'multi_dep_event',
        trigger: { turn_min: 6, turn_max: 10, phase: 'war', requires_events: ['event_a', 'event_b'] },
        effect: { kind: 'narrative', text: 'Multi-dependency event.' },
        once: true,
    };
    const result = evaluateEvents(state, rejectRandomness, 6, [dependent]);
    assert.ok(!result.fired.some(f => f.id === 'multi_dep_event'), 'should not fire with only one of two prerequisites');
});

test('evaluateEvents: an opted-in automatic dependent observes its parent receipt in the same turn', () => {
    const state = minimalState('war', 10);
    const parent: EventDefinition = {
        id: 'same_turn_parent',
        trigger: { turn_min: 10, turn_max: 10, phase: 'war' },
        effect: { kind: 'narrative', text: 'parent' },
        sets_flags: { same_turn_parent_fired: true },
        once: true,
    };
    const child = {
        id: 'same_turn_child',
        trigger: {
            turn_min: 10,
            turn_max: 10,
            phase: 'war',
            requires_events: ['same_turn_parent'],
            condition: { type: 'flag_equals', flag: 'same_turn_parent_fired', value: true },
        },
        effect: { kind: 'narrative', text: 'child' },
        once: true,
        same_turn_requires_events: true,
    } as EventDefinition;

    const result = evaluateEvents(state, rejectRandomness, 10, [child, parent]);

    assert.deepStrictEqual(result.fired.map((event) => event.id), ['same_turn_parent', 'same_turn_child']);
    assert.deepStrictEqual(state.military.fired_event_ids, ['same_turn_parent', 'same_turn_child']);
    assert.strictEqual(state.military.event_fire_counts?.same_turn_child, 1);
});

test.each(['comply_withdraw_hwez', 'defy_ultimatum_hwez'] as const)(
    'evaluateEvents: Markale, NATO %s, and the exclusion zone produce chronological receipts and effects',
    (responseId) => {
        const markale = loadedEventById('markale_massacre_1994');
        const ultimatum = loadedEventById('nato_ultimatum_sarajevo_1994');
        const exclusion = loadedEventById('sarajevo_exclusion_zone_1994');
        const events = [markale, ultimatum, exclusion];
        const state = minimalState('war', 96);
        state.meta.player_faction = 'RS';
        state.military.event_flags = { sarajevo_siege_active: true };
        state.military.formations = {
            rbih_brigade: {
                id: 'rbih_brigade',
                faction: 'RBiH',
                status: 'active',
                morale: 50,
            } as any,
        };
        state.military.negotiation = {
            strategic_dimensions: {
                RBiH: {},
                RS: {
                    international_standing: { base_value: 50, event_modifier: 0 },
                    patron_confidence: { base_value: 50, event_modifier: 0 },
                    military_credibility: { base_value: 50, event_modifier: 0 },
                },
                HRHB: {},
            },
        } as any;

        assert.deepStrictEqual(
        evaluateEvents(state, rejectRandomness, 96, events).fired.map((event) => event.id),
        ['markale_massacre_1994'],
        );

        state.meta.turn = 97;
        assert.deepStrictEqual(
        evaluateEvents(state, rejectRandomness, 97, events).fired.map((event) => event.id),
        ['nato_ultimatum_sarajevo_1994'],
        );
        assert.strictEqual(state.military.pending_event_decisions?.[0]?.event_id, 'nato_ultimatum_sarajevo_1994');
        resolveEventDecision(state, 'nato_ultimatum_sarajevo_1994', responseId);
        assert.strictEqual(state.military.pending_event_decisions?.length, 0);
        assert.deepStrictEqual(state.military.event_decision_log?.at(-1), {
        event_id: 'nato_ultimatum_sarajevo_1994',
        response_id: responseId,
        decision_source: 'player',
        faction: 'RS',
        turn: 97,
        });
        assert.strictEqual(
        state.military.event_flags?.[
            responseId === 'comply_withdraw_hwez' ? 'sarajevo_hwez_complied' : 'sarajevo_hwez_defied'
        ],
        true,
        );
        const rsDimensions = state.military.negotiation?.strategic_dimensions?.RS as any;
        // §6 E2: the Markale card's own RS international_standing −15 is now live, so it
        // stacks with the ultimatum response (+8 comply / −12 defy).
        assert.strictEqual(
        rsDimensions.international_standing.event_modifier,
        responseId === 'comply_withdraw_hwez' ? -15 + 8 : -15 - 12,
        );
        assert.strictEqual(
        rsDimensions.patron_confidence.event_modifier,
        responseId === 'comply_withdraw_hwez' ? -5 : 4,
        );
        assert.strictEqual(
        rsDimensions.military_credibility.event_modifier,
        responseId === 'comply_withdraw_hwez' ? -4 : 5,
        );

        state.meta.turn = 98;
        assert.deepStrictEqual(
        evaluateEvents(state, rejectRandomness, 98, events).fired.map((event) => event.id),
        ['sarajevo_exclusion_zone_1994'],
        );
        assert.deepStrictEqual(state.military.fired_event_ids, [
        'markale_massacre_1994',
        'nato_ultimatum_sarajevo_1994',
        'sarajevo_exclusion_zone_1994',
        ]);
        // The former RS supply -5 was retired 2026-11-17 (supply is connection, not stock): no reserve is written.
        assert.strictEqual((state.military as Record<string, any>).general_supply_reserve, undefined);
        assert.strictEqual(state.military.formations.rbih_brigade?.morale, 55);
        assert.deepStrictEqual(state.military.event_aggression_modifiers, [
        { faction: 'RS', delta: -0.1, expires_turn: 110 },
        ]);
    },
);

test('evaluateEvents: extending the NATO window does not bypass the Sarajevo siege condition', () => {
    const ultimatum = loadedEventById('nato_ultimatum_sarajevo_1994');
    const state = minimalState('war', 97);
    state.military.fired_event_ids = ['markale_massacre_1994'];

    assert.deepStrictEqual(evaluateEvents(state, rejectRandomness, 97, [ultimatum]).fired, []);
    assert.deepStrictEqual(state.military.fired_event_ids, ['markale_massacre_1994']);
});

test('evaluateEvents: a non-opted exact-window prerequisite remains unavailable after its parent fires', () => {
    const state = minimalState('war', 10);
    const parent: EventDefinition = {
        id: 'ordinary_parent',
        trigger: { turn_min: 10, turn_max: 10, phase: 'war' },
        effect: { kind: 'narrative', text: 'parent' },
        once: true,
    };
    const child: EventDefinition = {
        id: 'ordinary_child',
        trigger: { turn_min: 10, turn_max: 10, phase: 'war', requires_events: ['ordinary_parent'] },
        effect: { kind: 'narrative', text: 'child' },
        once: true,
    };

    assert.deepStrictEqual(
        evaluateEvents(state, rejectRandomness, 10, [child, parent]).fired.map((event) => event.id),
        ['ordinary_parent'],
    );
    state.meta.turn = 11;
    assert.deepStrictEqual(evaluateEvents(state, rejectRandomness, 11, [child, parent]).fired, []);
});

test('evaluateEvents: an opted-in child stays inert when its required parent receipt is absent', () => {
    const state = minimalState('war', 10);
    const child: EventDefinition = {
        id: 'missing_parent_child',
        trigger: {
            turn_min: 10,
            turn_max: 10,
            phase: 'war',
            requires_events: ['missing_parent'],
        },
        effect: { kind: 'narrative', text: 'must remain inert' },
        sets_flags: { missing_parent_child_effect: true },
        once: true,
        same_turn_requires_events: true,
    };

    const result = evaluateEvents(state, rejectRandomness, 10, [child]);

    assert.deepStrictEqual(result.fired, []);
    assert.deepStrictEqual(state.military.fired_event_ids, []);
    assert.strictEqual(state.military.event_flags?.missing_parent_child_effect, undefined);
    assert.strictEqual(state.military.event_fire_counts?.missing_parent_child, undefined);
});

test('evaluateEvents: the post-primary wave is one canonical snapshot without third-level cascading', () => {
    const state = minimalState('war', 12);
    const defs = [
        {
            id: 'snapshot_parent',
            trigger: { turn_min: 12, phase: 'war' },
            effect: { kind: 'narrative', text: 'parent' },
            once: true,
        },
        {
            id: 'snapshot_child_b',
            priority: 20,
            trigger: { turn_min: 12, phase: 'war', requires_events: ['snapshot_parent'] },
            effect: { kind: 'narrative', text: 'child b' },
            once: true,
            same_turn_requires_events: true,
        },
        {
            id: 'snapshot_child_a',
            priority: 10,
            trigger: { turn_min: 12, phase: 'war', requires_events: ['snapshot_parent'] },
            effect: { kind: 'narrative', text: 'child a' },
            once: true,
            same_turn_requires_events: true,
        },
        {
            id: 'snapshot_grandchild',
            trigger: { turn_min: 12, phase: 'war', requires_events: ['snapshot_child_a'] },
            effect: { kind: 'narrative', text: 'grandchild' },
            once: true,
            same_turn_requires_events: true,
        },
    ] as EventDefinition[];

    const result = evaluateEvents(state, rejectRandomness, 12, defs.reverse());

    assert.deepStrictEqual(
        result.fired.map((event) => event.id),
        ['snapshot_parent', 'snapshot_child_a', 'snapshot_child_b'],
    );
    assert.strictEqual(state.military.event_fire_counts?.snapshot_child_a, 1);
    assert.strictEqual(state.military.event_fire_counts?.snapshot_child_b, 1);
    assert.strictEqual(state.military.event_fire_counts?.snapshot_grandchild, undefined);
});
