import { describe, expect, it } from 'vitest';

import { isStandingOgDefenseBrigadeAvailable } from '../src/sim/combat/standing_og_defense.js';
import type { FormationId, GameState } from '../src/state/game_state.js';

function makeState(): GameState {
    return {
        meta: { turn: 5, phase: 'war', seed: 'standing-og-availability' },
        factions: [],
        military: {
            formations: {
                available: {
                    id: 'available',
                    name: 'Available',
                    faction: 'RBiH',
                    kind: 'brigade',
                    status: 'active',
                    personnel: 1000,
                    cohesion: 60,
                    morale: 60,
                    experience: 0.3,
                    location_osid: 'op:test:home',
                },
                arbih_246th_vitezka_mountain: {
                    id: 'arbih_246th_vitezka_mountain',
                    name: '246th Mountain',
                    faction: 'RBiH',
                    kind: 'brigade',
                    status: 'active',
                    personnel: 600,
                    cohesion: 60,
                    morale: 60,
                    experience: 0.3,
                    location_osid: 'op:zvornik:sapna',
                },
                arbih_1st_cerska: {
                    id: 'arbih_1st_cerska',
                    name: '1st Cerska',
                    faction: 'RBiH',
                    kind: 'brigade',
                    status: 'active',
                    personnel: 600,
                    cohesion: 60,
                    morale: 60,
                    experience: 0.3,
                    location_osid: 'op:vlasenica:cerska_2',
                },
                operation_participant: {
                    id: 'operation_participant',
                    name: 'Operation participant',
                    faction: 'RBiH',
                    kind: 'brigade',
                    status: 'active',
                    personnel: 1000,
                    cohesion: 60,
                    morale: 60,
                    experience: 0.3,
                    location_osid: 'op:test:assembly',
                },
                disrupted: {
                    id: 'disrupted',
                    name: 'Disrupted',
                    faction: 'RBiH',
                    kind: 'brigade',
                    status: 'active',
                    personnel: 1000,
                    cohesion: 60,
                    morale: 60,
                    experience: 0.3,
                    disrupted_turns: 1,
                    location_osid: 'op:test:home',
                },
                moving: {
                    id: 'moving',
                    name: 'Moving',
                    faction: 'RBiH',
                    kind: 'brigade',
                    status: 'active',
                    personnel: 1000,
                    cohesion: 60,
                    morale: 60,
                    experience: 0.3,
                    location_osid: 'op:test:home',
                },
                ordered: {
                    id: 'ordered',
                    name: 'Ordered',
                    faction: 'RBiH',
                    kind: 'brigade',
                    status: 'active',
                    personnel: 1000,
                    cohesion: 60,
                    morale: 60,
                    experience: 0.3,
                    location_osid: 'op:test:home',
                },
            },
            corps_command: {
                arbih_test_corps: {
                    corps_id: 'arbih_test_corps',
                    faction: 'RBiH',
                    stance: 'offensive',
                    active_operations: [{
                        name: 'Assembly operation',
                        type: 'sector_attack',
                        phase: 'execution',
                        started_turn: 0,
                        participating_brigades: ['operation_participant'],
                    }],
                },
                arbih_2nd_corps: {
                    corps_id: 'arbih_2nd_corps',
                    faction: 'RBiH',
                    stance: 'offensive',
                    active_operations: [],
                    queued_operations: ['Srebrenica–Cerska Link-Up'],
                },
            },
            brigade_movement_state: {
                moving: {
                    status: 'in_transit',
                    destination_sids: ['op:test:assembly'],
                },
            },
            brigade_movement_orders: {
                ordered: {
                    destination_sids: ['op:test:assembly'],
                },
            },
        },
        political: {},
    } as unknown as GameState;
}

describe('standing OG reactive-defense availability', () => {
    it('respects the queued-operation roster without borrowing committed formations', () => {
        const state = makeState();

        expect(isStandingOgDefenseBrigadeAvailable(state, 'available' as FormationId)).toBe(true);
        expect(isStandingOgDefenseBrigadeAvailable(state, 'operation_participant' as FormationId)).toBe(false);
        expect(isStandingOgDefenseBrigadeAvailable(state, 'disrupted' as FormationId)).toBe(false);
        expect(isStandingOgDefenseBrigadeAvailable(state, 'moving' as FormationId)).toBe(false);
        expect(isStandingOgDefenseBrigadeAvailable(state, 'ordered' as FormationId)).toBe(false);
        expect(isStandingOgDefenseBrigadeAvailable(state, 'arbih_246th_vitezka_mountain' as FormationId)).toBe(true);
        expect(isStandingOgDefenseBrigadeAvailable(state, 'arbih_1st_cerska' as FormationId)).toBe(false);
    });

    it('defence fix D1: a participant of an operation still in planning stays in the defence roster', () => {
        const state = makeState();
        const op = (state.military.corps_command as any).arbih_test_corps.active_operations[0];

        op.phase = 'planning';
        expect(isStandingOgDefenseBrigadeAvailable(state, 'operation_participant' as FormationId)).toBe(true);

        op.phase = 'execution';
        expect(isStandingOgDefenseBrigadeAvailable(state, 'operation_participant' as FormationId)).toBe(false);

        op.phase = 'recovery';
        op.execution_started_turn = 1;
        expect(isStandingOgDefenseBrigadeAvailable(state, 'operation_participant' as FormationId)).toBe(false);
    });

    it('RECOVERY-ROSTER (Obala 2): a participant of an operation that went from planning straight to recovery stays on the roster', () => {
        const state = makeState();
        const op = (state.military.corps_command as any).arbih_test_corps.active_operations[0];

        // A politically blocked operation: planning -> recovery, never executed (no stamp).
        op.phase = 'recovery';
        op.recovery_reason = 'political_blocked';
        delete op.execution_started_turn;
        expect(isStandingOgDefenseBrigadeAvailable(state, 'operation_participant' as FormationId)).toBe(true);

        // The reason does not decide it: the same reason on an operation that executed stays excluded.
        op.execution_started_turn = 3;
        expect(isStandingOgDefenseBrigadeAvailable(state, 'operation_participant' as FormationId)).toBe(false);

        op.recovery_reason = 'completed';
        expect(isStandingOgDefenseBrigadeAvailable(state, 'operation_participant' as FormationId)).toBe(false);

        // Any reason without the stamp keeps the brigade on its own sector's roster.
        delete op.execution_started_turn;
        expect(isStandingOgDefenseBrigadeAvailable(state, 'operation_participant' as FormationId)).toBe(true);
    });

    it('RECOVERY-ROSTER: the empty-sector fallback still excludes every operation participant', () => {
        const state = makeState();
        const op = (state.military.corps_command as any).arbih_test_corps.active_operations[0];
        op.phase = 'recovery';
        op.recovery_reason = 'political_blocked';
        expect(isStandingOgDefenseBrigadeAvailable(
            state, 'operation_participant' as FormationId, { planningParticipantsDefend: false },
        )).toBe(false);
    });

    it('defence fix D1: a planning-phase participant that has marched or holds an order is still excluded', () => {
        const state = makeState();
        const op = (state.military.corps_command as any).arbih_test_corps.active_operations[0];
        op.phase = 'planning';
        op.participating_brigades = ['operation_participant', 'moving', 'ordered'];

        expect(isStandingOgDefenseBrigadeAvailable(state, 'moving' as FormationId)).toBe(false);
        expect(isStandingOgDefenseBrigadeAvailable(state, 'ordered' as FormationId)).toBe(false);
    });
});
