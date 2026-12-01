import { describe, expect, it } from 'vitest';

import { CURRENT_SCHEMA_VERSION } from '../src/state/game_state.js';
import { deserializeState } from '../src/state/serialize.js';

function currentVersionState(): any {
    return {
        schema_version: CURRENT_SCHEMA_VERSION,
        meta: {
            turn: 0,
            seed: 'save-migration-validator-rejection',
            referendum_held: false,
            referendum_turn: null,
            war_start_turn: null,
            peace_scheduled_referendum_turn: null,
            peace_scheduled_war_start_turn: null,
            referendum_eligible_turn: null,
            referendum_deadline_turn: null,
            game_over: false,
            player_faction: 'RBiH',
            decision_mode: 'historical',
        },
        factions: [
            {
                id: 'RBiH',
                profile: { authority: 1, legitimacy: 1, control: 1, logistics: 1, exhaustion: 0 },
                areasOfResponsibility: [],
                supply_sources: [],
                command_capacity: 0,
                negotiation: {
                    pressure: 0,
                    last_change_turn: null,
                    capital: 0,
                    spent_total: 0,
                    last_capital_change_turn: null,
                },
                declaration_pressure: 0,
                declared: false,
                declaration_turn: null,
            },
        ],
        paramilitary_decision_history: [],
        military: {
            front_segments: {},
            theatres: {},
            army_theatre_assignment: {},
            formations: {},
            front_posture: {},
            front_posture_regions: {},
            front_pressure: {},
            assignable_front_segments: [],
            brigade_front_assignment: {},
            militia_pools: {},
            war_militia_strength: {},
            war_jna: { transition_begun: false, withdrawal_progress: 0, asset_transfer_rs: 0 },
            army_co_decision_traces: {},
            army_corps_directives_by_faction: {},
            event_decision_log: [],
            fired_event_ids: [],
            event_readiness: {},
            event_fire_counts: {},
            event_last_fired_turn: {},
            event_flags: {},
            enabled_event_ids: [],
            event_overflow_queue: [],
            event_aggression_modifiers: [],
            recruitment_modifiers: [],
            equipment_quality_modifiers: [],
            cost_ledger_annotations: [],
            pending_convoy_decisions: [],
            convoy_decision_history: [],
            pending_reserve_requests: [],
            reserve_request_history: [],
            triggered_operations_accepted: {},
            declined_operations: {},
            used_operation_names: {},
            pending_officer_events: [],
            officer_decision_history: [],
            cascade_penalties: [],
            offensive_ops_suppressions: [],
            alliance_locks: [],
            bot_priority_shifts: [],
            closed_event_ids: [],
            event_causality_log: [],
            pending_event_decisions: [],
            pending_event_notifications: [],
            phantoms_spawned: [],
            corps_front_sectors: {},
            sector_intel: {},
        },
        political: {
            political_controllers: {},
            negotiation_status: { ceasefire_active: false, ceasefire_since_turn: null, last_offer_turn: null },
            ceasefire: {},
            negotiation_ledger: [],
            supply_rights: { corridors: [] },
            municipalities: {},
            war_consolidation_until: {},
            war_control_strain: {},
            war_supply_pressure: {},
            war_supply_condition: {},
            war_exhaustion: {},
            war_exhaustion_local: {},
        },
        displacement: {
            displacement_state: {},
            civilian_casualties: {},
            war_displacement_initiated: {},
            hostile_takeover_timers: {},
            displacement_camp_state: {},
            minority_flight_state: {},
            settlement_displacement: {},
            settlement_displacement_started_turn: {},
            municipality_displacement: {},
            displacement_event_log: [],
            sustainability_state: {},
            displacement_humanitarian_aggregates: {},
            displacement_origin_dest_arrivals: {},
            displacement_recent_by_turn: {},
        },
    };
}

describe('save migration validator hardening', () => {
    it('rejects a negative militia casualty count', () => {
        const state = currentVersionState();
        state.military.casualty_ledger = {
            RBiH: {
                killed: 0, wounded: 0, missing_captured: 0,
                equipment_lost: { tanks: 0, artillery: 0, aa_systems: 0 },
                per_formation: {},
                per_militia_pool: { 'gorazde:RBiH': { killed: -1, wounded: 0, missing_captured: 0 } },
            },
        };

        expect(() => deserializeState(JSON.stringify(state))).toThrow(
            /per_militia_pool\.gorazde:RBiH\.killed must be a finite non-negative number/
        );
    });

    it('rejects a non-finite militia casualty count', () => {
        const state = currentVersionState();
        state.military.casualty_ledger = {
            RBiH: {
                killed: 0, wounded: 0, missing_captured: 0,
                equipment_lost: { tanks: 0, artillery: 0, aa_systems: 0 },
                per_formation: {},
                per_militia_pool: { 'gorazde:RBiH': { killed: 0, wounded: 'many', missing_captured: 0 } },
            },
        };

        expect(() => deserializeState(JSON.stringify(state))).toThrow(
            /per_militia_pool\.gorazde:RBiH\.wounded must be a finite non-negative number/
        );
    });

    it('rejects a militia casualty row that is not keyed by a militia pool key', () => {
        const state = currentVersionState();
        state.military.casualty_ledger = {
            RBiH: {
                killed: 0, wounded: 0, missing_captured: 0,
                equipment_lost: { tanks: 0, artillery: 0, aa_systems: 0 },
                per_formation: {},
                // A bare formation id here is the exact confusion the split record prevents.
                per_militia_pool: { arbih_1st_brigade: { killed: 0, wounded: 0, missing_captured: 0 } },
            },
        };

        expect(() => deserializeState(JSON.stringify(state))).toThrow(
            /per_militia_pool\.arbih_1st_brigade must use a composite militia pool key/
        );
    });

    it('rejects a negative militia wounded_pending value', () => {
        const state = currentVersionState();
        state.military.militia_pools = {
            'gorazde:RBiH': {
                mun_id: 'gorazde', faction: 'RBiH',
                available: 0, committed: 0, exhausted: 0, updated_turn: 0,
                wounded_pending: -5,
            },
        };

        expect(() => deserializeState(JSON.stringify(state))).toThrow(
            /militia_pools\.gorazde:RBiH\.wounded_pending must be a finite non-negative number/
        );
    });

    it('rejects a current-version save missing required sector intelligence memory', () => {
        const state = currentVersionState();
        delete state.military.sector_intel;

        expect(() => deserializeState(JSON.stringify(state))).toThrow(
            /Save schema validation failed after migration[\s\S]*v37[\s\S]*military\.sector_intel/
        );
    });

    it('rejects a current-version save missing the materialized corps-front snapshot', () => {
        const state = currentVersionState();
        delete state.military.corps_front_sectors;

        expect(() => deserializeState(JSON.stringify(state))).toThrow(
            /Save schema validation failed after migration[\s\S]*v37[\s\S]*military\.corps_front_sectors/
        );
    });

    it('rejects a current-version save missing a required-as-of-version field', () => {
        const state = currentVersionState();
        delete state.political.negotiation_status;

        expect(() => deserializeState(JSON.stringify(state))).toThrow(
            /Save schema validation failed after migration[\s\S]*v4[\s\S]*political\.negotiation_status/
        );
    });

    it('rejects a current-version save missing military army CO decision traces', () => {
        const state = currentVersionState();
        delete state.military.army_co_decision_traces;

        expect(() => deserializeState(JSON.stringify(state))).toThrow(
            /Save schema validation failed after migration[\s\S]*v10[\s\S]*military\.army_co_decision_traces/
        );
    });

    it('rejects a current-version save missing military army corps directives by faction', () => {
        const state = currentVersionState();
        delete state.military.army_corps_directives_by_faction;

        expect(() => deserializeState(JSON.stringify(state))).toThrow(
            /Save schema validation failed after migration[\s\S]*v10[\s\S]*military\.army_corps_directives_by_faction/
        );
    });

    it('rejects a current-version save missing military event decision log', () => {
        const state = currentVersionState();
        delete state.military.event_decision_log;

        expect(() => deserializeState(JSON.stringify(state))).toThrow(
            /Save schema validation failed after migration[\s\S]*v14[\s\S]*military\.event_decision_log/
        );
    });

    it.each([
        ['fired_event_ids', 15],
        ['event_readiness', 15],
        ['event_fire_counts', 15],
        ['event_last_fired_turn', 15],
        ['event_flags', 15],
        ['enabled_event_ids', 15],
    ])('rejects a current-version save missing military event bookkeeping substrate %s', (field, version) => {
        const state = currentVersionState();
        delete state.military[field];

        expect(() => deserializeState(JSON.stringify(state))).toThrow(
            new RegExp(`Save schema validation failed after migration[\\s\\S]*v${version}[\\s\\S]*military\\.${field}`)
        );
    });

    it('rejects a current-version save missing displacement event log', () => {
        const state = currentVersionState();
        delete state.displacement.displacement_event_log;

        expect(() => deserializeState(JSON.stringify(state))).toThrow(
            /Save schema validation failed after migration[\s\S]*v7[\s\S]*displacement\.displacement_event_log/
        );
    });

    it.each([
        ['war_consolidation_until', 6],
        ['war_control_strain', 6],
        ['war_supply_pressure', 7],
        ['war_supply_condition', 7],
        ['war_exhaustion', 7],
        ['war_exhaustion_local', 7],
    ])('rejects a current-version save missing political war substrate record %s', (field, version) => {
        const state = currentVersionState();
        delete state.political[field];

        expect(() => deserializeState(JSON.stringify(state))).toThrow(
            new RegExp(`Save schema validation failed after migration[\\s\\S]*v${version}[\\s\\S]*political\\.${field}`)
        );
    });

    it.each([
        'displacement_humanitarian_aggregates',
        'displacement_origin_dest_arrivals',
        'displacement_recent_by_turn',
    ])('rejects a current-version save missing displacement aggregate record %s', (field) => {
        const state = currentVersionState();
        delete state.displacement[field];

        expect(() => deserializeState(JSON.stringify(state))).toThrow(
            new RegExp(`Save schema validation failed after migration[\\s\\S]*v8[\\s\\S]*displacement\\.${field}`)
        );
    });

    it.each([
        ['war_displacement_initiated', 17],
        ['hostile_takeover_timers', 17],
        ['displacement_camp_state', 17],
    ])('rejects a current-version save missing displacement operational substrate %s', (field, version) => {
        const state = currentVersionState();
        delete state.displacement[field];

        expect(() => deserializeState(JSON.stringify(state))).toThrow(
            new RegExp(`Save schema validation failed after migration[\\s\\S]*v${version}[\\s\\S]*displacement\\.${field}`)
        );
    });

    it.each([
        ['war_displacement_initiated', []],
        ['hostile_takeover_timers', null],
        ['displacement_camp_state', []],
    ])('rejects a current-version save with invalid displacement operational substrate %s', (field, value) => {
        const state = currentVersionState();
        state.displacement[field] = value;

        expect(() => deserializeState(JSON.stringify(state))).toThrow(
            new RegExp(`Save schema validation failed after migration[\\s\\S]*v17[\\s\\S]*displacement\\.${field}`)
        );
    });

    it.each([
        'displacement_state',
        'minority_flight_state',
        'sustainability_state',
    ])('rejects a current-version save missing displacement lazy map %s', (field) => {
        const state = currentVersionState();
        delete state.displacement[field];

        expect(() => deserializeState(JSON.stringify(state))).toThrow(
            new RegExp(`Save schema validation failed after migration[\\s\\S]*v18[\\s\\S]*displacement\\.${field}`)
        );
    });

    it.each([
        ['displacement_state', []],
        ['minority_flight_state', null],
        ['sustainability_state', []],
    ])('rejects a current-version save with invalid displacement lazy map %s', (field, value) => {
        const state = currentVersionState();
        state.displacement[field] = value;

        expect(() => deserializeState(JSON.stringify(state))).toThrow(
            new RegExp(`Save schema validation failed after migration[\\s\\S]*v18[\\s\\S]*displacement\\.${field}`)
        );
    });

    it('rejects a current-version save missing displacement civilian casualties', () => {
        const state = currentVersionState();
        delete state.displacement.civilian_casualties;

        expect(() => deserializeState(JSON.stringify(state))).toThrow(
            /Save schema validation failed after migration[\s\S]*v19[\s\S]*displacement\.civilian_casualties/
        );
    });

    it('rejects a current-version save with non-object displacement civilian casualties', () => {
        const state = currentVersionState();
        state.displacement.civilian_casualties = [];

        expect(() => deserializeState(JSON.stringify(state))).toThrow(
            /Save schema validation failed after migration[\s\S]*v19[\s\S]*displacement\.civilian_casualties/
        );
    });

    it.each([
        ['missing killed', { fled_abroad: 0 }],
        ['missing fled_abroad', { killed: 0 }],
        ['negative killed', { killed: -1, fled_abroad: 0 }],
        ['negative fled_abroad', { killed: 0, fled_abroad: -1 }],
        ['non-finite killed', { killed: Number.POSITIVE_INFINITY, fled_abroad: 0 }],
        ['non-numeric fled_abroad', { killed: 0, fled_abroad: '0' }],
    ])('rejects a current-version save with malformed displacement civilian casualties entry: %s', (_name, entry) => {
        const state = currentVersionState();
        state.displacement.civilian_casualties = { RBiH: entry };

        expect(() => deserializeState(JSON.stringify(state))).toThrow(
            /Save schema validation failed after migration[\s\S]*v19[\s\S]*displacement\.civilian_casualties/
        );
    });

    it('rejects a current-version save missing nested displacement lazy maps even with legacy top-level residue', () => {
        const state = currentVersionState();
        delete state.displacement.displacement_state;
        delete state.displacement.minority_flight_state;
        delete state.displacement.sustainability_state;
        state.displacement_state = { legacy_mun: { original_population: 10, displaced_out: 0, displaced_in: 0, lost_population: 0 } };
        state.minority_flight_state = { legacy_sid: { settlement_id: 'legacy_sid', flight_turn: 1 } };
        state.sustainability_state = { legacy_mun: { mun_id: 'legacy_mun', sustainability_score: 1, collapsed: false } };

        expect(() => deserializeState(JSON.stringify(state))).toThrow(
            /Save schema validation failed after migration[\s\S]*v18[\s\S]*displacement\.displacement_state/
        );
    });

    it.each([
        'settlement_displacement',
        'settlement_displacement_started_turn',
        'municipality_displacement',
    ])('rejects a current-version save missing Phase F displacement capacity record %s', (field) => {
        const state = currentVersionState();
        delete state.displacement[field];

        expect(() => deserializeState(JSON.stringify(state))).toThrow(
            new RegExp(`Save schema validation failed after migration[\\s\\S]*v16[\\s\\S]*displacement\\.${field}`)
        );
    });

    it('rejects a current-version save missing nested Phase F capacity maps even with legacy top-level residue', () => {
        const state = currentVersionState();
        delete state.displacement.settlement_displacement;
        state.settlement_displacement = { legacy_sid: 0.1 };

        expect(() => deserializeState(JSON.stringify(state))).toThrow(
            /Save schema validation failed after migration[\s\S]*v16[\s\S]*displacement\.settlement_displacement/
        );
    });

    it('rejects a current-version save missing nested displacement operational maps even with legacy top-level residue', () => {
        const state = currentVersionState();
        delete state.displacement.hostile_takeover_timers;
        state.hostile_takeover_timers = { legacy_osid: { mun_id: 'legacy', from_faction: 'RBiH', to_faction: 'RS', started_turn: 1 } };

        expect(() => deserializeState(JSON.stringify(state))).toThrow(
            /Save schema validation failed after migration[\s\S]*v17[\s\S]*displacement\.hostile_takeover_timers/
        );
    });

    it.each([
        ['displacement_humanitarian_aggregates', []],
        ['displacement_origin_dest_arrivals', []],
        ['displacement_recent_by_turn', null],
    ])('rejects a current-version save with invalid displacement aggregate record %s', (field, value) => {
        const state = currentVersionState();
        state.displacement[field] = value;

        expect(() => deserializeState(JSON.stringify(state))).toThrow(
            new RegExp(`Save schema validation failed after migration[\\s\\S]*v8[\\s\\S]*displacement\\.${field}`)
        );
    });

    it('migrates a v1 save before applying current-version required-field validation', () => {
        const state = currentVersionState();
        state.schema_version = 1;
        delete state.meta.referendum_held;
        delete state.political.negotiation_status;
        delete state.military.army_co_decision_traces;
        delete state.military.army_corps_directives_by_faction;
        delete state.military.event_decision_log;
        delete state.military.fired_event_ids;
        delete state.military.event_readiness;
        delete state.military.event_fire_counts;
        delete state.military.event_last_fired_turn;
        delete state.military.event_flags;
        delete state.military.enabled_event_ids;
        delete state.military.event_overflow_queue;
        delete state.military.event_aggression_modifiers;
        delete state.military.recruitment_modifiers;
        delete state.military.equipment_quality_modifiers;
        delete state.military.pending_event_decisions;
        delete state.military.pending_event_notifications;
        delete state.displacement.displacement_event_log;
        delete state.displacement.war_displacement_initiated;
        delete state.displacement.hostile_takeover_timers;
        delete state.displacement.displacement_camp_state;
        delete state.displacement.displacement_state;
        delete state.displacement.minority_flight_state;
        delete state.displacement.sustainability_state;
        delete state.displacement.civilian_casualties;
        delete state.displacement.displacement_humanitarian_aggregates;
        delete state.displacement.displacement_origin_dest_arrivals;
        delete state.displacement.displacement_recent_by_turn;

        const migrated = deserializeState(JSON.stringify(state));

        expect(migrated.schema_version).toBe(CURRENT_SCHEMA_VERSION);
        expect(migrated.meta.referendum_held).toBe(false);
        expect(migrated.political.negotiation_status).toEqual({
            ceasefire_active: false,
            ceasefire_since_turn: null,
            last_offer_turn: null,
            last_counter_turn: {},
        });
        expect(migrated.military.army_co_decision_traces).toEqual({});
        expect(migrated.military.army_corps_directives_by_faction).toEqual({});
        expect(migrated.military.event_decision_log).toEqual([]);
        expect(migrated.military.fired_event_ids).toEqual([]);
        expect(migrated.military.event_readiness).toEqual({});
        expect(migrated.military.event_fire_counts).toEqual({});
        expect(migrated.military.event_last_fired_turn).toEqual({});
        expect(migrated.military.event_flags).toEqual({});
        expect(migrated.military.enabled_event_ids).toEqual([]);
        expect(migrated.military.event_overflow_queue).toEqual([]);
        expect(migrated.military.event_aggression_modifiers).toEqual([]);
        expect(migrated.military.recruitment_modifiers).toEqual([]);
        expect(migrated.military.equipment_quality_modifiers).toEqual([]);
        expect(migrated.military.pending_event_decisions).toEqual([]);
        expect(migrated.military.pending_event_notifications).toEqual([]);
        expect(migrated.displacement.displacement_event_log).toEqual([]);
        expect(migrated.displacement.war_displacement_initiated).toEqual({});
        expect(migrated.displacement.hostile_takeover_timers).toEqual({});
        expect(migrated.displacement.displacement_camp_state).toEqual({});
        expect(migrated.displacement.displacement_state).toEqual({});
        expect(migrated.displacement.minority_flight_state).toEqual({});
        expect(migrated.displacement.sustainability_state).toEqual({});
        expect(migrated.displacement.civilian_casualties).toEqual({});
        expect(migrated.displacement.displacement_humanitarian_aggregates).toEqual({});
        expect(migrated.displacement.displacement_origin_dest_arrivals).toEqual({});
        expect(migrated.displacement.displacement_recent_by_turn).toEqual({});
    });

    it('materializes v16 Phase F displacement capacity records for v15 saves', () => {
        const state = currentVersionState();
        state.schema_version = 15;
        delete state.displacement.settlement_displacement;
        delete state.displacement.settlement_displacement_started_turn;
        delete state.displacement.municipality_displacement;

        const migrated = deserializeState(JSON.stringify(state));

        expect(migrated.schema_version).toBe(CURRENT_SCHEMA_VERSION);
        expect(migrated.displacement.settlement_displacement).toEqual({});
        expect(migrated.displacement.settlement_displacement_started_turn).toEqual({});
        expect(migrated.displacement.municipality_displacement).toEqual({});
    });

    it('rescues legacy top-level Phase F capacity maps for v15 saves before v16 validation', () => {
        const state = currentVersionState();
        state.schema_version = 15;
        delete state.displacement.settlement_displacement;
        delete state.displacement.settlement_displacement_started_turn;
        delete state.displacement.municipality_displacement;
        state.settlement_displacement = { legacy_sid: 0.1 };
        state.settlement_displacement_started_turn = { legacy_sid: 2 };
        state.municipality_displacement = { legacy_mun: 0.2 };

        const migrated = deserializeState(JSON.stringify(state));

        expect(migrated.schema_version).toBe(CURRENT_SCHEMA_VERSION);
        expect(migrated.displacement.settlement_displacement).toEqual({ legacy_sid: 0.1 });
        expect(migrated.displacement.settlement_displacement_started_turn).toEqual({ legacy_sid: 2 });
        expect(migrated.displacement.municipality_displacement).toEqual({ legacy_mun: 0.2 });
    });

    it('materializes v17 displacement operational records for v16 saves', () => {
        const state = currentVersionState();
        state.schema_version = 16;
        delete state.displacement.war_displacement_initiated;
        delete state.displacement.hostile_takeover_timers;
        delete state.displacement.displacement_camp_state;

        const migrated = deserializeState(JSON.stringify(state));

        expect(migrated.schema_version).toBe(CURRENT_SCHEMA_VERSION);
        expect(migrated.displacement.war_displacement_initiated).toEqual({});
        expect(migrated.displacement.hostile_takeover_timers).toEqual({});
        expect(migrated.displacement.displacement_camp_state).toEqual({});
    });

    it('rescues legacy top-level displacement operational records for v16 saves before v17 validation', () => {
        const state = currentVersionState();
        state.schema_version = 16;
        delete state.displacement.war_displacement_initiated;
        delete state.displacement.hostile_takeover_timers;
        delete state.displacement.displacement_camp_state;
        state.war_displacement_initiated = { legacy_mun: 4 };
        state.hostile_takeover_timers = {
            legacy_osid: { mun_id: 'legacy_mun', from_faction: 'RBiH', to_faction: 'RS', started_turn: 2 },
        };
        state.displacement_camp_state = {
            legacy_mun: { mun_id: 'legacy_mun', population: 12, started_turn: 2 },
        };

        const migrated = deserializeState(JSON.stringify(state));

        expect(migrated.schema_version).toBe(CURRENT_SCHEMA_VERSION);
        expect(migrated.displacement.war_displacement_initiated).toEqual({ legacy_mun: 4 });
        expect(migrated.displacement.hostile_takeover_timers).toEqual({
            legacy_osid: { mun_id: 'legacy_mun', from_faction: 'RBiH', to_faction: 'RS', started_turn: 2 },
        });
        expect(migrated.displacement.displacement_camp_state).toEqual({
            legacy_mun: { mun_id: 'legacy_mun', population: 12, started_turn: 2 },
        });
    });

    it('materializes v18 displacement lazy maps for v17 saves', () => {
        const state = currentVersionState();
        state.schema_version = 17;
        delete state.displacement.displacement_state;
        delete state.displacement.minority_flight_state;
        delete state.displacement.sustainability_state;

        const migrated = deserializeState(JSON.stringify(state));

        expect(migrated.schema_version).toBe(CURRENT_SCHEMA_VERSION);
        expect(migrated.displacement.displacement_state).toEqual({});
        expect(migrated.displacement.minority_flight_state).toEqual({});
        expect(migrated.displacement.sustainability_state).toEqual({});
    });

    it('rescues legacy top-level displacement lazy maps for v17 saves before v18 validation', () => {
        const state = currentVersionState();
        state.schema_version = 17;
        delete state.displacement.displacement_state;
        delete state.displacement.minority_flight_state;
        delete state.displacement.sustainability_state;
        state.displacement_state = { legacy_mun: { original_population: 10, displaced_out: 0, displaced_in: 0, lost_population: 0 } };
        state.minority_flight_state = { legacy_sid: { settlement_id: 'legacy_sid', flight_turn: 1 } };
        state.sustainability_state = { legacy_mun: { mun_id: 'legacy_mun', sustainability_score: 1, collapsed: false } };

        const migrated = deserializeState(JSON.stringify(state)) as any;

        expect(migrated.schema_version).toBe(CURRENT_SCHEMA_VERSION);
        expect(migrated.displacement.displacement_state).toEqual({
            legacy_mun: { original_population: 10, displaced_out: 0, displaced_in: 0, lost_population: 0 },
        });
        expect(migrated.displacement.minority_flight_state).toEqual({
            legacy_sid: { settlement_id: 'legacy_sid', flight_turn: 1 },
        });
        expect(migrated.displacement.sustainability_state).toEqual({
            legacy_mun: { mun_id: 'legacy_mun', sustainability_score: 1, collapsed: false },
        });
        expect(Object.prototype.hasOwnProperty.call(migrated, 'displacement_state')).toBe(false);
        expect(Object.prototype.hasOwnProperty.call(migrated, 'minority_flight_state')).toBe(false);
        expect(Object.prototype.hasOwnProperty.call(migrated, 'sustainability_state')).toBe(false);
    });

    it('materializes v19 civilian casualties for v18 saves', () => {
        const state = currentVersionState();
        state.schema_version = 18;
        delete state.displacement.civilian_casualties;

        const migrated = deserializeState(JSON.stringify(state));

        expect(migrated.schema_version).toBe(CURRENT_SCHEMA_VERSION);
        expect(migrated.displacement.civilian_casualties).toEqual({});
    });

    it('materializes v20 phantom-spawn markers for v19 saves', () => {
        const state = currentVersionState();
        state.schema_version = 19;
        delete state.military.phantoms_spawned;

        const migrated = deserializeState(JSON.stringify(state));

        expect(migrated.schema_version).toBe(CURRENT_SCHEMA_VERSION);
        expect(migrated.military.phantoms_spawned).toEqual([]);
    });

    it('preserves v19 phantom-spawn marker order and contents', () => {
        const state = currentVersionState();
        state.schema_version = 19;
        state.military.phantoms_spawned = ['jna_phantom_b', 'jna_phantom_a', 'jna_phantom_b'];

        const migrated = deserializeState(JSON.stringify(state));

        expect(migrated.schema_version).toBe(CURRENT_SCHEMA_VERSION);
        expect(migrated.military.phantoms_spawned).toEqual(['jna_phantom_b', 'jna_phantom_a', 'jna_phantom_b']);
    });

    it('rejects current-version saves missing phantom-spawn markers', () => {
        const state = currentVersionState();
        delete state.military.phantoms_spawned;

        expect(() => deserializeState(JSON.stringify(state))).toThrow(
            /Save schema validation failed after migration[\s\S]*v20[\s\S]*military\.phantoms_spawned/
        );
    });

    it('rejects current-version saves with malformed phantom-spawn markers', () => {
        const state = currentVersionState();
        state.military.phantoms_spawned = ['valid', 42];

        expect(() => deserializeState(JSON.stringify(state))).toThrow(
            /Save schema validation failed after migration[\s\S]*v20[\s\S]*military\.phantoms_spawned/
        );
    });

    it('materializes v21 paramilitary decision history for v20 saves', () => {
        const state = currentVersionState();
        state.schema_version = 20;
        delete state.paramilitary_decision_history;

        const migrated = deserializeState(JSON.stringify(state));

        expect(migrated.schema_version).toBe(CURRENT_SCHEMA_VERSION);
        expect(migrated.paramilitary_decision_history).toEqual([]);
    });

    it('rejects current-version saves missing paramilitary decision history', () => {
        const state = currentVersionState();
        delete state.paramilitary_decision_history;

        expect(() => deserializeState(JSON.stringify(state))).toThrow(
            /Save schema validation failed after migration[\s\S]*v21[\s\S]*paramilitary_decision_history/
        );
    });

    it('rejects current-version saves with malformed paramilitary decision history', () => {
        const state = currentVersionState();
        state.paramilitary_decision_history = {};

        expect(() => deserializeState(JSON.stringify(state))).toThrow(
            /Save schema validation failed after migration[\s\S]*v21[\s\S]*paramilitary_decision_history/
        );
    });

    it('materializes v22 event overflow queue for v21 saves', () => {
        const state = currentVersionState();
        state.schema_version = 21;
        delete state.military.event_overflow_queue;

        const migrated = deserializeState(JSON.stringify(state));

        expect(migrated.schema_version).toBe(CURRENT_SCHEMA_VERSION);
        expect(migrated.military.event_overflow_queue).toEqual([]);
    });

    it('rejects current-version saves missing event overflow queue', () => {
        const state = currentVersionState();
        delete state.military.event_overflow_queue;

        expect(() => deserializeState(JSON.stringify(state))).toThrow(
            /Save schema validation failed after migration[\s\S]*v22[\s\S]*military\.event_overflow_queue/
        );
    });

    it('rejects current-version saves with malformed event overflow queue', () => {
        const state = currentVersionState();
        state.military.event_overflow_queue = ['valid_event', 42];

        expect(() => deserializeState(JSON.stringify(state))).toThrow(
            /Save schema validation failed after migration[\s\S]*v22[\s\S]*military\.event_overflow_queue/
        );
    });

    it('materializes v23 pending event notifications for v22 saves', () => {
        const state = currentVersionState();
        state.schema_version = 22;
        delete state.military.pending_event_notifications;

        const migrated = deserializeState(JSON.stringify(state));

        expect(migrated.schema_version).toBe(CURRENT_SCHEMA_VERSION);
        expect(migrated.military.pending_event_notifications).toEqual([]);
    });

    it('rejects current-version saves missing pending event notifications', () => {
        const state = currentVersionState();
        delete state.military.pending_event_notifications;

        expect(() => deserializeState(JSON.stringify(state))).toThrow(
            /Save schema validation failed after migration[\s\S]*v23[\s\S]*military\.pending_event_notifications/
        );
    });

    it('rejects current-version saves with malformed pending event notifications', () => {
        const state = currentVersionState();
        state.military.pending_event_notifications = {};

        expect(() => deserializeState(JSON.stringify(state))).toThrow(
            /Save schema validation failed after migration[\s\S]*v23[\s\S]*military\.pending_event_notifications/
        );
    });

    it('materializes v24 pending event decisions for v23 saves', () => {
        const state = currentVersionState();
        state.schema_version = 23;
        delete state.military.pending_event_decisions;

        const migrated = deserializeState(JSON.stringify(state));

        expect(migrated.schema_version).toBe(CURRENT_SCHEMA_VERSION);
        expect(migrated.military.pending_event_decisions).toEqual([]);
    });

    it('rejects current-version saves missing pending event decisions', () => {
        const state = currentVersionState();
        delete state.military.pending_event_decisions;

        expect(() => deserializeState(JSON.stringify(state))).toThrow(
            /Save schema validation failed after migration[\s\S]*v24[\s\S]*military\.pending_event_decisions/
        );
    });

    it('rejects current-version saves with malformed pending event decisions', () => {
        const state = currentVersionState();
        state.military.pending_event_decisions = {};

        expect(() => deserializeState(JSON.stringify(state))).toThrow(
            /Save schema validation failed after migration[\s\S]*v24[\s\S]*military\.pending_event_decisions/
        );
    });

    it('rejects current-version saves with malformed pending event decision response options', () => {
        const state = currentVersionState();
        state.military.pending_event_decisions = [{
            event_id: 'rbih_state_identity',
            event_title: 'What Is Bosnia?',
            turn_fired: 2,
            response_options: [42],
            faction: 'RBiH',
            requires_player_response: true,
        }];

        expect(() => deserializeState(JSON.stringify(state))).toThrow(
            /Save schema validation failed after migration[\s\S]*military\.pending_event_decisions\[0\]\.response_options\[0\] must be an object/
        );
    });

    it('rejects current-version saves with empty pending event decision response options', () => {
        const state = currentVersionState();
        state.military.pending_event_decisions = [{
            event_id: 'rbih_state_identity',
            event_title: 'What Is Bosnia?',
            turn_fired: 2,
            response_options: [],
            faction: 'RBiH',
            requires_player_response: true,
        }];

        expect(() => deserializeState(JSON.stringify(state))).toThrow(
            /Save schema validation failed after migration[\s\S]*military\.pending_event_decisions\[0\]\.response_options must not be empty/
        );
    });

    it('rejects current-version saves with duplicate pending event decision response ids', () => {
        const state = currentVersionState();
        state.military.pending_event_decisions = [{
            event_id: 'rbih_state_identity',
            event_title: 'What Is Bosnia?',
            turn_fired: 2,
            response_options: [
                { id: 'same', label: 'First' },
                { id: 'same', label: 'Second' },
            ],
            faction: 'RBiH',
            requires_player_response: true,
        }];

        expect(() => deserializeState(JSON.stringify(state))).toThrow(
            /Save schema validation failed after migration[\s\S]*military\.pending_event_decisions\[0\]\.response_options\[1\]\.id must be unique within response_options: same/
        );
    });

    it('rejects current-version saves with malformed pending event decision response effects', () => {
        const state = currentVersionState();
        state.military.pending_event_decisions = [{
            event_id: 'rbih_state_identity',
            event_title: 'What Is Bosnia?',
            turn_fired: 2,
            response_options: [{ id: 'civic', label: 'Civic multi-ethnic republic', effects: [42] }],
            faction: 'RBiH',
            requires_player_response: true,
        }];

        expect(() => deserializeState(JSON.stringify(state))).toThrow(
            /Save schema validation failed after migration[\s\S]*military\.pending_event_decisions\[0\]\.response_options\[0\]\.effects\[0\] must be an object with a non-empty kind/
        );
    });

    it('rejects current-version saves with pending event historical defaults missing from response options', () => {
        const state = currentVersionState();
        state.military.pending_event_decisions = [{
            event_id: 'rbih_state_identity',
            event_title: 'What Is Bosnia?',
            turn_fired: 2,
            response_options: [{ id: 'civic', label: 'Civic multi-ethnic republic' }],
            faction: 'RBiH',
            requires_player_response: true,
            historical_default_response_id: 'missing',
        }];

        expect(() => deserializeState(JSON.stringify(state))).toThrow(
            /Save schema validation failed after migration[\s\S]*military\.pending_event_decisions\[0\]\.historical_default_response_id must match a response option id/
        );
    });

    it('rejects current-version saves with pending event staff recommendations missing from response options', () => {
        const state = currentVersionState();
        state.military.pending_event_decisions = [{
            event_id: 'visit_to_front_rbih',
            event_title: 'Visit to the Front',
            turn_fired: 84,
            response_options: [{ id: 'stay_capital_rbih', label: 'Stay in Sarajevo' }],
            faction: 'RBiH',
            requires_player_response: true,
            staff_recommended_response_id: 'missing',
        }];

        expect(() => deserializeState(JSON.stringify(state))).toThrow(
            /Save schema validation failed after migration[\s\S]*military\.pending_event_decisions\[0\]\.staff_recommended_response_id must match a response option id/
        );
    });

    it('materializes v25 event modifiers for v24 saves', () => {
        const state = currentVersionState();
        state.schema_version = 24;
        delete state.military.event_aggression_modifiers;
        delete state.military.recruitment_modifiers;
        delete state.military.equipment_quality_modifiers;

        const migrated = deserializeState(JSON.stringify(state));

        expect(migrated.schema_version).toBe(CURRENT_SCHEMA_VERSION);
        expect(migrated.military.event_aggression_modifiers).toEqual([]);
        expect(migrated.military.recruitment_modifiers).toEqual([]);
        expect(migrated.military.equipment_quality_modifiers).toEqual([]);
    });

    it('rejects current-version saves missing event aggression modifiers', () => {
        const state = currentVersionState();
        delete state.military.event_aggression_modifiers;

        expect(() => deserializeState(JSON.stringify(state))).toThrow(
            /Save schema validation failed after migration[\s\S]*v25[\s\S]*military\.event_aggression_modifiers/
        );
    });

    it('rejects current-version saves missing recruitment modifiers', () => {
        const state = currentVersionState();
        delete state.military.recruitment_modifiers;

        expect(() => deserializeState(JSON.stringify(state))).toThrow(
            /Save schema validation failed after migration[\s\S]*v25[\s\S]*military\.recruitment_modifiers/
        );
    });

    it('rejects current-version saves missing equipment quality modifiers', () => {
        const state = currentVersionState();
        delete state.military.equipment_quality_modifiers;

        expect(() => deserializeState(JSON.stringify(state))).toThrow(
            /Save schema validation failed after migration[\s\S]*v25[\s\S]*military\.equipment_quality_modifiers/
        );
    });

    it('rejects current-version saves with malformed event modifiers', () => {
        const state = currentVersionState();
        state.military.event_aggression_modifiers = {};
        state.military.recruitment_modifiers = [{ faction: 'RBiH', pool_multiplier: 'bad', expires_turn: 1 }];
        state.military.equipment_quality_modifiers = [{ faction: 'JNA', multiplier: 1.1, expires_turn: -1 }];

        expect(() => deserializeState(JSON.stringify(state))).toThrow(
            /Save schema validation failed after migration[\s\S]*military\.event_aggression_modifiers[\s\S]*military\.recruitment_modifiers\[0\]\.pool_multiplier must be a finite number[\s\S]*military\.equipment_quality_modifiers\[0\]\.faction must be one of: RBiH, RS, HRHB[\s\S]*military\.equipment_quality_modifiers\[0\]\.expires_turn must be a non-negative integer/
        );
    });

    it('materializes v26 cost ledger annotations for v25 saves', () => {
        const state = currentVersionState();
        state.schema_version = 25;
        delete state.military.cost_ledger_annotations;

        const migrated = deserializeState(JSON.stringify(state));

        expect(migrated.schema_version).toBe(CURRENT_SCHEMA_VERSION);
        expect(migrated.military.cost_ledger_annotations).toEqual([]);
    });

    it('rejects current-version saves missing cost ledger annotations', () => {
        const state = currentVersionState();
        delete state.military.cost_ledger_annotations;

        expect(() => deserializeState(JSON.stringify(state))).toThrow(
            /Save schema validation failed after migration[\s\S]*v26[\s\S]*military\.cost_ledger_annotations/
        );
    });

    it('rejects current-version saves with malformed cost ledger annotations', () => {
        const state = currentVersionState();
        state.military.cost_ledger_annotations = [
            { event_id: '', tag: 7, text: 42, turn: -1, faction: 'JNA' },
            42,
        ];

        expect(() => deserializeState(JSON.stringify(state))).toThrow(
            /Save schema validation failed after migration[\s\S]*military\.cost_ledger_annotations\[0\]\.event_id must be a non-empty string[\s\S]*military\.cost_ledger_annotations\[0\]\.tag must be a non-empty string[\s\S]*military\.cost_ledger_annotations\[0\]\.turn must be a non-negative integer[\s\S]*military\.cost_ledger_annotations\[0\]\.text must be a string when present[\s\S]*military\.cost_ledger_annotations\[0\]\.faction must be one of: RBiH, RS, HRHB[\s\S]*military\.cost_ledger_annotations\[1\] must be an object/
        );
    });

    it('materializes v27 convoy decision queues for v26 saves', () => {
        const state = currentVersionState();
        state.schema_version = 26;
        delete (state.military as Record<string, any>).pending_convoy_decisions;
        delete (state.military as Record<string, any>).convoy_decision_history;

        const migrated = deserializeState(JSON.stringify(state));

        expect(migrated.schema_version).toBe(CURRENT_SCHEMA_VERSION);
        expect((migrated.military as Record<string, any>).pending_convoy_decisions).toEqual([]);
        expect((migrated.military as Record<string, any>).convoy_decision_history).toEqual([]);
    });

    it('rejects current-version saves missing convoy decision queues', () => {
        const missingPending = currentVersionState();
        delete (missingPending.military as Record<string, any>).pending_convoy_decisions;
        const missingHistory = currentVersionState();
        delete (missingHistory.military as Record<string, any>).convoy_decision_history;

        expect(() => deserializeState(JSON.stringify(missingPending))).toThrow(
            /Save schema validation failed after migration[\s\S]*v27[\s\S]*military\.pending_convoy_decisions/
        );
        expect(() => deserializeState(JSON.stringify(missingHistory))).toThrow(
            /Save schema validation failed after migration[\s\S]*v27[\s\S]*military\.convoy_decision_history/
        );
    });

    it('rejects current-version saves with malformed convoy decision queues', () => {
        const state = currentVersionState();
        (state.military as Record<string, any>).pending_convoy_decisions = [
            { id: '', target_enclave: 42, route_faction: 'JNA', supply_amount: -1, decision: 'approve' },
            42,
        ];
        (state.military as Record<string, any>).convoy_decision_history = [
            { id: '', turn: 1.5, target_enclave: '', route_faction: 'JNA', target_faction: 'UN', supply_amount: Number.POSITIVE_INFINITY, decision: 'approve', decided_by: 'staff' },
            42,
        ];

        expect(() => deserializeState(JSON.stringify(state))).toThrow(
            /Save schema validation failed after migration[\s\S]*military\.pending_convoy_decisions\[0\]\.id must be a non-empty string[\s\S]*military\.pending_convoy_decisions\[0\]\.route_faction must be one of: RBiH, RS, HRHB[\s\S]*military\.pending_convoy_decisions\[1\] must be an object[\s\S]*military\.convoy_decision_history\[0\]\.turn must be a non-negative integer[\s\S]*military\.convoy_decision_history\[0\]\.decided_by must be one of: player, bot[\s\S]*military\.convoy_decision_history\[1\] must be an object/
        );
    });

    it('materializes v28 reserve request queues for v27 saves', () => {
        const state = currentVersionState();
        state.schema_version = 27;
        delete state.military.pending_reserve_requests;
        delete state.military.reserve_request_history;

        const migrated = deserializeState(JSON.stringify(state));

        expect(migrated.schema_version).toBe(CURRENT_SCHEMA_VERSION);
        expect(migrated.military.pending_reserve_requests).toEqual([]);
        expect(migrated.military.reserve_request_history).toEqual([]);
    });

    it('preserves v27 reserve request queue order and contents', () => {
        const state = currentVersionState();
        state.schema_version = 27;
        state.military.pending_reserve_requests = [
            {
                request_id: 'reserve:req-b',
                corps_id: 'arbih_1st_corps',
                faction: 'RBiH',
                reason: 'offensive_support',
                priority: 80,
                raw_priority: 90,
                travel_hops: 2,
                turn_requested: 12,
                description: 'Support the active operation.',
                suggested_brigade_id: 'arbih_guards',
            },
            {
                request_id: 'reserve:req-a',
                corps_id: 'arbih_2nd_corps',
                faction: 'RBiH',
                reason: 'defensive_gap',
                priority: 60,
                raw_priority: 70,
                travel_hops: 1,
                turn_requested: 13,
                description: 'Reinforce a thin sector.',
                suggested_brigade_id: null,
            },
        ];
        state.military.reserve_request_history = [
            {
                request_id: 'reserve:hist-b',
                turn: 14,
                faction: 'RBiH',
                corps_id: 'arbih_1st_corps',
                brigade_id: 'arbih_guards',
                outcome: 'accepted',
                reason: 'Approved for immediate deployment.',
                decided_by: 'player',
                purpose: 'offensive',
                why_needed: 'Exploit the breach.',
                how_to_use: 'Commit as the main effort.',
            },
            {
                request_id: 'reserve:hist-a',
                turn: 15,
                faction: 'RS',
                corps_id: 'vrs_1st_krajina',
                brigade_id: null,
                outcome: 'declined',
                reason: 'No suitable brigade available.',
                decided_by: 'army_ai',
                purpose: 'defensive',
                why_needed: 'Hold a threatened sector.',
                how_to_use: 'Stiffen the line.',
            },
        ];

        const migrated = deserializeState(JSON.stringify(state));

        expect(migrated.schema_version).toBe(CURRENT_SCHEMA_VERSION);
        expect(migrated.military.pending_reserve_requests?.map((request) => request.request_id)).toEqual(['reserve:req-b', 'reserve:req-a']);
        expect(migrated.military.reserve_request_history?.map((record) => record.request_id)).toEqual(['reserve:hist-b', 'reserve:hist-a']);
    });

    it('rejects current-version saves missing reserve request queues', () => {
        const missingPending = currentVersionState();
        delete missingPending.military.pending_reserve_requests;
        const missingHistory = currentVersionState();
        delete missingHistory.military.reserve_request_history;

        expect(() => deserializeState(JSON.stringify(missingPending))).toThrow(
            /Save schema validation failed after migration[\s\S]*v28[\s\S]*military\.pending_reserve_requests/
        );
        expect(() => deserializeState(JSON.stringify(missingHistory))).toThrow(
            /Save schema validation failed after migration[\s\S]*v28[\s\S]*military\.reserve_request_history/
        );
    });

    it('rejects current-version saves with malformed reserve request queues', () => {
        const state = currentVersionState();
        state.military.pending_reserve_requests = [
            {
                request_id: '',
                corps_id: 42,
                faction: 'JNA',
                reason: 'panic',
                priority: Number.POSITIVE_INFINITY,
                raw_priority: '90',
                travel_hops: -1,
                turn_requested: 1.5,
                description: '',
                suggested_brigade_id: 42,
                purpose: 'urgent',
            },
            42,
        ];
        state.military.reserve_request_history = [
            {
                request_id: '',
                turn: -1,
                faction: 'JNA',
                corps_id: '',
                brigade_id: 42,
                outcome: 'approved',
                reason: '',
                decided_by: 'staff',
                purpose: 'urgent',
                why_needed: 42,
                how_to_use: '',
            },
            42,
        ];

        expect(() => deserializeState(JSON.stringify(state))).toThrow(
            /Save schema validation failed after migration[\s\S]*military\.pending_reserve_requests\[0\]\.corps_id must be a non-empty string[\s\S]*military\.pending_reserve_requests\[0\]\.faction must be one of: RBiH, RS, HRHB[\s\S]*military\.pending_reserve_requests\[0\]\.reason must be one of: offensive_support, defensive_gap, exploitation, enclave_relief[\s\S]*military\.pending_reserve_requests\[0\]\.priority must be a finite number[\s\S]*military\.pending_reserve_requests\[0\]\.travel_hops must be a non-negative integer[\s\S]*military\.pending_reserve_requests\[1\] must be an object[\s\S]*military\.reserve_request_history\[0\]\.turn must be a non-negative integer[\s\S]*military\.reserve_request_history\[0\]\.outcome must be one of: accepted, declined, terminated[\s\S]*military\.reserve_request_history\[0\]\.decided_by must be one of: army_ai, player[\s\S]*military\.reserve_request_history\[1\] must be an object/
        );
    });

    it('materializes v29 triggered-operation bookkeeping records for v28 saves', () => {
        const state = currentVersionState();
        state.schema_version = 28;
        delete state.military.triggered_operations_accepted;
        delete state.military.declined_operations;
        delete state.military.used_operation_names;

        const migrated = deserializeState(JSON.stringify(state));

        expect(migrated.schema_version).toBe(CURRENT_SCHEMA_VERSION);
        expect(migrated.military.triggered_operations_accepted).toEqual({});
        expect(migrated.military.declined_operations).toEqual({});
        expect(migrated.military.used_operation_names).toEqual({});
    });

    it('preserves v28 triggered-operation bookkeeping records', () => {
        const state = currentVersionState();
        state.schema_version = 28;
        state.military.triggered_operations_accepted = {
            'Operation B': 12,
            'Operation A': 9,
        };
        state.military.declined_operations = {
            'Operation D': { declined_turn: 13, decline_count: 2 },
            'Operation C': { declined_turn: 8, decline_count: 1 },
        };
        state.military.used_operation_names = {
            'Name B': 11,
            'Name A': 10,
        };

        const migrated = deserializeState(JSON.stringify(state));

        expect(migrated.schema_version).toBe(CURRENT_SCHEMA_VERSION);
        expect(Object.keys(migrated.military.triggered_operations_accepted ?? {})).toEqual(['Operation B', 'Operation A']);
        expect(migrated.military.triggered_operations_accepted).toEqual({
            'Operation B': 12,
            'Operation A': 9,
        });
        expect(Object.keys(migrated.military.declined_operations ?? {})).toEqual(['Operation D', 'Operation C']);
        expect(migrated.military.declined_operations).toEqual({
            'Operation D': { declined_turn: 13, decline_count: 2 },
            'Operation C': { declined_turn: 8, decline_count: 1 },
        });
        expect(Object.keys(migrated.military.used_operation_names ?? {})).toEqual(['Name B', 'Name A']);
        expect(migrated.military.used_operation_names).toEqual({
            'Name B': 11,
            'Name A': 10,
        });
    });

    it('rejects current-version saves missing triggered-operation bookkeeping records', () => {
        const missingAccepted = currentVersionState();
        delete missingAccepted.military.triggered_operations_accepted;
        const missingDeclined = currentVersionState();
        delete missingDeclined.military.declined_operations;
        const missingNames = currentVersionState();
        delete missingNames.military.used_operation_names;

        expect(() => deserializeState(JSON.stringify(missingAccepted))).toThrow(
            /Save schema validation failed after migration[\s\S]*v29[\s\S]*military\.triggered_operations_accepted/
        );
        expect(() => deserializeState(JSON.stringify(missingDeclined))).toThrow(
            /Save schema validation failed after migration[\s\S]*v29[\s\S]*military\.declined_operations/
        );
        expect(() => deserializeState(JSON.stringify(missingNames))).toThrow(
            /Save schema validation failed after migration[\s\S]*v29[\s\S]*military\.used_operation_names/
        );
    });

    it('rejects current-version saves with malformed triggered-operation bookkeeping records', () => {
        const state = currentVersionState();
        state.military.triggered_operations_accepted = {
            ok: 1,
            negative: -1,
            fractional: 1.5,
        };
        state.military.declined_operations = {
            ok: { declined_turn: 2, decline_count: 1 },
            negative: { declined_turn: -1, decline_count: 1 },
            missing: { declined_turn: 2 },
            non_object: 3,
        };
        state.military.used_operation_names = {
            ok: 3,
            bad: '3',
        };

        expect(() => deserializeState(JSON.stringify(state))).toThrow(
            /Save schema validation failed after migration[\s\S]*military\.triggered_operations_accepted\.fractional must be a non-negative integer[\s\S]*military\.triggered_operations_accepted\.negative must be a non-negative integer[\s\S]*military\.declined_operations\.negative\.declined_turn must be a non-negative integer[\s\S]*military\.declined_operations\.missing\.decline_count must be a non-negative integer[\s\S]*military\.declined_operations\.non_object must be an object[\s\S]*military\.used_operation_names\.bad must be a non-negative integer/
        );
    });

    it('materializes v30 officer decision queues for v29 saves', () => {
        const state = currentVersionState();
        state.schema_version = 29;
        delete state.military.pending_officer_events;
        delete state.military.officer_decision_history;

        const migrated = deserializeState(JSON.stringify(state));

        expect(migrated.schema_version).toBe(CURRENT_SCHEMA_VERSION);
        expect(migrated.military.pending_officer_events).toEqual([]);
        expect(migrated.military.officer_decision_history).toEqual([]);
    });

    it('rejects current-version saves missing officer decision queues', () => {
        const missingPending = currentVersionState();
        delete missingPending.military.pending_officer_events;
        const missingHistory = currentVersionState();
        delete missingHistory.military.officer_decision_history;

        expect(() => deserializeState(JSON.stringify(missingPending))).toThrow(
            /Save schema validation failed after migration[\s\S]*v30[\s\S]*military\.pending_officer_events/
        );
        expect(() => deserializeState(JSON.stringify(missingHistory))).toThrow(
            /Save schema validation failed after migration[\s\S]*v30[\s\S]*military\.officer_decision_history/
        );
    });

    it('rejects current-version saves with malformed pending officer events', () => {
        const state = currentVersionState();
        state.military.pending_officer_events = [
            {
                event_id: '',
                type: 'unknown_event',
                faction: 'JNA',
                turn: -1,
                officer_id: '',
                current_commander_id: '',
                corps_id: '',
                acknowledged: 'no',
                reason: 42,
                overridable: 'yes',
                override_action: 7,
                original_order: {
                    order_type: 'invalid_order',
                    corps_id: 42,
                    stance: 7,
                    objectives: ['ok', 7],
                    delay_turns: -1,
                },
                interpreted_order: 42,
            },
            42,
        ];

        expect(() => deserializeState(JSON.stringify(state))).toThrow(
            /Save schema validation failed after migration[\s\S]*military\.pending_officer_events\[0\]\.event_id must be a non-empty string[\s\S]*military\.pending_officer_events\[0\]\.type must be a known OfficerEventType[\s\S]*military\.pending_officer_events\[0\]\.faction must be one of: RBiH, RS, HRHB[\s\S]*military\.pending_officer_events\[0\]\.turn must be a non-negative integer[\s\S]*military\.pending_officer_events\[0\]\.officer_id must be a non-empty string[\s\S]*military\.pending_officer_events\[0\]\.acknowledged must be boolean[\s\S]*military\.pending_officer_events\[0\]\.current_commander_id must be a non-empty string when present[\s\S]*military\.pending_officer_events\[0\]\.corps_id must be a non-empty string when present[\s\S]*military\.pending_officer_events\[0\]\.reason must be a string when present[\s\S]*military\.pending_officer_events\[0\]\.overridable must be boolean when present[\s\S]*military\.pending_officer_events\[0\]\.override_action must be a string when present[\s\S]*military\.pending_officer_events\[0\]\.original_order\.order_type must be a valid order_type[\s\S]*military\.pending_officer_events\[0\]\.original_order\.corps_id must be a string[\s\S]*military\.pending_officer_events\[0\]\.original_order\.stance must be a string when present[\s\S]*military\.pending_officer_events\[0\]\.original_order\.objectives must be a string array when present[\s\S]*military\.pending_officer_events\[0\]\.original_order\.delay_turns must be a non-negative integer when present[\s\S]*military\.pending_officer_events\[0\]\.interpreted_order must be an object[\s\S]*military\.pending_officer_events\[1\] must be an object/
        );
    });

    it('rejects current-version saves with malformed officer decision history', () => {
        const state = currentVersionState();
        state.military.officer_decision_history = [
            {
                id: '',
                turn: -1,
                faction: 'JNA',
                event_id: '',
                event_type: '',
                officer_id: '',
                decision: 'ignored',
                current_commander_id: '',
                corps_id: '',
                new_officer_id: '',
                outgoing_officer_id: '',
            },
            42,
        ];

        expect(() => deserializeState(JSON.stringify(state))).toThrow(
            /Save schema validation failed after migration[\s\S]*military\.officer_decision_history\[0\]\.id must be a non-empty string[\s\S]*military\.officer_decision_history\[0\]\.event_id must be a non-empty string[\s\S]*military\.officer_decision_history\[0\]\.event_type must be a non-empty string[\s\S]*military\.officer_decision_history\[0\]\.officer_id must be a non-empty string[\s\S]*military\.officer_decision_history\[0\]\.turn must be a non-negative integer[\s\S]*military\.officer_decision_history\[0\]\.faction must be one of: RBiH, RS, HRHB[\s\S]*military\.officer_decision_history\[0\]\.decision must be one of: acknowledged, override_confirmed, replacement_accepted[\s\S]*military\.officer_decision_history\[0\]\.current_commander_id must be a non-empty string when present[\s\S]*military\.officer_decision_history\[0\]\.corps_id must be a non-empty string when present[\s\S]*military\.officer_decision_history\[0\]\.new_officer_id must be a non-empty string when present[\s\S]*military\.officer_decision_history\[0\]\.outgoing_officer_id must be a non-empty string when present[\s\S]*military\.officer_decision_history\[1\] must be an object/
        );
    });

    it('materializes v31 consequence runtime effect queues for v30 saves', () => {
        const state = currentVersionState();
        state.schema_version = 30;
        delete state.military.cascade_penalties;
        delete state.military.offensive_ops_suppressions;
        delete state.military.alliance_locks;
        delete state.military.bot_priority_shifts;

        const migrated = deserializeState(JSON.stringify(state));

        expect(migrated.schema_version).toBe(CURRENT_SCHEMA_VERSION);
        expect(migrated.military.cascade_penalties).toEqual([]);
        expect(migrated.military.offensive_ops_suppressions).toEqual([]);
        expect(migrated.military.alliance_locks).toEqual([]);
        expect(migrated.military.bot_priority_shifts).toEqual([]);
    });

    it('preserves v30 consequence runtime effect queue order and contents', () => {
        const state = currentVersionState();
        state.schema_version = 30;
        state.military.cascade_penalties = [
            { osid: 'op:banja_luka:west', multiplier: 0.85, expires_turn: 178 },
            { osid: 'op:kljuc:center', multiplier: 0.9, expires_turn: 179 },
        ];
        state.military.offensive_ops_suppressions = [
            { faction: 'RS', expires_turn: 180, reason: 'holbrooke_halt' },
            { faction: 'RBiH', expires_turn: 181 },
        ];
        state.military.alliance_locks = [
            { mode: 'floor', value: 0.8, expires_turn: 120 },
            { mode: 'ceiling', value: 0.55, expires_turn: 90 },
        ];
        state.military.bot_priority_shifts = [
            { faction: 'RBiH', add_objectives: ['obj_b', 'obj_a'], expires_turn: 170 },
            { faction: 'HRHB', remove_objectives: ['obj_c'], expires_turn: 171 },
        ];

        const migrated = deserializeState(JSON.stringify(state));

        expect(migrated.schema_version).toBe(CURRENT_SCHEMA_VERSION);
        expect(migrated.military.cascade_penalties?.map((entry) => entry.osid)).toEqual(['op:banja_luka:west', 'op:kljuc:center']);
        expect(migrated.military.offensive_ops_suppressions?.map((entry) => entry.faction)).toEqual(['RS', 'RBiH']);
        expect(migrated.military.alliance_locks?.map((entry) => entry.mode)).toEqual(['floor', 'ceiling']);
        expect(migrated.military.bot_priority_shifts?.map((entry) => entry.faction)).toEqual(['RBiH', 'HRHB']);
        expect(migrated.military.bot_priority_shifts?.[0].add_objectives).toEqual(['obj_b', 'obj_a']);
    });

    it('rejects current-version saves missing consequence runtime effect queues', () => {
        const missingCascade = currentVersionState();
        delete missingCascade.military.cascade_penalties;
        const missingSuppressions = currentVersionState();
        delete missingSuppressions.military.offensive_ops_suppressions;
        const missingLocks = currentVersionState();
        delete missingLocks.military.alliance_locks;
        const missingShifts = currentVersionState();
        delete missingShifts.military.bot_priority_shifts;

        expect(() => deserializeState(JSON.stringify(missingCascade))).toThrow(
            /Save schema validation failed after migration[\s\S]*v31[\s\S]*military\.cascade_penalties/
        );
        expect(() => deserializeState(JSON.stringify(missingSuppressions))).toThrow(
            /Save schema validation failed after migration[\s\S]*v31[\s\S]*military\.offensive_ops_suppressions/
        );
        expect(() => deserializeState(JSON.stringify(missingLocks))).toThrow(
            /Save schema validation failed after migration[\s\S]*v31[\s\S]*military\.alliance_locks/
        );
        expect(() => deserializeState(JSON.stringify(missingShifts))).toThrow(
            /Save schema validation failed after migration[\s\S]*v31[\s\S]*military\.bot_priority_shifts/
        );
    });

    it('rejects current-version saves with malformed consequence runtime effect queues', () => {
        const state = currentVersionState();
        state.military.cascade_penalties = [
            { osid: '', multiplier: Number.POSITIVE_INFINITY, expires_turn: -1 },
            42,
        ];
        state.military.offensive_ops_suppressions = [
            { faction: 'JNA', expires_turn: 1.5, reason: 7 },
            42,
        ];
        state.military.alliance_locks = [
            { mode: 'middle', value: Number.NaN, expires_turn: -1 },
            42,
        ];
        state.military.bot_priority_shifts = [
            { faction: 'UN', add_objectives: ['ok', 7], remove_objectives: 'bad', expires_turn: -1 },
            42,
        ];

        expect(() => deserializeState(JSON.stringify(state))).toThrow(
            /Save schema validation failed after migration[\s\S]*military\.cascade_penalties\[0\]\.osid must be a non-empty string[\s\S]*military\.cascade_penalties\[0\]\.multiplier must be a finite number[\s\S]*military\.cascade_penalties\[0\]\.expires_turn must be a non-negative integer[\s\S]*military\.cascade_penalties\[1\] must be an object[\s\S]*military\.offensive_ops_suppressions\[0\]\.faction must be one of: RBiH, RS, HRHB[\s\S]*military\.offensive_ops_suppressions\[0\]\.expires_turn must be a non-negative integer[\s\S]*military\.offensive_ops_suppressions\[0\]\.reason must be a string when present[\s\S]*military\.offensive_ops_suppressions\[1\] must be an object[\s\S]*military\.alliance_locks\[0\]\.mode must be one of: floor, ceiling[\s\S]*military\.alliance_locks\[0\]\.value must be a finite number[\s\S]*military\.alliance_locks\[0\]\.expires_turn must be a non-negative integer[\s\S]*military\.alliance_locks\[1\] must be an object[\s\S]*military\.bot_priority_shifts\[0\]\.faction must be one of: RBiH, RS, HRHB[\s\S]*military\.bot_priority_shifts\[0\]\.add_objectives must be a string array when present[\s\S]*military\.bot_priority_shifts\[0\]\.remove_objectives must be a string array when present[\s\S]*military\.bot_priority_shifts\[0\]\.expires_turn must be a non-negative integer[\s\S]*military\.bot_priority_shifts\[1\] must be an object/
        );
    });

    it('accepts current-version saves with absent event constraints', () => {
        const state = currentVersionState();
        delete state.military.event_constraints;

        const migrated = deserializeState(JSON.stringify(state));

        expect(migrated.schema_version).toBe(CURRENT_SCHEMA_VERSION);
        expect(migrated.military.event_constraints).toBeUndefined();
    });

    it('accepts current-version saves with well-formed event constraints', () => {
        const state = currentVersionState();
        state.military.event_constraints = {
            operation_blocks: [
                { faction: 'RS', expires_turn: 20, reason: 'ceasefire' },
            ],
            doctrine_overrides: [
                { faction: 'RBiH', forced_stance: 'defensive', expires_turn: 21, reason: 'UN pressure' },
                { faction: 'RS', forced_stance: 'reorganize', expires_turn: 24, reason: 'rebuild' },
            ],
            scope_restrictions: [
                {
                    faction: 'HRHB',
                    allowed_municipalities: ['Mostar'],
                    blocked_municipalities: ['Bugojno'],
                    expires_turn: 22,
                    reason: 'corridor limit',
                },
                {
                    faction: 'RS',
                    blocked_municipalities: ['Sarajevo'],
                    reason: 'open-ended restriction',
                },
            ],
        };

        const migrated = deserializeState(JSON.stringify(state));

        expect(migrated.schema_version).toBe(CURRENT_SCHEMA_VERSION);
        expect(migrated.military.event_constraints?.operation_blocks?.[0].reason).toBe('ceasefire');
        expect(migrated.military.event_constraints?.scope_restrictions?.[1].expires_turn).toBeUndefined();
    });

    it('rejects current-version saves with malformed event constraints', () => {
        const state = currentVersionState();
        state.military.event_constraints = {
            operation_blocks: [
                { faction: 'JNA', expires_turn: -1, reason: 7 },
                42,
            ],
            doctrine_overrides: [
                { faction: 'RS', forced_stance: '', expires_turn: 1.5, reason: '' },
                42,
            ],
            scope_restrictions: [
                {
                    faction: 'UN',
                    allowed_municipalities: ['ok', 7],
                    blocked_municipalities: 'bad',
                    expires_turn: -1,
                    reason: 42,
                },
                42,
            ],
        };

        expect(() => deserializeState(JSON.stringify(state))).toThrow(
            /Save schema validation failed after migration[\s\S]*military\.event_constraints\.operation_blocks\[0\]\.faction must be one of: RBiH, RS, HRHB[\s\S]*military\.event_constraints\.operation_blocks\[0\]\.expires_turn must be a non-negative integer[\s\S]*military\.event_constraints\.operation_blocks\[0\]\.reason must be a non-empty string[\s\S]*military\.event_constraints\.operation_blocks\[1\] must be an object[\s\S]*military\.event_constraints\.doctrine_overrides\[0\]\.expires_turn must be a non-negative integer[\s\S]*military\.event_constraints\.doctrine_overrides\[0\]\.reason must be a non-empty string[\s\S]*military\.event_constraints\.doctrine_overrides\[0\]\.forced_stance must be one of: defensive, balanced, offensive, reorganize[\s\S]*military\.event_constraints\.doctrine_overrides\[1\] must be an object[\s\S]*military\.event_constraints\.scope_restrictions\[0\]\.faction must be one of: RBiH, RS, HRHB[\s\S]*military\.event_constraints\.scope_restrictions\[0\]\.allowed_municipalities must be a string array when present[\s\S]*military\.event_constraints\.scope_restrictions\[0\]\.blocked_municipalities must be a string array when present[\s\S]*military\.event_constraints\.scope_restrictions\[0\]\.expires_turn must be a non-negative integer when present[\s\S]*military\.event_constraints\.scope_restrictions\[0\]\.reason must be a non-empty string[\s\S]*military\.event_constraints\.scope_restrictions\[1\] must be an object/
        );
    });

    it('rejects current-version saves with unknown doctrine override stances', () => {
        const state = currentVersionState();
        state.military.event_constraints = {
            doctrine_overrides: [
                { faction: 'RS', forced_stance: 'general_offensive', expires_turn: 10, reason: 'bad stance family' },
                { faction: 'HRHB', forced_stance: 'hold', expires_turn: 12, reason: 'unknown stance' },
            ],
        };

        expect(() => deserializeState(JSON.stringify(state))).toThrow(
            /Save schema validation failed after migration[\s\S]*military\.event_constraints\.doctrine_overrides\[0\]\.forced_stance must be one of: defensive, balanced, offensive, reorganize[\s\S]*military\.event_constraints\.doctrine_overrides\[1\]\.forced_stance must be one of: defensive, balanced, offensive, reorganize/
        );
    });

    it('rejects current-version saves with non-object or non-array event constraints members', () => {
        const nonObject = currentVersionState();
        nonObject.military.event_constraints = [];
        const nonArrayMember = currentVersionState();
        nonArrayMember.military.event_constraints = {
            operation_blocks: {},
            doctrine_overrides: {},
            scope_restrictions: {},
        };

        expect(() => deserializeState(JSON.stringify(nonObject))).toThrow(
            /Save schema validation failed after migration[\s\S]*military\.event_constraints must be an object when present/
        );
        expect(() => deserializeState(JSON.stringify(nonArrayMember))).toThrow(
            /Save schema validation failed after migration[\s\S]*military\.event_constraints\.operation_blocks must be an array when present[\s\S]*military\.event_constraints\.doctrine_overrides must be an array when present[\s\S]*military\.event_constraints\.scope_restrictions must be an array when present/
        );
    });

    it('rejects current-version saves with RBiH patron defiance supply cuts', () => {
        const state = currentVersionState();
        state.military.patron_defiance_supply_cuts = [
            { faction: 'RBiH', turn: 30, cut_fraction: 0.2, support_after: 0.6 },
        ];

        expect(() => deserializeState(JSON.stringify(state))).toThrow(
            /Save schema validation failed after migration[\s\S]*military\.patron_defiance_supply_cuts\[0\]\.faction must be RS or HRHB/
        );
    });

    it('accepts current-version saves with absent patron defiance supply cuts', () => {
        const state = currentVersionState();
        delete state.military.patron_defiance_supply_cuts;

        const migrated = deserializeState(JSON.stringify(state));

        expect(migrated.schema_version).toBe(CURRENT_SCHEMA_VERSION);
        expect(migrated.military.patron_defiance_supply_cuts).toBeUndefined();
    });

    it('accepts current-version saves with well-formed patron defiance supply cuts', () => {
        const state = currentVersionState();
        state.military.patron_defiance_supply_cuts = [
            { faction: 'RS', turn: 30, cut_fraction: 0.2, support_after: 0.6 },
            { faction: 'HRHB', turn: 44, cut_fraction: 1, support_after: 0 },
        ];

        const migrated = deserializeState(JSON.stringify(state));

        expect(migrated.schema_version).toBe(CURRENT_SCHEMA_VERSION);
        expect(migrated.military.patron_defiance_supply_cuts?.map((cut: any) => cut.faction)).toEqual(['RS', 'HRHB']);
    });

    it('rejects current-version saves with malformed patron defiance supply cuts', () => {
        const state = currentVersionState();
        state.military.patron_defiance_supply_cuts = [
            { faction: 'JNA', turn: -1, cut_fraction: 0, support_after: 1.5 },
            { faction: 'RS', turn: 1.5, cut_fraction: Number.POSITIVE_INFINITY, support_after: Number.NaN },
            42,
        ];

        expect(() => deserializeState(JSON.stringify(state))).toThrow(
            /Save schema validation failed after migration[\s\S]*military\.patron_defiance_supply_cuts\[0\]\.faction must be RS or HRHB[\s\S]*military\.patron_defiance_supply_cuts\[0\]\.turn must be a non-negative integer[\s\S]*military\.patron_defiance_supply_cuts\[0\]\.cut_fraction must be > 0 and <= 1[\s\S]*military\.patron_defiance_supply_cuts\[0\]\.support_after must be a finite number in \[0,1\][\s\S]*military\.patron_defiance_supply_cuts\[1\]\.turn must be a non-negative integer[\s\S]*military\.patron_defiance_supply_cuts\[1\]\.cut_fraction must be > 0 and <= 1[\s\S]*military\.patron_defiance_supply_cuts\[1\]\.support_after must be a finite number in \[0,1\][\s\S]*military\.patron_defiance_supply_cuts\[2\] must be an object/
        );
    });

    it('rejects current-version saves with non-array patron defiance supply cuts', () => {
        const state = currentVersionState();
        state.military.patron_defiance_supply_cuts = {};

        expect(() => deserializeState(JSON.stringify(state))).toThrow(
            /Save schema validation failed after migration[\s\S]*military\.patron_defiance_supply_cuts must be an array when present/
        );
    });

    it('accepts current-version saves with absent or well-formed airdrop allocations', () => {
        const absent = currentVersionState();
        delete (absent.military as Record<string, any>).airdrop_allocation;
        const withAllocation = currentVersionState();
        (withAllocation.military as Record<string, any>).airdrop_allocation = {
            gorazde: 0.75,
            srebrenica: 0.25,
        };

        const migratedAbsent = deserializeState(JSON.stringify(absent));
        const migratedWithAllocation = deserializeState(JSON.stringify(withAllocation));

        expect((migratedAbsent.military as Record<string, any>).airdrop_allocation).toBeUndefined();
        expect((migratedWithAllocation.military as Record<string, any>).airdrop_allocation).toEqual({
            gorazde: 0.75,
            srebrenica: 0.25,
        });
    });

    it('rejects current-version saves with malformed airdrop allocations', () => {
        const state = currentVersionState();
        (state.military as Record<string, any>).airdrop_allocation = {
            ok: 0,
            negative: -1,
            infinite: Number.POSITIVE_INFINITY,
            text: '1',
        };

        expect(() => deserializeState(JSON.stringify(state))).toThrow(
            /Save schema validation failed after migration[\s\S]*military\.airdrop_allocation\.negative must be a finite non-negative number[\s\S]*military\.airdrop_allocation\.infinite must be a finite non-negative number[\s\S]*military\.airdrop_allocation\.text must be a finite non-negative number/
        );
    });

    it('rejects current-version saves with non-record airdrop allocations', () => {
        const state = currentVersionState();
        (state.military as Record<string, any>).airdrop_allocation = [];

        expect(() => deserializeState(JSON.stringify(state))).toThrow(
            /Save schema validation failed after migration[\s\S]*military\.airdrop_allocation must be an object when present/
        );
    });

    it('accepts current-version saves with absent or well-formed smuggling allocations', () => {
        const absent = currentVersionState();
        delete (absent.military as Record<string, any>).smuggling_allocation;
        const withAllocation = currentVersionState();
        (withAllocation.military as Record<string, any>).smuggling_allocation = {
            gorazde: { type: 'ammo', amount: 0.4 },
            sarajevo: { type: 'food', amount: 0 },
        };

        const migratedAbsent = deserializeState(JSON.stringify(absent));
        const migratedWithAllocation = deserializeState(JSON.stringify(withAllocation));

        expect((migratedAbsent.military as Record<string, any>).smuggling_allocation).toBeUndefined();
        expect((migratedWithAllocation.military as Record<string, any>).smuggling_allocation).toEqual({
            gorazde: { type: 'ammo', amount: 0.4 },
            sarajevo: { type: 'food', amount: 0 },
        });
    });

    it('rejects current-version saves with malformed smuggling allocation entries', () => {
        const state = currentVersionState();
        (state.military as Record<string, any>).smuggling_allocation = {
            ok: { type: 'food', amount: 0 },
            badType: { type: 'medicine', amount: 1 },
            negative: { type: 'ammo', amount: -1 },
            infinite: { type: 'food', amount: Number.POSITIVE_INFINITY },
            textAmount: { type: 'ammo', amount: '1' },
            missingAmount: { type: 'ammo' },
            nonRecord: 1,
        } as any;

        expect(() => deserializeState(JSON.stringify(state))).toThrow(
            /Save schema validation failed after migration[\s\S]*military\.smuggling_allocation\.badType\.type must be ammo or food[\s\S]*military\.smuggling_allocation\.negative\.amount must be a finite non-negative number[\s\S]*military\.smuggling_allocation\.infinite\.amount must be a finite non-negative number[\s\S]*military\.smuggling_allocation\.textAmount\.amount must be a finite non-negative number[\s\S]*military\.smuggling_allocation\.missingAmount\.amount must be a finite non-negative number[\s\S]*military\.smuggling_allocation\.nonRecord must be an object/
        );
    });

    it('rejects current-version saves with non-record smuggling allocations', () => {
        const state = currentVersionState();
        (state.military as Record<string, any>).smuggling_allocation = [] as any;

        expect(() => deserializeState(JSON.stringify(state))).toThrow(
            /Save schema validation failed after migration[\s\S]*military\.smuggling_allocation must be an object when present/
        );
    });

    it('accepts current-version saves with absent or well-formed army stance records', () => {
        const absent = currentVersionState();
        delete absent.military.army_stance;
        const withStances = currentVersionState();
        withStances.military.army_stance = {
            RBiH: 'general_defensive',
            RS: 'general_offensive',
            HRHB: 'total_mobilization',
        };

        const migratedAbsent = deserializeState(JSON.stringify(absent));
        const migratedWithStances = deserializeState(JSON.stringify(withStances));

        expect(migratedAbsent.military.army_stance).toBeUndefined();
        expect(migratedWithStances.military.army_stance).toEqual({
            RBiH: 'general_defensive',
            RS: 'general_offensive',
            HRHB: 'total_mobilization',
        });
    });

    // F7b retirement (2026-11-16): Army HQ plans no longer write doctrine_override.army_stance or
    // aggression_modifier. A save made before still carries them and must keep loading, fields intact.
    // N6 (2026-11-16): commander intel pictures now also carry concentration_detected_by_stable_key.
    // A save made before has a picture without it; it must load, and its concentrations then go
    // through the positional fallback (see tests/commander_concentration_zones_stable_key.test.ts).
    it('loads a save whose commander intel picture predates the stable concentration map', () => {
        const state = currentVersionState();
        const legacyPicture = {
            zone_confidence: { 'zone:arbih_4th_corps:op:konjic:bijela_2': 0.4 },
            offensive_signs: { 'sector:arbih_4th_corps:3': 1 },
            concentration_detected: { 'sector:arbih_4th_corps:3': true },
            last_updated_turn: 76,
        };
        (state.military as Record<string, unknown>).corps_command = {
            ...(state.military.corps_command ?? {}),
            arbih_4th_corps: {
                ...((state.military.corps_command ?? {}).arbih_4th_corps ?? {}),
                commander_state: { intel_picture: legacyPicture },
            },
        };

        const loaded = deserializeState(JSON.stringify(state));
        const picture = (loaded.military.corps_command as Record<string, { commander_state?: { intel_picture?: Record<string, unknown> } }>)
            .arbih_4th_corps?.commander_state?.intel_picture;
        expect(picture?.concentration_detected).toEqual({ 'sector:arbih_4th_corps:3': true });
        expect(picture).not.toHaveProperty('concentration_detected_by_stable_key');
    });

    it('loads a save whose campaign plan still carries the retired doctrine fields', () => {
        const state = currentVersionState();
        (state.military as unknown as Record<string, unknown>).campaign_plans = {
            RS: {
                issued_turn: 8,
                valid_until_turn: 18,
                emergency: false,
                trigger_reason: 'regular_cadence',
                front_priorities: [{ corps_id: 'vrs_1st_krajina', role: 'primary', suggested_stance: 'offensive' }],
                doctrine_override: {
                    army_stance: 'balanced',
                    aggression_modifier: -0.05,
                    corps_stance_ceilings: { vrs_1st_krajina: 'balanced' },
                },
                synchronized_operations: [],
                force_transfers: [],
                excluded_corps: [],
            },
        };

        const loaded = deserializeState(JSON.stringify(state));
        const doctrine = (loaded.military.campaign_plans?.RS?.doctrine_override ?? {}) as Record<string, unknown>;
        expect(doctrine.corps_stance_ceilings).toEqual({ vrs_1st_krajina: 'balanced' });
        expect(doctrine.army_stance).toBe('balanced');
    });

    it('rejects current-version saves with malformed army stance records', () => {
        const state = currentVersionState();
        state.military.army_stance = {
            RBiH: 'advance',
            RS: 1,
            HRHB: 'balanced',
            unknown: 'balanced',
        } as any;

        expect(() => deserializeState(JSON.stringify(state))).toThrow(
            /Save schema validation failed after migration[\s\S]*military\.army_stance\.RBiH must be a valid army stance[\s\S]*military\.army_stance\.RS must be a valid army stance[\s\S]*military\.army_stance\.unknown must use a canonical faction id key/
        );
    });

    it('rejects current-version saves with non-record army stance payloads', () => {
        const state = currentVersionState();
        state.military.army_stance = [] as any;

        expect(() => deserializeState(JSON.stringify(state))).toThrow(
            /Save schema validation failed after migration[\s\S]*military\.army_stance must be an object when present/
        );
    });

    it('accepts current-version saves with absent or well-formed sector stance orders', () => {
        const absent = currentVersionState();
        delete absent.military.sector_stance_orders;
        const withOrders = currentVersionState();
        withOrders.military.sector_stance_orders = [
            { sector_id: 'sector:rbih_defense:0', stance: 'fortify' },
            { sector_id: 'sector:rs_main:2', stance: 'active_defense' },
        ];

        const migratedAbsent = deserializeState(JSON.stringify(absent));
        const migratedWithOrders = deserializeState(JSON.stringify(withOrders));

        expect(migratedAbsent.military.sector_stance_orders).toBeUndefined();
        expect(migratedWithOrders.military.sector_stance_orders).toEqual([
            { sector_id: 'sector:rbih_defense:0', stance: 'fortify' },
            { sector_id: 'sector:rs_main:2', stance: 'active_defense' },
        ]);
    });

    it('rejects current-version saves with malformed sector stance orders', () => {
        const state = currentVersionState();
        state.military.sector_stance_orders = [
            { sector_id: '', stance: 'fortify' },
            { sector_id: 'sector:rs_main:2', stance: 'advance' },
            42,
        ] as any;

        expect(() => deserializeState(JSON.stringify(state))).toThrow(
            /Save schema validation failed after migration[\s\S]*military\.sector_stance_orders\[0\]\.sector_id must be a non-empty string[\s\S]*military\.sector_stance_orders\[1\]\.stance must be a valid sector stance[\s\S]*military\.sector_stance_orders\[2\] must be an object/
        );
    });

    it('rejects current-version saves with non-array sector stance orders', () => {
        const state = currentVersionState();
        state.military.sector_stance_orders = {} as any;

        expect(() => deserializeState(JSON.stringify(state))).toThrow(
            /Save schema validation failed after migration[\s\S]*military\.sector_stance_orders must be an array when present/
        );
    });

    it('accepts current-version saves with absent or well-formed municipality support orders', () => {
        const absent = currentVersionState();
        delete absent.military.municipality_support_orders;
        const withOrders = currentVersionState();
        withOrders.military.municipality_support_orders = {
            RBiH: {
                faction: 'RBiH',
                mun_id: 'MUN_SARAJEVO',
                type: 'weapons_shipment',
                staged_turn: 12,
            },
            RS: {
                faction: 'RS',
                mun_id: 'MUN_BANJA_LUKA',
                type: 'staff_priority',
                staged_turn: 12,
            },
        };

        const migratedAbsent = deserializeState(JSON.stringify(absent));
        const migratedWithOrders = deserializeState(JSON.stringify(withOrders));

        expect(migratedAbsent.military.municipality_support_orders).toBeUndefined();
        expect(migratedWithOrders.military.municipality_support_orders).toEqual({
            RBiH: {
                faction: 'RBiH',
                mun_id: 'MUN_SARAJEVO',
                type: 'weapons_shipment',
                staged_turn: 12,
            },
            RS: {
                faction: 'RS',
                mun_id: 'MUN_BANJA_LUKA',
                type: 'staff_priority',
                staged_turn: 12,
            },
        });
    });

    it('rejects current-version saves with malformed municipality support orders', () => {
        const state = currentVersionState();
        state.military.municipality_support_orders = {
            RBiH: {
                faction: 'RS',
                mun_id: '',
                type: 'staff_priority',
                staged_turn: 0.5,
            },
            HRHB: 42,
            unknown: {
                faction: 'unknown',
                mun_id: 'MUN_X',
                type: 'airlift',
                staged_turn: -1,
            },
        } as any;

        expect(() => deserializeState(JSON.stringify(state))).toThrow(
            /Save schema validation failed after migration[\s\S]*military\.municipality_support_orders\.RBiH\.faction must match its faction key[\s\S]*military\.municipality_support_orders\.RBiH\.mun_id must be a non-empty string[\s\S]*military\.municipality_support_orders\.RBiH\.type must match its faction support type[\s\S]*military\.municipality_support_orders\.RBiH\.staged_turn must be a non-negative integer[\s\S]*military\.municipality_support_orders\.HRHB must be an object[\s\S]*military\.municipality_support_orders\.unknown must use a canonical faction id key[\s\S]*military\.municipality_support_orders\.unknown\.type must be a valid municipality support type[\s\S]*military\.municipality_support_orders\.unknown\.staged_turn must be a non-negative integer/
        );
    });

    it('rejects current-version saves with non-record municipality support payloads', () => {
        const state = currentVersionState();
        state.military.municipality_support_orders = [] as any;

        expect(() => deserializeState(JSON.stringify(state))).toThrow(
            /Save schema validation failed after migration[\s\S]*military\.municipality_support_orders must be an object when present/
        );
    });

    it('accepts current-version saves with absent or well-formed Army HQ overrides', () => {
        const absent = currentVersionState();
        delete absent.military.army_hq_overrides;
        const withOverrides = currentVersionState();
        withOverrides.military.army_hq_overrides = [
            {
                corps_id: 'rs_1st_krajina',
                operation_name: 'HQ: Corridor',
                min_brigades: 3,
                target_osids: ['op:brcko:brcko_1'],
                reason: 'Army HQ directive: Corridor',
                issued_turn: 12,
                type: 'offensive',
                max_brigades: 5,
            },
            {
                corps_id: 'arbih_1st_corps',
                operation_name: 'Probe: Sarajevo approaches',
                min_brigades: 1,
                target_osids: [],
                reason: 'Intel probe',
                issued_turn: 12,
                type: 'probe',
            },
        ];

        const migratedAbsent = deserializeState(JSON.stringify(absent));
        const migratedWithOverrides = deserializeState(JSON.stringify(withOverrides));

        expect(migratedAbsent.military.army_hq_overrides).toBeUndefined();
        expect(migratedWithOverrides.military.army_hq_overrides).toEqual(withOverrides.military.army_hq_overrides);
    });

    it('rejects current-version saves with malformed Army HQ overrides', () => {
        const state = currentVersionState();
        state.military.army_hq_overrides = [
            {
                corps_id: '',
                operation_name: 42,
                min_brigades: 0,
                target_osids: ['op:brcko:brcko_1', 42],
                reason: '',
                issued_turn: -1,
                type: 'assault',
                max_brigades: 0,
            },
            42,
        ] as any;

        expect(() => deserializeState(JSON.stringify(state))).toThrow(
            /Save schema validation failed after migration[\s\S]*military\.army_hq_overrides\[0\]\.corps_id must be a non-empty string[\s\S]*military\.army_hq_overrides\[0\]\.operation_name must be a non-empty string[\s\S]*military\.army_hq_overrides\[0\]\.min_brigades must be a positive integer[\s\S]*military\.army_hq_overrides\[0\]\.target_osids must be a string array[\s\S]*military\.army_hq_overrides\[0\]\.reason must be a non-empty string[\s\S]*military\.army_hq_overrides\[0\]\.issued_turn must be a non-negative integer[\s\S]*military\.army_hq_overrides\[0\]\.type must be offensive, probe, or feint[\s\S]*military\.army_hq_overrides\[0\]\.max_brigades must be a positive integer when present[\s\S]*military\.army_hq_overrides\[1\] must be an object/
        );
    });

    it('rejects current-version saves with non-array Army HQ overrides', () => {
        const state = currentVersionState();
        state.military.army_hq_overrides = {} as any;

        expect(() => deserializeState(JSON.stringify(state))).toThrow(
            /Save schema validation failed after migration[\s\S]*military\.army_hq_overrides must be an array when present/
        );
    });

    it('accepts current-version saves with absent or well-formed formation spawn directives', () => {
        const absent = currentVersionState();
        delete absent.military.formation_spawn_directive;
        const empty = currentVersionState();
        empty.military.formation_spawn_directive = {};
        const brigadeOnly = currentVersionState();
        brigadeOnly.military.formation_spawn_directive = { kind: 'brigade' };
        const activeBoth = currentVersionState();
        activeBoth.military.formation_spawn_directive = {
            kind: 'both',
            turn: 10,
            allow_displaced_origin: true,
        };

        expect(deserializeState(JSON.stringify(absent)).military.formation_spawn_directive).toBeUndefined();
        expect(deserializeState(JSON.stringify(empty)).military.formation_spawn_directive).toEqual({});
        expect(deserializeState(JSON.stringify(brigadeOnly)).military.formation_spawn_directive).toEqual({ kind: 'brigade' });
        expect(deserializeState(JSON.stringify(activeBoth)).military.formation_spawn_directive).toEqual(activeBoth.military.formation_spawn_directive);
    });

    it('rejects current-version saves with malformed formation spawn directives', () => {
        const state = currentVersionState();
        state.military.formation_spawn_directive = {
            kind: 'division',
            turn: -1,
            allow_displaced_origin: 'yes',
        } as any;

        expect(() => deserializeState(JSON.stringify(state))).toThrow(
            /Save schema validation failed after migration[\s\S]*military\.formation_spawn_directive\.kind must be one of: militia, brigade, both when present[\s\S]*military\.formation_spawn_directive\.turn must be a non-negative integer when present[\s\S]*military\.formation_spawn_directive\.allow_displaced_origin must be a boolean when present/
        );
    });

    it('rejects current-version saves with non-object formation spawn directives', () => {
        const state = currentVersionState();
        state.military.formation_spawn_directive = 42 as any;

        expect(() => deserializeState(JSON.stringify(state))).toThrow(
            /Save schema validation failed after migration[\s\S]*military\.formation_spawn_directive must be an object when present/
        );
    });

    it('accepts current-version saves with absent or well-formed supply siege state', () => {
        const absent = currentVersionState();
        delete (absent.military as Record<string, any>).siege_turn_counters;
        delete absent.military.sarajevo_tunnel_operational;
        const withSiegeState = currentVersionState();
        (withSiegeState.military as Record<string, any>).siege_turn_counters = {
            'RBiH:op:sarajevo:sarajevo_1': 3,
            'HRHB:op:mostar:mostar_zapad_2': 0,
        };
        withSiegeState.military.sarajevo_tunnel_operational = true;

        const migratedAbsent = deserializeState(JSON.stringify(absent));
        const migratedWithSiegeState = deserializeState(JSON.stringify(withSiegeState));

        expect((migratedAbsent.military as Record<string, any>).siege_turn_counters).toBeUndefined();
        expect(migratedAbsent.military.sarajevo_tunnel_operational).toBeUndefined();
        expect((migratedWithSiegeState.military as Record<string, any>).siege_turn_counters).toEqual((withSiegeState.military as Record<string, any>).siege_turn_counters);
        expect(migratedWithSiegeState.military.sarajevo_tunnel_operational).toBe(true);
    });

    it('rejects current-version saves with malformed supply siege state', () => {
        const state = currentVersionState();
        (state.military as Record<string, any>).siege_turn_counters = {
            'RBiH:op:sarajevo:sarajevo_1': -1,
            'RS:op:gorazde:gorazde_1': 1.5,
            'HRHB:op:mostar:mostar_zapad_2': 'two',
        } as any;
        state.military.sarajevo_tunnel_operational = 'yes' as any;

        expect(() => deserializeState(JSON.stringify(state))).toThrow(
            /Save schema validation failed after migration[\s\S]*military\.siege_turn_counters\.HRHB:op:mostar:mostar_zapad_2 must be a non-negative integer[\s\S]*military\.siege_turn_counters\.RBiH:op:sarajevo:sarajevo_1 must be a non-negative integer[\s\S]*military\.siege_turn_counters\.RS:op:gorazde:gorazde_1 must be a non-negative integer[\s\S]*military\.sarajevo_tunnel_operational must be a boolean when present/
        );
    });

    it('rejects current-version saves with non-object siege turn counters', () => {
        const state = currentVersionState();
        (state.military as Record<string, any>).siege_turn_counters = [] as any;

        expect(() => deserializeState(JSON.stringify(state))).toThrow(
            /Save schema validation failed after migration[\s\S]*military\.siege_turn_counters must be an object when present/
        );
    });

    it('accepts current-version saves with absent or well-formed scenario military guidance', () => {
        const absent = currentVersionState();
        delete absent.military.must_hold_osids_by_corps;
        delete absent.military.comms_override_by_corps;

        const withGuidance = currentVersionState();
        withGuidance.military.must_hold_osids_by_corps = {
            arbih_1st_corps: ['sarajevo_1', 'sarajevo_2'],
            rs_drinja_corps: [],
        };
        withGuidance.military.comms_override_by_corps = {
            arbih_1st_corps: { before_turn: 18, mode: 'radio' },
            hvo_main_staff: { before_turn: 0, mode: 'full' },
        };

        const migratedAbsent = deserializeState(JSON.stringify(absent));
        const migratedWithGuidance = deserializeState(JSON.stringify(withGuidance));

        expect(migratedAbsent.military.must_hold_osids_by_corps).toBeUndefined();
        expect(migratedAbsent.military.comms_override_by_corps).toBeUndefined();
        expect(migratedWithGuidance.military.must_hold_osids_by_corps).toEqual(withGuidance.military.must_hold_osids_by_corps);
        expect(migratedWithGuidance.military.comms_override_by_corps).toEqual(withGuidance.military.comms_override_by_corps);
    });

    it('rejects current-version saves with malformed scenario military guidance', () => {
        const state = currentVersionState();
        state.military.must_hold_osids_by_corps = {
            arbih_1st_corps: ['sarajevo_1', 42],
            hvo_main_staff: 'mostar_zapad_2',
        } as any;
        state.military.comms_override_by_corps = {
            arbih_1st_corps: { before_turn: -1, mode: 'radio' },
            hvo_main_staff: { before_turn: 1.5, mode: 'courier' },
            rs_drinja_corps: 'radio',
        } as any;

        expect(() => deserializeState(JSON.stringify(state))).toThrow(
            /Save schema validation failed after migration[\s\S]*military\.must_hold_osids_by_corps\.arbih_1st_corps must be a string array[\s\S]*military\.must_hold_osids_by_corps\.hvo_main_staff must be a string array[\s\S]*military\.comms_override_by_corps\.arbih_1st_corps\.before_turn must be a non-negative integer[\s\S]*military\.comms_override_by_corps\.hvo_main_staff\.before_turn must be a non-negative integer[\s\S]*military\.comms_override_by_corps\.hvo_main_staff\.mode must be radio or full[\s\S]*military\.comms_override_by_corps\.rs_drinja_corps must be an object/
        );
    });

    it('rejects current-version saves with non-object scenario military guidance records', () => {
        const state = currentVersionState();
        state.military.must_hold_osids_by_corps = [] as any;
        state.military.comms_override_by_corps = 42 as any;

        expect(() => deserializeState(JSON.stringify(state))).toThrow(
            /Save schema validation failed after migration[\s\S]*military\.must_hold_osids_by_corps must be an object when present[\s\S]*military\.comms_override_by_corps must be an object when present/
        );
    });

    it('accepts current-version saves with absent or well-formed recruitment economy state', () => {
        const absent = currentVersionState();
        delete absent.military.recruitment_state;
        delete (absent.military as Record<string, any>).smuggling_routes;

        const withEconomyState = currentVersionState();
        withEconomyState.military.recruitment_state = {
            recruitment_capital: {
                RBiH: { faction: 'RBiH', points: 150, points_initial: 150 },
                RS: { faction: 'RS', points: 250, points_initial: 250 },
            },
            equipment_pools: {
                RBiH: { faction: 'RBiH', points: 60, points_initial: 60 },
                RS: { faction: 'RS', points: 300, points_initial: 300 },
            },
            recruitment_capital_trickle: { RBiH: 2, RS: 1 },
            equipment_points_trickle: { RBiH: 1, RS: 3 },
            max_recruits_per_faction_per_turn: 1,
            recruited_brigade_ids: ['arbih_1st_brigade', 'rs_1st_krajina_light_infantry'],
        };
        (withEconomyState.military as Record<string, any>).smuggling_routes = [
            { id: 'rbih_adriatic_coast', capacity: 20.5, disrupted: false, active_turns: 4 },
            { id: 'rs_belgrade_pipeline', capacity: 0, disrupted: true, active_turns: 0 },
        ];

        expect(deserializeState(JSON.stringify(absent)).military.recruitment_state).toBeUndefined();
        const migrated = deserializeState(JSON.stringify(withEconomyState));
        expect(migrated.military.recruitment_state).toEqual(withEconomyState.military.recruitment_state);
        expect((migrated.military as Record<string, any>).smuggling_routes).toEqual((withEconomyState.military as Record<string, any>).smuggling_routes);
    });

    it('rejects current-version saves with malformed recruitment economy state', () => {
        const state = currentVersionState();
        state.military.recruitment_state = {
            recruitment_capital: {
                RBiH: { faction: 'RS', points: -1, points_initial: Number.POSITIVE_INFINITY },
                bad: { faction: 'bad', points: 'ten', points_initial: 0 },
                empty: 4,
            },
            equipment_pools: {
                HRHB: { faction: 'HRHB', points: 1.5, points_initial: -1 },
                bad: { faction: 'bad', points: 0, points_initial: 0 },
            },
            recruitment_capital_trickle: { RBiH: -1, bad: 1 },
            equipment_points_trickle: [],
            max_recruits_per_faction_per_turn: -1,
            recruited_brigade_ids: ['ok', 42],
        } as any;
        (state.military as Record<string, any>).smuggling_routes = [
            { id: '', capacity: -1, disrupted: 'no', active_turns: 1.5 },
            7,
        ] as any;

        expect(() => deserializeState(JSON.stringify(state))).toThrow(
            /Save schema validation failed after migration[\s\S]*military\.smuggling_routes\[0\]\.id must be a non-empty string[\s\S]*military\.smuggling_routes\[0\]\.capacity must be a finite non-negative number[\s\S]*military\.smuggling_routes\[0\]\.disrupted must be a boolean[\s\S]*military\.smuggling_routes\[0\]\.active_turns must be a non-negative integer[\s\S]*military\.smuggling_routes\[1\] must be an object[\s\S]*military\.recruitment_state\.recruitment_capital\.RBiH\.faction must match its canonical faction key[\s\S]*military\.recruitment_state\.recruitment_capital\.RBiH\.points must be a finite non-negative number[\s\S]*military\.recruitment_state\.recruitment_capital\.RBiH\.points_initial must be a finite non-negative number[\s\S]*military\.recruitment_state\.recruitment_capital\.bad must use a canonical faction id key[\s\S]*military\.recruitment_state\.recruitment_capital\.empty must use a canonical faction id key[\s\S]*military\.recruitment_state\.recruitment_capital\.empty must be an object[\s\S]*military\.recruitment_state\.equipment_pools\.HRHB\.points_initial must be a finite non-negative number[\s\S]*military\.recruitment_state\.recruited_brigade_ids must be string\[\][\s\S]*military\.recruitment_state\.recruitment_capital_trickle\.RBiH must be a finite non-negative number[\s\S]*military\.recruitment_state\.equipment_points_trickle must be an object when present[\s\S]*military\.recruitment_state\.max_recruits_per_faction_per_turn must be a non-negative integer when present/
        );
    });

    it('rejects current-version saves with non-object recruitment state and non-array smuggling routes', () => {
        const state = currentVersionState();
        state.military.recruitment_state = [] as any;
        (state.military as Record<string, any>).smuggling_routes = {} as any;

        expect(() => deserializeState(JSON.stringify(state))).toThrow(
            /Save schema validation failed after migration[\s\S]*military\.smuggling_routes must be an array when present[\s\S]*military\.recruitment_state must be an object when present/
        );
    });

    it('accepts current-version saves with absent or well-formed supply production economy state', () => {
        const absent = currentVersionState();
        delete (absent.military as Record<string, any>).general_supply_reserve;
        delete (absent.military as Record<string, any>).heavy_munitions_reserve;
        delete absent.military.strategic_reserves;
        delete absent.military.production_facilities;

        const withSupplyProduction = currentVersionState();
        (withSupplyProduction.military as Record<string, any>).general_supply_reserve = { RBiH: 150, RS: 80, HRHB: 40 };
        (withSupplyProduction.military as Record<string, any>).heavy_munitions_reserve = { RBiH: 120, RS: 60, HRHB: 25 };
        withSupplyProduction.military.strategic_reserves = { RBiH: 1000, RS: 500, HRHB: 0 };
        withSupplyProduction.military.production_facilities = {
            prod_breza_ammo: {
                facility_id: 'prod_breza_ammo',
                name: 'Breza Munitions',
                municipality_id: 'breza',
                type: 'ammunition',
                base_capacity: 4,
                current_condition: 1.25,
                required_inputs: {
                    electricity: true,
                    raw_materials: false,
                    skilled_labor: true,
                },
            },
        };

        expect((deserializeState(JSON.stringify(absent)).military as Record<string, any>).general_supply_reserve).toBeUndefined();
        const migrated = deserializeState(JSON.stringify(withSupplyProduction));
        expect((migrated.military as Record<string, any>).general_supply_reserve).toEqual((withSupplyProduction.military as Record<string, any>).general_supply_reserve);
        expect((migrated.military as Record<string, any>).heavy_munitions_reserve).toEqual((withSupplyProduction.military as Record<string, any>).heavy_munitions_reserve);
        expect(migrated.military.strategic_reserves).toEqual(withSupplyProduction.military.strategic_reserves);
        expect(migrated.military.production_facilities).toEqual(withSupplyProduction.military.production_facilities);
    });

    it('rejects current-version saves with malformed supply production economy state', () => {
        const state = currentVersionState();
        (state.military as Record<string, any>).general_supply_reserve = { RBiH: -1, bad: 4, RS: Number.POSITIVE_INFINITY } as any;
        (state.military as Record<string, any>).heavy_munitions_reserve = [] as any;
        state.military.strategic_reserves = { HRHB: -1, bad: 'many' } as any;
        state.military.production_facilities = {
            prod_breza_ammo: {
                facility_id: 'different',
                name: '',
                municipality_id: '',
                type: 'food',
                base_capacity: -1,
                current_condition: Number.NaN,
                required_inputs: {
                    electricity: true,
                    raw_materials: 'yes',
                },
            },
            bad_facility: 7,
        } as any;

        expect(() => deserializeState(JSON.stringify(state))).toThrow(
            /Save schema validation failed after migration[\s\S]*military\.general_supply_reserve\.RBiH must be a finite non-negative number[\s\S]*military\.general_supply_reserve\.bad must use a canonical faction id key[\s\S]*military\.general_supply_reserve\.RS must be a finite non-negative number[\s\S]*military\.heavy_munitions_reserve must be an object when present[\s\S]*military\.strategic_reserves\.HRHB must be a finite non-negative number[\s\S]*military\.strategic_reserves\.bad must use a canonical faction id key[\s\S]*military\.strategic_reserves\.bad must be a finite non-negative number[\s\S]*military\.production_facilities\.prod_breza_ammo\.facility_id must match its facility key[\s\S]*military\.production_facilities\.prod_breza_ammo\.name must be a non-empty string[\s\S]*military\.production_facilities\.prod_breza_ammo\.municipality_id must be a non-empty string[\s\S]*military\.production_facilities\.prod_breza_ammo\.type must be one of: ammunition, heavy_equipment, small_arms[\s\S]*military\.production_facilities\.prod_breza_ammo\.base_capacity must be a finite non-negative number[\s\S]*military\.production_facilities\.prod_breza_ammo\.current_condition must be a finite non-negative number[\s\S]*military\.production_facilities\.prod_breza_ammo\.required_inputs\.raw_materials must be boolean[\s\S]*military\.production_facilities\.prod_breza_ammo\.required_inputs\.skilled_labor must be boolean[\s\S]*military\.production_facilities\.bad_facility must be an object/
        );
    });

    it('rejects current-version saves with non-object supply production economy maps', () => {
        const state = currentVersionState();
        (state.military as Record<string, any>).general_supply_reserve = null as any;
        state.military.production_facilities = [] as any;

        expect(() => deserializeState(JSON.stringify(state))).toThrow(
            /Save schema validation failed after migration[\s\S]*military\.general_supply_reserve must be an object when present[\s\S]*military\.production_facilities must be an object when present/
        );
    });

    it('accepts current-version saves with absent or well-formed brigade order surfaces', () => {
        const absent = currentVersionState();
        delete absent.military.brigade_movement_state;
        delete absent.military.brigade_movement_orders;
        delete absent.military.brigade_reposition_orders;
        delete absent.military.brigade_deploy_orders;
        delete absent.military.brigade_posture_orders;
        delete absent.military.brigade_attack_orders;
        delete absent.military.brigade_sector_override;

        const withOrders = currentVersionState();
        withOrders.military.brigade_movement_state = {
            arbih_1st_brigade: {
                status: 'in_transit',
                stance: 'column',
                destination_sids: ['op:sarajevo:dobrinja_1'],
                path: ['op:sarajevo:skenderija_1', 'op:sarajevo:dobrinja_1'],
                turns_remaining: 2,
            },
            arbih_2nd_brigade: {
                status: 'deployed',
            },
        };
        withOrders.military.brigade_movement_orders = {
            arbih_3rd_brigade: {
                destination_sids: ['op:sarajevo:dobrinja_2'],
                stance: 'combat',
            },
        };
        withOrders.military.brigade_reposition_orders = {
            arbih_4th_brigade: {
                settlement_ids: ['op:sarajevo:stup_1'],
            },
        };
        withOrders.military.brigade_deploy_orders = {
            arbih_5th_brigade: 'deploy',
            arbih_6th_brigade: 'undeploy',
        };
        withOrders.military.brigade_posture_orders = [
            { brigade_id: 'arbih_7th_brigade', posture: 'defend' },
            { brigade_id: 'arbih_8th_brigade', posture: 'assault' },
        ];
        withOrders.military.brigade_attack_orders = {
            arbih_9th_brigade: 'op:sarajevo:vraca_1',
            arbih_10th_brigade: null,
        };
        withOrders.military.brigade_sector_override = {
            arbih_11th_brigade: 'sector:arbih_1st_corps:1',
        };

        const migratedAbsent = deserializeState(JSON.stringify(absent));
        const migratedWithOrders = deserializeState(JSON.stringify(withOrders));

        expect(migratedAbsent.military.brigade_movement_state).toBeUndefined();
        expect(migratedAbsent.military.brigade_movement_orders).toBeUndefined();
        expect(migratedAbsent.military.brigade_reposition_orders).toBeUndefined();
        expect(migratedAbsent.military.brigade_deploy_orders).toBeUndefined();
        expect(migratedAbsent.military.brigade_posture_orders).toBeUndefined();
        expect(migratedAbsent.military.brigade_attack_orders).toBeUndefined();
        expect(migratedAbsent.military.brigade_sector_override).toBeUndefined();
        expect(migratedWithOrders.military.brigade_movement_state).toEqual(withOrders.military.brigade_movement_state);
        expect(migratedWithOrders.military.brigade_movement_orders).toEqual(withOrders.military.brigade_movement_orders);
        expect(migratedWithOrders.military.brigade_reposition_orders).toEqual(withOrders.military.brigade_reposition_orders);
        expect(migratedWithOrders.military.brigade_deploy_orders).toEqual(withOrders.military.brigade_deploy_orders);
        expect(migratedWithOrders.military.brigade_posture_orders).toEqual(withOrders.military.brigade_posture_orders);
        expect(migratedWithOrders.military.brigade_attack_orders).toEqual(withOrders.military.brigade_attack_orders);
        expect(migratedWithOrders.military.brigade_sector_override).toEqual(withOrders.military.brigade_sector_override);
    });

    it('rejects current-version saves with malformed brigade order surfaces', () => {
        const state = currentVersionState();
        state.military.brigade_movement_state = {
            arbih_1st_brigade: {
                status: 'teleporting',
                stance: 'fast',
                destination_sids: ['op:sarajevo:dobrinja_1', 2],
                path: 'op:sarajevo:skenderija_1',
                turns_remaining: -1,
            },
            arbih_2nd_brigade: 42,
        } as any;
        state.military.brigade_movement_orders = {
            arbih_3rd_brigade: {
                destination_sids: [],
                stance: 'fast',
            },
            arbih_4th_brigade: 43,
        } as any;
        state.military.brigade_reposition_orders = {
            arbih_5th_brigade: {
                settlement_ids: ['op:sarajevo:stup_1', 44],
            },
            arbih_6th_brigade: 45,
        } as any;
        state.military.brigade_deploy_orders = {
            arbih_7th_brigade: 'hold',
            arbih_8th_brigade: 46,
        } as any;
        state.military.brigade_posture_orders = [
            { brigade_id: '', posture: 'charge' },
            47,
        ] as any;
        state.military.brigade_attack_orders = {
            arbih_9th_brigade: 48,
        } as any;
        state.military.brigade_sector_override = {
            arbih_10th_brigade: 49,
        } as any;

        expect(() => deserializeState(JSON.stringify(state))).toThrow(
            /Save schema validation failed after migration[\s\S]*military\.brigade_movement_state\.arbih_1st_brigade\.status must be one of: deployed, packing, in_transit, unpacking[\s\S]*military\.brigade_movement_state\.arbih_1st_brigade\.stance must be one of: combat, column when present[\s\S]*military\.brigade_movement_state\.arbih_1st_brigade\.destination_sids must be a non-empty string array when present[\s\S]*military\.brigade_movement_state\.arbih_1st_brigade\.path must be a string array when present[\s\S]*military\.brigade_movement_state\.arbih_1st_brigade\.turns_remaining must be a non-negative integer when present[\s\S]*military\.brigade_movement_state\.arbih_2nd_brigade must be an object[\s\S]*military\.brigade_movement_orders\.arbih_3rd_brigade\.destination_sids must be a non-empty string array[\s\S]*military\.brigade_movement_orders\.arbih_3rd_brigade\.stance must be one of: combat, column when present[\s\S]*military\.brigade_movement_orders\.arbih_4th_brigade must be an object[\s\S]*military\.brigade_reposition_orders\.arbih_5th_brigade\.settlement_ids must be a non-empty string array[\s\S]*military\.brigade_reposition_orders\.arbih_6th_brigade must be an object[\s\S]*military\.brigade_deploy_orders\.arbih_7th_brigade must be one of: deploy, undeploy[\s\S]*military\.brigade_deploy_orders\.arbih_8th_brigade must be one of: deploy, undeploy[\s\S]*military\.brigade_posture_orders\[0\]\.brigade_id must be a non-empty string[\s\S]*military\.brigade_posture_orders\[0\]\.posture must be a valid brigade posture[\s\S]*military\.brigade_posture_orders\[1\] must be an object[\s\S]*military\.brigade_attack_orders\.arbih_9th_brigade must be a string or null[\s\S]*military\.brigade_sector_override\.arbih_10th_brigade must be a string/
        );
    });

    it('rejects current-version saves with non-record brigade order surfaces', () => {
        const movementState = currentVersionState();
        movementState.military.brigade_movement_state = [] as any;
        const movementOrders = currentVersionState();
        movementOrders.military.brigade_movement_orders = [] as any;
        const repositionOrders = currentVersionState();
        repositionOrders.military.brigade_reposition_orders = [] as any;
        const deployOrders = currentVersionState();
        deployOrders.military.brigade_deploy_orders = [] as any;
        const postureOrders = currentVersionState();
        postureOrders.military.brigade_posture_orders = {} as any;
        const attackOrders = currentVersionState();
        attackOrders.military.brigade_attack_orders = [] as any;
        const sectorOverride = currentVersionState();
        sectorOverride.military.brigade_sector_override = [] as any;

        expect(() => deserializeState(JSON.stringify(movementState))).toThrow(
            /Save schema validation failed after migration[\s\S]*military\.brigade_movement_state must be an object when present/
        );
        expect(() => deserializeState(JSON.stringify(movementOrders))).toThrow(
            /Save schema validation failed after migration[\s\S]*military\.brigade_movement_orders must be an object when present/
        );
        expect(() => deserializeState(JSON.stringify(repositionOrders))).toThrow(
            /Save schema validation failed after migration[\s\S]*military\.brigade_reposition_orders must be an object when present/
        );
        expect(() => deserializeState(JSON.stringify(deployOrders))).toThrow(
            /Save schema validation failed after migration[\s\S]*military\.brigade_deploy_orders must be an object when present/
        );
        expect(() => deserializeState(JSON.stringify(postureOrders))).toThrow(
            /Save schema validation failed after migration[\s\S]*military\.brigade_posture_orders must be an array when present/
        );
        expect(() => deserializeState(JSON.stringify(attackOrders))).toThrow(
            /Save schema validation failed after migration[\s\S]*military\.brigade_attack_orders must be an object when present/
        );
        expect(() => deserializeState(JSON.stringify(sectorOverride))).toThrow(
            /Save schema validation failed after migration[\s\S]*military\.brigade_sector_override must be an object when present/
        );
    });

    it('accepts current-version saves with absent or well-formed OPSEC sectors', () => {
        const absent = currentVersionState();
        delete absent.military.opsec_sectors;
        const withOpsec = currentVersionState();
        withOpsec.military.opsec_sectors = ['sector:rbih_defense:0', 'sector:rs_main:2'];

        const migratedAbsent = deserializeState(JSON.stringify(absent));
        const migratedWithOpsec = deserializeState(JSON.stringify(withOpsec));

        expect(migratedAbsent.military.opsec_sectors).toBeUndefined();
        expect(migratedWithOpsec.military.opsec_sectors).toEqual(['sector:rbih_defense:0', 'sector:rs_main:2']);
    });

    it('rejects current-version saves with malformed OPSEC sectors', () => {
        const state = currentVersionState();
        state.military.opsec_sectors = ['sector:rbih_defense:0', 42] as any;

        expect(() => deserializeState(JSON.stringify(state))).toThrow(
            /Save schema validation failed after migration[\s\S]*military\.opsec_sectors must be a string array when present/
        );
    });

    it('rejects current-version saves with non-array OPSEC sectors', () => {
        const state = currentVersionState();
        state.military.opsec_sectors = {} as any;

        expect(() => deserializeState(JSON.stringify(state))).toThrow(
            /Save schema validation failed after migration[\s\S]*military\.opsec_sectors must be a string array when present/
        );
    });

    it('accepts current-version saves with absent or well-formed logistics priority records', () => {
        const absent = currentVersionState();
        delete absent.military.logistics_priority;
        const withPriorities = currentVersionState();
        withPriorities.military.logistics_priority = {
            RBiH: {
                edge_alpha: 0.5,
                edge_bravo: 5,
            },
            RS: {},
        };

        const migratedAbsent = deserializeState(JSON.stringify(absent));
        const migratedWithPriorities = deserializeState(JSON.stringify(withPriorities));

        expect(migratedAbsent.military.logistics_priority).toBeUndefined();
        expect(migratedWithPriorities.military.logistics_priority).toEqual({
            RBiH: {
                edge_alpha: 0.5,
                edge_bravo: 5,
            },
            RS: {},
        });
    });

    it('rejects current-version saves with malformed logistics priority records', () => {
        const state = currentVersionState();
        state.military.logistics_priority = {
            RBiH: {
                ok: 1,
                negative: -1,
                infinite: Number.POSITIVE_INFINITY,
                text: '1',
            },
            RS: 1,
            unknown: {
                edge: 1,
            },
        } as any;

        expect(() => deserializeState(JSON.stringify(state))).toThrow(
            /Save schema validation failed after migration[\s\S]*military\.logistics_priority\.RBiH\.negative must be a finite non-negative number[\s\S]*military\.logistics_priority\.RBiH\.infinite must be a finite non-negative number[\s\S]*military\.logistics_priority\.RBiH\.text must be a finite non-negative number[\s\S]*military\.logistics_priority\.RS must be an object[\s\S]*military\.logistics_priority\.unknown must use a canonical faction id key/
        );
    });

    it('rejects current-version saves with non-record logistics priority payloads', () => {
        const state = currentVersionState();
        state.military.logistics_priority = [] as any;

        expect(() => deserializeState(JSON.stringify(state))).toThrow(
            /Save schema validation failed after migration[\s\S]*military\.logistics_priority must be an object when present/
        );
    });

    it('accepts current-version saves with absent or well-formed command authority records', () => {
        const absent = currentVersionState();
        delete absent.military.command_authority;
        const withAuthority = currentVersionState();
        withAuthority.military.command_authority = {
            current: 88,
            max: 100,
            spent_this_turn: 12,
            lifetime_spent: 44,
        };

        const migratedAbsent = deserializeState(JSON.stringify(absent));
        const migratedWithAuthority = deserializeState(JSON.stringify(withAuthority));

        expect(migratedAbsent.military.command_authority).toBeUndefined();
        expect(migratedWithAuthority.military.command_authority).toEqual({
            current: 88,
            max: 100,
            spent_this_turn: 12,
            lifetime_spent: 44,
        });
    });

    it('rejects current-version saves with malformed command authority records', () => {
        const overMax = currentVersionState();
        overMax.military.command_authority = {
            current: 101,
            max: 100,
            spent_this_turn: -1,
            lifetime_spent: '44',
        } as any;

        expect(() => deserializeState(JSON.stringify(overMax))).toThrow(
            /Save schema validation failed after migration[\s\S]*military\.command_authority\.spent_this_turn must be a finite non-negative number[\s\S]*military\.command_authority\.lifetime_spent must be a finite non-negative number[\s\S]*military\.command_authority\.current must be less than or equal to military\.command_authority\.max/
        );

        const missingMax = currentVersionState();
        missingMax.military.command_authority = {
            current: 10,
            spent_this_turn: 0,
            lifetime_spent: 0,
        } as any;

        expect(() => deserializeState(JSON.stringify(missingMax))).toThrow(
            /Save schema validation failed after migration[\s\S]*military\.command_authority\.max must be a finite non-negative number/
        );
    });

    it('rejects current-version saves with non-record command authority payloads', () => {
        const state = currentVersionState();
        state.military.command_authority = [] as any;

        expect(() => deserializeState(JSON.stringify(state))).toThrow(
            /Save schema validation failed after migration[\s\S]*military\.command_authority must be an object when present/
        );
    });

    it('accepts current-version saves with absent military last briefing', () => {
        const state = currentVersionState();
        delete state.military.last_briefing;

        const migrated = deserializeState(JSON.stringify(state));

        expect(migrated.military.last_briefing).toBeUndefined();
    });

    it('accepts current-version saves with canonical military last briefing packets', () => {
        const state = currentVersionState();
        state.military.last_briefing = {
            turn: 12,
            faction: 'RBiH',
            headline: '2 items for your review.',
            criticalCount: 1,
            warningCount: 1,
            items: [
                {
                    id: 'cmd-1',
                    section: 'command',
                    severity: 'critical',
                    title: 'Commander requests acknowledgement',
                    detail: 'Pending officer decision remains unresolved.',
                    actionLabel: 'Review command chain',
                    target: { corpsId: 'rbih_1st_corps' },
                },
                {
                    id: 'hum-1',
                    section: 'humanitarian',
                    severity: 'warning',
                    title: 'Gorazde under prolonged siege',
                    detail: 'Isolation is now affecting resilience.',
                    target: { enclaveId: 'gorazde' },
                },
            ],
        };

        const migrated = deserializeState(JSON.stringify(state));

        expect(migrated.military.last_briefing).toEqual(state.military.last_briefing);
    });

    it('rejects current-version saves with malformed military last briefing packets', () => {
        const state = currentVersionState();
        state.military.last_briefing = {
            turn: -1,
            faction: 'JNA',
            headline: 42,
            criticalCount: 2,
            warningCount: -1,
            items: [
                {
                    id: '',
                    section: 4,
                    severity: 'urgent',
                    title: '',
                    detail: 5,
                    actionLabel: 6,
                    target: {
                        kind: 'corps',
                        osid: 12,
                        corpsId: 'rbih_1st_corps',
                        enclaveId: null,
                    },
                },
                {
                    id: 'warn-1',
                    section: 'humanitarian',
                    severity: 'warning',
                    title: 'Warning',
                    detail: 'Warning detail',
                },
                42,
            ],
        } as any;

        expect(() => deserializeState(JSON.stringify(state))).toThrow(
            /Save schema validation failed after migration[\s\S]*military\.last_briefing\.turn must be a non-negative integer[\s\S]*military\.last_briefing\.faction must be one of: RBiH, RS, HRHB[\s\S]*military\.last_briefing\.headline must be a string[\s\S]*military\.last_briefing\.warningCount must be a non-negative integer[\s\S]*military\.last_briefing\.criticalCount must match critical item count[\s\S]*military\.last_briefing\.items\[0\]\.id must be a non-empty string[\s\S]*military\.last_briefing\.items\[0\]\.section must be a non-empty string[\s\S]*military\.last_briefing\.items\[0\]\.title must be a non-empty string[\s\S]*military\.last_briefing\.items\[0\]\.detail must be a non-empty string[\s\S]*military\.last_briefing\.items\[0\]\.severity must be one of: critical, warning, info[\s\S]*military\.last_briefing\.items\[0\]\.actionLabel must be a string when present[\s\S]*military\.last_briefing\.items\[0\]\.target\.osid must be a string when present[\s\S]*military\.last_briefing\.items\[0\]\.target\.enclaveId must be a string when present[\s\S]*military\.last_briefing\.items\[2\] must be an object/
        );
    });

    it('rejects current-version saves with non-object military last briefing payloads', () => {
        const state = currentVersionState();
        state.military.last_briefing = [] as any;

        expect(() => deserializeState(JSON.stringify(state))).toThrow(
            /Save schema validation failed after migration[\s\S]*military\.last_briefing must be an object when present/
        );
    });

    it('accepts current-version saves with canonical cosmetic AI read-model buffers', () => {
        const state = currentVersionState();
        state.military.corps_dialogues = [
            {
                turn: 12,
                corps_id: 'rbih_1st_corps',
                faction: 'RBiH',
                officer_name: 'Mustafa Hajrulahovic',
                acknowledgment: 'We will hold the line.',
                concern: '',
                confidence: 'medium',
            },
        ];
        state.military.war_dispatches = [
            {
                turn: 16,
                source: 'UNHCR field desk',
                headline: 'Convoys delayed outside the city',
                body: 'Access remains difficult, but negotiations continue.',
                perspective: 'humanitarian',
            },
        ];
        state.military.battle_narratives = [
            {
                turn: 18,
                target_osid: 'op:sarajevo:dobrinja',
                corps_id: 'rbih_1st_corps',
                faction: 'RBiH',
                officer_name: 'Mustafa Hajrulahovic',
                narrative: 'We took casualties but held the block.',
                tone: 'grim',
                outcome: 'stalemate',
            },
        ];

        const migrated = deserializeState(JSON.stringify(state));

        expect(migrated.military.corps_dialogues).toEqual(state.military.corps_dialogues);
        expect(migrated.military.war_dispatches).toEqual(state.military.war_dispatches);
        expect(migrated.military.battle_narratives).toEqual(state.military.battle_narratives);
    });

    it('accepts current-version saves with parser-aligned whitespace war dispatch strings', () => {
        const state = currentVersionState();
        state.military.war_dispatches = [
            {
                turn: 16,
                source: '   ',
                headline: '',
                body: '\n\t',
                perspective: 'humanitarian',
            },
        ];

        const migrated = deserializeState(JSON.stringify(state));

        expect(migrated.military.war_dispatches).toEqual(state.military.war_dispatches);
    });

    it('rejects current-version saves with malformed cosmetic AI read-model buffers', () => {
        const state = currentVersionState();
        state.military.corps_dialogues = [
            {
                turn: -1,
                corps_id: '',
                faction: 'JNA',
                officer_name: 4,
                acknowledgment: '',
                concern: 5,
                confidence: 'certain',
            },
        ] as any;
        state.military.war_dispatches = [
            {
                turn: -2,
                source: '',
                headline: 7,
                body: '',
                perspective: 'rumor',
            },
        ] as any;
        state.military.battle_narratives = [
            {
                turn: -3,
                target_osid: '',
                corps_id: 8,
                faction: 'JNA',
                officer_name: '',
                narrative: 9,
                tone: '',
                outcome: '',
            },
            42,
        ] as any;

        expect(() => deserializeState(JSON.stringify(state))).toThrow(
            /Save schema validation failed after migration[\s\S]*military\.corps_dialogues\[0\]\.turn must be a non-negative integer[\s\S]*military\.corps_dialogues\[0\]\.corps_id must be a non-empty string[\s\S]*military\.corps_dialogues\[0\]\.faction must be one of: RBiH, RS, HRHB[\s\S]*military\.corps_dialogues\[0\]\.officer_name must be a non-empty string[\s\S]*military\.corps_dialogues\[0\]\.acknowledgment must be a non-empty string[\s\S]*military\.corps_dialogues\[0\]\.concern must be a string[\s\S]*military\.corps_dialogues\[0\]\.confidence must be one of: high, medium, low[\s\S]*military\.war_dispatches\[0\]\.turn must be a non-negative integer[\s\S]*military\.war_dispatches\[0\]\.headline must be a string[\s\S]*military\.war_dispatches\[0\]\.perspective must be one of: humanitarian, military, civilian, diplomatic[\s\S]*military\.battle_narratives\[0\]\.turn must be a non-negative integer[\s\S]*military\.battle_narratives\[0\]\.target_osid must be a non-empty string[\s\S]*military\.battle_narratives\[0\]\.corps_id must be a non-empty string[\s\S]*military\.battle_narratives\[0\]\.faction must be one of: RBiH, RS, HRHB[\s\S]*military\.battle_narratives\[0\]\.officer_name must be a non-empty string[\s\S]*military\.battle_narratives\[0\]\.narrative must be a non-empty string[\s\S]*military\.battle_narratives\[0\]\.tone must be a non-empty string[\s\S]*military\.battle_narratives\[0\]\.outcome must be a non-empty string[\s\S]*military\.battle_narratives\[1\] must be an object/
        );
    });

    it('accepts current-version saves with absent or well-formed AAR narrative queue entries', () => {
        const absent = currentVersionState();
        delete absent.military.narrative_queue;
        const withQueue = currentVersionState();
        withQueue.military.narrative_queue = [
            {
                faction: 'RBiH',
                corpsId: 'rbih_1st_corps',
                input: {
                    officerName: 'Corps Commander',
                    faction: 'RBiH',
                    corpsId: 'rbih_1st_corps',
                    targetOsid: 'op:sarajevo:dobrinja',
                    outcome: 'stalemate',
                    attackerCasualties: 12,
                    defenderCasualties: 8,
                    attackerBrigades: ['arbih_1st_brigade'],
                    defenderBrigades: [],
                    territoryChanged: false,
                },
            },
        ];

        expect(deserializeState(JSON.stringify(absent)).military.narrative_queue).toBeUndefined();
        expect(deserializeState(JSON.stringify(withQueue)).military.narrative_queue).toEqual(withQueue.military.narrative_queue);
    });

    it('rejects current-version saves with malformed AAR narrative queue entries', () => {
        const state = currentVersionState();
        state.military.narrative_queue = [
            {
                faction: 'JNA',
                corpsId: '',
                input: {
                    officerName: '',
                    faction: 'JNA',
                    corpsId: '',
                    targetOsid: '',
                    outcome: '',
                    attackerCasualties: -1,
                    defenderCasualties: Number.NaN,
                    attackerBrigades: ['attacker', 1],
                    defenderBrigades: 'defender',
                    territoryChanged: 'no',
                },
            },
            { faction: 'RBiH', corpsId: 'rbih_1st_corps', input: 42 },
            42,
        ] as any;

        expect(() => deserializeState(JSON.stringify(state))).toThrow(
            /Save schema validation failed after migration[\s\S]*military\.narrative_queue\[0\]\.faction must be one of: RBiH, RS, HRHB[\s\S]*military\.narrative_queue\[0\]\.corpsId must be a non-empty string[\s\S]*military\.narrative_queue\[0\]\.input\.officerName must be a non-empty string[\s\S]*military\.narrative_queue\[0\]\.input\.faction must be one of: RBiH, RS, HRHB[\s\S]*military\.narrative_queue\[0\]\.input\.attackerCasualties must be a finite non-negative number[\s\S]*military\.narrative_queue\[0\]\.input\.defenderCasualties must be a finite non-negative number[\s\S]*military\.narrative_queue\[0\]\.input\.attackerBrigades must be a string array[\s\S]*military\.narrative_queue\[0\]\.input\.defenderBrigades must be a string array[\s\S]*military\.narrative_queue\[0\]\.input\.territoryChanged must be a boolean[\s\S]*military\.narrative_queue\[1\]\.input must be an object[\s\S]*military\.narrative_queue\[2\] must be an object/
        );
    });

    it('rejects current-version saves with non-array AAR narrative queue entries', () => {
        const state = currentVersionState();
        state.military.narrative_queue = {} as any;

        expect(() => deserializeState(JSON.stringify(state))).toThrow(
            /Save schema validation failed after migration[\s\S]*military\.narrative_queue must be an array when present/
        );
    });

    it('accepts current-version saves with absent or well-formed command friction events', () => {
        const absent = currentVersionState();
        delete absent.military.friction_events;
        const withEvents = currentVersionState();
        withEvents.military.friction_events = [
            {
                officer_id: 'officer-1',
                turn: 5,
                type: 'ignored_stance',
                resolved: false,
            },
            {
                officer_id: 'officer-2',
                turn: 6,
                type: 'unauthorized_op',
                resolved: true,
            },
            {
                officer_id: 'officer-3',
                turn: 7,
                type: 'refused_release',
                resolved: false,
            },
        ];

        expect(deserializeState(JSON.stringify(absent)).military.friction_events).toBeUndefined();
        expect(deserializeState(JSON.stringify(withEvents)).military.friction_events).toEqual(withEvents.military.friction_events);
    });

    it('rejects current-version saves with malformed command friction events', () => {
        const state = currentVersionState();
        state.military.friction_events = [
            {
                officer_id: '',
                turn: -1,
                type: 'delayed_order',
                resolved: 'no',
            },
            42,
        ] as any;

        expect(() => deserializeState(JSON.stringify(state))).toThrow(
            /Save schema validation failed after migration[\s\S]*military\.friction_events\[0\]\.officer_id must be a non-empty string[\s\S]*military\.friction_events\[0\]\.turn must be a non-negative integer[\s\S]*military\.friction_events\[0\]\.type must be one of: ignored_stance, unauthorized_op, refused_release[\s\S]*military\.friction_events\[0\]\.resolved must be a boolean[\s\S]*military\.friction_events\[1\] must be an object/
        );
    });

    it('rejects current-version saves with non-array command friction events', () => {
        const state = currentVersionState();
        state.military.friction_events = {} as any;

        expect(() => deserializeState(JSON.stringify(state))).toThrow(
            /Save schema validation failed after migration[\s\S]*military\.friction_events must be an array when present/
        );
    });

    it('accepts current-version saves with absent or well-formed operation observability rows', () => {
        const absent = currentVersionState();
        delete absent.military.op_injection_warnings;
        delete absent.military.watched_operations;
        const withRows = currentVersionState();
        withRows.military.op_injection_warnings = [
            {
                op_name: 'Operation Kotor Varos',
                axis_id: 'axis-1',
                check: 'chain_gap',
                detail: 'Objectives are not adjacent.',
                severity: 'warning',
                turn: 10,
            },
        ];
        withRows.military.watched_operations = [
            {
                operation_id: '',
                operation_name: 'Operation Kotor Varos',
                canonical_window: '10',
                catalog_status: 'present',
                eligibility_status: 'eligible',
                launch_status: 'blocked',
                delivery_status: 'blocked',
                blocker_code: 'build_defender_power_too_high',
                typed_blocker: 'build_defender_power_too_high',
                turn: 10,
                launch_objective_osid: 'op:kotor_varos:kotor_varos_2',
                launch_primary_defender_id: 'arbih_kotor_varos_defender',
                launch_defender_count: 1,
                launch_defender_ids: ['arbih_kotor_varos_defender'],
                launch_defender_power_by_id: [
                    {
                        formation_id: 'arbih_kotor_varos_defender',
                        power: 12.5,
                        stacked_power: 12.5,
                        breakdown: {
                            base: 10,
                            posture_mult: 1,
                            entrenchment_mult: 1,
                            supply_mult: 1,
                            terrain_mult: 1,
                            terrain_class_mult: 1,
                            to_terrain_mult: 1,
                            per_brigade_terrain_bonus: 0,
                            corps_def_mult: 1,
                            resilience_mult: 1,
                            front_density_mult: 1,
                            ethnic_mult: 1,
                            final_env_mult: 1,
                            disruption_mult: 1,
                            officer_mult: 1,
                            fatigue_mult: 1,
                            home_mult: 1,
                            morale_mult: 1,
                            equipment_quality_mult: 1,
                        },
                    },
                ],
                launch_feasibility_ratio: 0.75,
                launch_attacker_power: 9,
                launch_defender_power: 12,
            },
        ];

        const migratedAbsent = deserializeState(JSON.stringify(absent));
        const migratedWithRows = deserializeState(JSON.stringify(withRows));

        expect(migratedAbsent.military.op_injection_warnings).toBeUndefined();
        expect(migratedAbsent.military.watched_operations).toBeUndefined();
        expect(migratedWithRows.military.op_injection_warnings).toEqual(withRows.military.op_injection_warnings);
        expect(migratedWithRows.military.watched_operations).toEqual(withRows.military.watched_operations);
    });

    it('rejects current-version saves with malformed operation observability rows', () => {
        const state = currentVersionState();
        state.military.op_injection_warnings = [
            {
                op_name: '',
                axis_id: 3,
                check: 'unknown_check',
                detail: '',
                severity: 'notice',
                turn: -1,
            },
            42,
        ] as any;
        state.military.watched_operations = [
            {
                operation_id: 4,
                operation_name: '',
                canonical_window: 5,
                catalog_status: 'gone',
                eligibility_status: 'maybe',
                launch_status: 'started',
                delivery_status: 'delivered',
                blocker_code: 6,
                typed_blocker: 7,
                turn: -2,
                launch_objective_osid: 8,
                launch_primary_defender_id: 9,
                launch_defender_count: -1,
                launch_defender_ids: ['defender', 10],
                launch_defender_power_by_id: [
                    {
                        formation_id: '',
                        power: -1,
                        stacked_power: Number.NaN,
                        breakdown: {
                            base: -1,
                        },
                    },
                    43,
                ],
                launch_feasibility_ratio: -0.1,
                launch_attacker_power: Number.NaN,
                launch_defender_power: -1,
            },
            44,
        ] as any;

        expect(() => deserializeState(JSON.stringify(state))).toThrow(
            /Save schema validation failed after migration[\s\S]*military\.op_injection_warnings\[0\]\.op_name must be a non-empty string[\s\S]*military\.op_injection_warnings\[0\]\.axis_id must be a string when present[\s\S]*military\.op_injection_warnings\[0\]\.check must be one of: staging_adjacency, chain_gap, brigade_missing, brigade_ineligible, all_objectives_owned, axis_empty, op_empty, objective_overlap, participants_below_attack_floor[\s\S]*military\.op_injection_warnings\[0\]\.detail must be a non-empty string[\s\S]*military\.op_injection_warnings\[0\]\.severity must be one of: error, warning[\s\S]*military\.op_injection_warnings\[0\]\.turn must be a non-negative integer[\s\S]*military\.op_injection_warnings\[1\] must be an object[\s\S]*military\.watched_operations\[0\]\.operation_id must be a string[\s\S]*military\.watched_operations\[0\]\.operation_name must be a non-empty string[\s\S]*military\.watched_operations\[0\]\.catalog_status must be one of: present, missing, not_applicable[\s\S]*military\.watched_operations\[0\]\.launch_defender_power_by_id\[0\]\.formation_id must be a non-empty string[\s\S]*military\.watched_operations\[0\]\.launch_defender_power_by_id\[0\]\.breakdown\.base must be a finite non-negative number[\s\S]*military\.watched_operations\[0\]\.launch_defender_power_by_id\[1\] must be an object[\s\S]*military\.watched_operations\[1\] must be an object/
        );
    });

    it('rejects current-version saves with non-array operation observability rows', () => {
        const opWarnings = currentVersionState();
        opWarnings.military.op_injection_warnings = {} as any;
        const watched = currentVersionState();
        watched.military.watched_operations = {} as any;

        expect(() => deserializeState(JSON.stringify(opWarnings))).toThrow(
            /Save schema validation failed after migration[\s\S]*military\.op_injection_warnings must be an array when present/
        );
        expect(() => deserializeState(JSON.stringify(watched))).toThrow(
            /Save schema validation failed after migration[\s\S]*military\.watched_operations must be an array when present/
        );
    });

    it('accepts current-version saves with absent or well-formed AI army decisions', () => {
        const absent = currentVersionState();
        delete absent.military.ai_army_decisions;
        const withDecisions = currentVersionState();
        withDecisions.military.ai_army_decisions = {
            RS: {
                faction: 'RS',
                turn: 8,
                corps_directives: {
                    rs_1st_krajina: {
                        stance: 'offensive',
                        priority: 'corridor',
                        hold_municipalities: ['banja_luka'],
                        offensive_targets: ['op:doboj:doboj_2'],
                    },
                },
                operation_decisions: {
                    approve: ['operation_corridor'],
                    postpone: [],
                    abort: [],
                },
                peace_plan_response: null,
                reserve_deployment: {
                    deploy_to: 'sector:rs_1st_krajina:1',
                    reason: 'Hold the corridor',
                },
                strategic_reasoning: 'Apply pressure',
                briefing_text: 'Army briefing',
            },
        };

        const migratedAbsent = deserializeState(JSON.stringify(absent));
        const migratedWithDecisions = deserializeState(JSON.stringify(withDecisions));

        expect(migratedAbsent.military.ai_army_decisions).toBeUndefined();
        expect(migratedWithDecisions.military.ai_army_decisions).toEqual(withDecisions.military.ai_army_decisions);
    });

    it('rejects current-version saves with malformed AI army decisions', () => {
        const state = currentVersionState();
        state.military.ai_army_decisions = {
            RS: {
                faction: 'RBiH',
                turn: -1,
                corps_directives: {
                    rs_1st_krajina: {
                        stance: 'screening',
                        hold_municipalities: ['banja_luka', 1],
                    },
                },
                operation_decisions: {
                    approve: ['operation_corridor'],
                    postpone: 'later',
                    abort: [],
                },
                peace_plan_response: 'maybe',
                reserve_deployment: {
                    deploy_to: '',
                    reason: 42,
                },
                strategic_reasoning: 1,
                briefing_text: null,
            },
            unknown: {
                faction: 'unknown',
                turn: 1,
                corps_directives: {},
                operation_decisions: { approve: [], postpone: [], abort: [] },
                strategic_reasoning: '',
                briefing_text: '',
            },
        } as any;

        expect(() => deserializeState(JSON.stringify(state))).toThrow(
            /Save schema validation failed after migration[\s\S]*military\.ai_army_decisions\.RS\.faction must match its faction key[\s\S]*military\.ai_army_decisions\.RS\.turn must be a non-negative integer[\s\S]*military\.ai_army_decisions\.RS\.corps_directives\.rs_1st_krajina\.stance must be a valid AI corps stance[\s\S]*military\.ai_army_decisions\.RS\.corps_directives\.rs_1st_krajina\.hold_municipalities must be a string array[\s\S]*military\.ai_army_decisions\.RS\.operation_decisions\.postpone must be a string array[\s\S]*military\.ai_army_decisions\.RS\.peace_plan_response must be accept, reject, or null when present[\s\S]*military\.ai_army_decisions\.RS\.reserve_deployment\.deploy_to must be a non-empty string[\s\S]*military\.ai_army_decisions\.RS\.reserve_deployment\.reason must be a string[\s\S]*military\.ai_army_decisions\.RS\.strategic_reasoning must be a string[\s\S]*military\.ai_army_decisions\.RS\.briefing_text must be a string[\s\S]*military\.ai_army_decisions\.unknown must use a canonical faction id key[\s\S]*military\.ai_army_decisions\.unknown\.faction must be one of: RBiH, RS, HRHB/
        );
    });

    it('rejects current-version saves with non-record AI army decision payloads', () => {
        const state = currentVersionState();
        state.military.ai_army_decisions = [] as any;

        expect(() => deserializeState(JSON.stringify(state))).toThrow(
            /Save schema validation failed after migration[\s\S]*military\.ai_army_decisions must be an object when present/
        );
    });

    it('accepts current-version saves with absent or well-formed AI decision logs', () => {
        const absent = currentVersionState();
        delete absent.military.ai_decision_log;
        const withLog = currentVersionState();
        withLog.military.ai_decision_log = [
            {
                turn: 8,
                level: 'army',
                faction: 'RS',
                decision: {
                    faction: 'RS',
                    turn: 8,
                    corps_directives: {
                        rs_1st_krajina: { stance: 'balanced' },
                    },
                    operation_decisions: { approve: [], postpone: [], abort: [] },
                    peace_plan_response: 'reject',
                    reserve_deployment: null,
                    strategic_reasoning: 'Hold reserves',
                    briefing_text: 'Brief',
                },
                model_used: 'formula',
                prompt_tokens: 10,
                completion_tokens: 20,
                latency_ms: 30,
            },
            {
                turn: 8,
                level: 'corps',
                faction: 'RS',
                corps_id: 'rs_1st_krajina',
                decision: {
                    corps_id: 'rs_1st_krajina',
                    faction: 'RS',
                    turn: 8,
                    sector_stances: {
                        'sector:rs_1st_krajina:1': 'defend',
                    },
                    operation_plan: {
                        target: 'op:doboj:doboj_2',
                        force: ['rs_1st_krajina_light'],
                        approach: 'probing',
                        timing: 'next_turn',
                    },
                    brigade_movements: {
                        rs_1st_krajina_light: {
                            destination: 'op:doboj:doboj_2',
                            reason: 'Probe',
                        },
                    },
                    assessment: 'Feasible',
                },
                model_used: 'test-model',
            },
        ];

        const migratedAbsent = deserializeState(JSON.stringify(absent));
        const migratedWithLog = deserializeState(JSON.stringify(withLog));

        expect(migratedAbsent.military.ai_decision_log).toBeUndefined();
        expect(migratedWithLog.military.ai_decision_log).toEqual(withLog.military.ai_decision_log);
    });

    it('rejects current-version saves with malformed AI decision logs', () => {
        const state = currentVersionState();
        state.military.ai_decision_log = [
            {
                turn: 1.5,
                level: 'fleet',
                faction: 'JNA',
                corps_id: '',
                decision: {},
                model_used: '',
                prompt_tokens: -1,
                completion_tokens: '20',
                latency_ms: -5,
            },
            {
                turn: 2,
                level: 'corps',
                faction: 'RS',
                corps_id: 'rs_1st_krajina',
                decision: {
                    corps_id: 'wrong_corps',
                    faction: 'RBiH',
                    turn: 2,
                    sector_stances: { sector_alpha: 'advance' },
                    operation_plan: {
                        target: '',
                        force: ['b1', 4],
                        approach: 'frontal',
                        timing: 'later',
                    },
                    brigade_movements: {
                        b1: { destination: '', reason: 4 },
                    },
                    assessment: 4,
                },
                model_used: 'test-model',
            },
            {
                turn: 3,
                level: 'advisor',
                faction: 'HRHB',
                decision: {
                    commander_name: 1,
                    faction: 'RS',
                    assessment: 3,
                    recommendations: [{ priority: -1, action: 2, reasoning: 3 }],
                    context_type: 'weather',
                },
                model_used: 'test-model',
            },
            {
                turn: 4,
                level: 'political',
                faction: 'RBiH',
                decision: {
                    faction: 'RBiH',
                    turn: 4,
                    event_responses: { event_a: { choice: '', reasoning: 4 } },
                    peace_plan_response: 'maybe',
                    alliance_posture: 'escalate',
                    reasoning: 4,
                },
                model_used: 'test-model',
            },
        ] as any;

        expect(() => deserializeState(JSON.stringify(state))).toThrow(
            /Save schema validation failed after migration[\s\S]*military\.ai_decision_log\[0\]\.turn must be a non-negative integer[\s\S]*military\.ai_decision_log\[0\]\.level must be a valid AI decision level[\s\S]*military\.ai_decision_log\[0\]\.faction must be one of: RBiH, RS, HRHB[\s\S]*military\.ai_decision_log\[0\]\.corps_id must be a non-empty string when present[\s\S]*military\.ai_decision_log\[0\]\.model_used must be a non-empty string[\s\S]*military\.ai_decision_log\[0\]\.prompt_tokens must be a finite non-negative number when present[\s\S]*military\.ai_decision_log\[0\]\.completion_tokens must be a finite non-negative number when present[\s\S]*military\.ai_decision_log\[0\]\.latency_ms must be a finite non-negative number when present[\s\S]*military\.ai_decision_log\[1\]\.decision\.corps_id must match its log corps_id[\s\S]*military\.ai_decision_log\[1\]\.decision\.faction must match its log faction[\s\S]*military\.ai_decision_log\[1\]\.decision\.sector_stances\.sector_alpha must be a valid sector stance[\s\S]*military\.ai_decision_log\[1\]\.decision\.operation_plan\.target must be a non-empty string[\s\S]*military\.ai_decision_log\[1\]\.decision\.operation_plan\.force must be a string array[\s\S]*military\.ai_decision_log\[1\]\.decision\.operation_plan\.approach must be a valid operation approach[\s\S]*military\.ai_decision_log\[1\]\.decision\.operation_plan\.timing must be a valid operation timing[\s\S]*military\.ai_decision_log\[1\]\.decision\.brigade_movements\.b1\.destination must be a non-empty string[\s\S]*military\.ai_decision_log\[1\]\.decision\.brigade_movements\.b1\.reason must be a string[\s\S]*military\.ai_decision_log\[1\]\.decision\.assessment must be a string[\s\S]*military\.ai_decision_log\[2\]\.decision\.commander_name must be a string[\s\S]*military\.ai_decision_log\[2\]\.decision\.faction must match its log faction[\s\S]*military\.ai_decision_log\[2\]\.decision\.assessment must be a string[\s\S]*military\.ai_decision_log\[2\]\.decision\.recommendations\[0\]\.priority must be a finite non-negative number[\s\S]*military\.ai_decision_log\[2\]\.decision\.recommendations\[0\]\.action must be a string[\s\S]*military\.ai_decision_log\[2\]\.decision\.recommendations\[0\]\.reasoning must be a string[\s\S]*military\.ai_decision_log\[2\]\.decision\.context_type must be a valid advisor context type[\s\S]*military\.ai_decision_log\[3\]\.decision\.event_responses\.event_a\.choice must be a non-empty string[\s\S]*military\.ai_decision_log\[3\]\.decision\.event_responses\.event_a\.reasoning must be a string[\s\S]*military\.ai_decision_log\[3\]\.decision\.peace_plan_response must be accept, reject, or null when present[\s\S]*military\.ai_decision_log\[3\]\.decision\.alliance_posture must be a valid alliance posture when present[\s\S]*military\.ai_decision_log\[3\]\.decision\.reasoning must be a string/
        );
    });

    it('rejects corps AI decision log entries without a replay corps key', () => {
        const state = currentVersionState();
        state.military.ai_decision_log = [
            {
                turn: 8,
                level: 'corps',
                faction: 'RS',
                decision: {
                    corps_id: 'rs_1st_krajina',
                    faction: 'RS',
                    turn: 8,
                    sector_stances: { 'sector:rs_1st_krajina:1': 'defend' },
                    operation_plan: null,
                    brigade_movements: {},
                    assessment: 'Hold',
                },
                model_used: 'test-model',
            },
        ];

        expect(() => deserializeState(JSON.stringify(state))).toThrow(
            /Save schema validation failed after migration[\s\S]*military\.ai_decision_log\[0\]\.corps_id must be a non-empty string for corps-level decisions/
        );
    });

    it('rejects current-version saves with non-array AI decision logs', () => {
        const state = currentVersionState();
        state.military.ai_decision_log = {} as any;

        expect(() => deserializeState(JSON.stringify(state))).toThrow(
            /Save schema validation failed after migration[\s\S]*military\.ai_decision_log must be an array when present/
        );
    });

    it('accepts current-version saves with absent or well-formed optional runtime military state', () => {
        const absent = currentVersionState();
        delete absent.military.corps_equipment_reserve;
        delete absent.military.militia_garrison;
        delete absent.military.unresolved_sector_brigades;

        const wellFormed = currentVersionState();
        wellFormed.military.corps_equipment_reserve = {
            rs_1st_krajina: { tanks: 2, artillery: 3, apcs: 4 },
            rbih_1st_corps: { tanks: 0, artillery: 1, apcs: 0 },
        };
        wellFormed.military.militia_garrison = {
            'op:sarajevo:centar_2': 12,
            'op:banja_luka:banja_luka_2': 0,
        };
        wellFormed.military.unresolved_sector_brigades = [
            'rbih_101st_mountain',
            'rs_1st_krajina_light',
        ];

        const migratedAbsent = deserializeState(JSON.stringify(absent));
        const migratedWellFormed = deserializeState(JSON.stringify(wellFormed));

        expect(migratedAbsent.military.corps_equipment_reserve).toBeUndefined();
        expect(migratedAbsent.military.militia_garrison).toBeUndefined();
        expect(migratedAbsent.military.unresolved_sector_brigades).toBeUndefined();
        expect(migratedWellFormed.military.corps_equipment_reserve).toEqual(wellFormed.military.corps_equipment_reserve);
        expect(migratedWellFormed.military.militia_garrison).toEqual(wellFormed.military.militia_garrison);
        expect(migratedWellFormed.military.unresolved_sector_brigades).toEqual(wellFormed.military.unresolved_sector_brigades);
    });

    it('rejects current-version saves with malformed optional runtime military state', () => {
        const state = currentVersionState();
        state.military.corps_equipment_reserve = {
            rs_1st_krajina: { tanks: -1, artillery: Number.NaN, apcs: 1.5 },
            bad_corps: 42,
        };
        state.military.militia_garrison = {
            'op:sarajevo:centar_2': -1,
            'op:banja_luka:banja_luka_2': Number.POSITIVE_INFINITY,
        };
        state.military.unresolved_sector_brigades = ['ok_brigade', 42];

        expect(() => deserializeState(JSON.stringify(state))).toThrow(
            /Save schema validation failed after migration[\s\S]*military\.corps_equipment_reserve\.rs_1st_krajina\.tanks must be a finite non-negative number[\s\S]*military\.corps_equipment_reserve\.rs_1st_krajina\.artillery must be a finite non-negative number[\s\S]*military\.corps_equipment_reserve\.bad_corps must be an object[\s\S]*military\.militia_garrison\.op:sarajevo:centar_2 must be a finite non-negative number[\s\S]*military\.militia_garrison\.op:banja_luka:banja_luka_2 must be a finite non-negative number[\s\S]*military\.unresolved_sector_brigades must be a string array when present/
        );
    });

    it('accepts current-version saves with absent or well-formed derived military scalar maps', () => {
        const absent = currentVersionState();
        delete absent.military.brigade_encircled;
        delete absent.military.battle_damage;
        delete absent.military.home_distance_cache;
        delete absent.military.active_offensives_against_corps;

        const wellFormed = currentVersionState();
        wellFormed.military.brigade_encircled = {
            rbih_101st_mountain: true,
            rs_1st_krajina_light: false,
        };
        wellFormed.military.battle_damage = {
            'op:sarajevo:centar_2': 0,
            'op:banja_luka:banja_luka_2': 0.75,
        };
        wellFormed.military.home_distance_cache = {
            rbih_101st_mountain: 0,
            rs_1st_krajina_light: 6,
        };
        wellFormed.military.active_offensives_against_corps = {
            rbih_1st_corps: 0,
            vrs_1st_krajina: 2,
        };

        const migratedAbsent = deserializeState(JSON.stringify(absent));
        const migratedWellFormed = deserializeState(JSON.stringify(wellFormed));

        expect(migratedAbsent.military.brigade_encircled).toBeUndefined();
        expect(migratedAbsent.military.battle_damage).toBeUndefined();
        expect(migratedAbsent.military.home_distance_cache).toBeUndefined();
        expect(migratedAbsent.military.active_offensives_against_corps).toBeUndefined();
        expect(migratedWellFormed.military.brigade_encircled).toEqual(wellFormed.military.brigade_encircled);
        expect(migratedWellFormed.military.battle_damage).toEqual(wellFormed.military.battle_damage);
        expect(migratedWellFormed.military.home_distance_cache).toEqual(wellFormed.military.home_distance_cache);
        expect(migratedWellFormed.military.active_offensives_against_corps).toEqual(wellFormed.military.active_offensives_against_corps);
    });

    it('rejects current-version saves with malformed derived military scalar maps', () => {
        const state = currentVersionState();
        state.military.brigade_encircled = {
            rbih_101st_mountain: 'yes',
        } as any;
        state.military.battle_damage = {
            'op:sarajevo:centar_2': -1,
            'op:banja_luka:banja_luka_2': Number.POSITIVE_INFINITY,
        };
        state.military.home_distance_cache = {
            rbih_101st_mountain: -1,
            rs_1st_krajina_light: Number.NaN,
        };
        state.military.active_offensives_against_corps = {
            rbih_1st_corps: -1,
            vrs_1st_krajina: 1.5,
        };

        expect(() => deserializeState(JSON.stringify(state))).toThrow(
            /Save schema validation failed after migration[\s\S]*military\.brigade_encircled\.rbih_101st_mountain must be a boolean[\s\S]*military\.battle_damage\.op:sarajevo:centar_2 must be a finite non-negative number[\s\S]*military\.battle_damage\.op:banja_luka:banja_luka_2 must be a finite non-negative number[\s\S]*military\.home_distance_cache\.rbih_101st_mountain must be a finite non-negative number[\s\S]*military\.home_distance_cache\.rs_1st_krajina_light must be a finite non-negative number[\s\S]*military\.active_offensives_against_corps\.rbih_1st_corps must be a non-negative integer[\s\S]*military\.active_offensives_against_corps\.vrs_1st_krajina must be a non-negative integer/
        );
    });

    it('accepts current-version saves with absent or well-formed local military order and scalar state', () => {
        const absent = currentVersionState();
        delete absent.military.brigade_desired_aor_cap;
        delete absent.military.og_orders;
        delete absent.military.settlement_holdouts;
        delete absent.military.faction_officer_maturity;

        const wellFormed = currentVersionState();
        wellFormed.military.brigade_desired_aor_cap = {
            rbih_101st_mountain: 4,
            rs_1st_krajina_light: 0,
        };
        wellFormed.military.og_orders = [{
            corps_id: 'rbih_1st_corps',
            donors: [{ brigade_id: 'rbih_101st_mountain', personnel_contribution: 200 }],
            focus_settlements: ['op:sarajevo:centar_2'],
            posture: 'attack',
            max_duration: 6,
        }];
        wellFormed.military.settlement_holdouts = {
            'op:sarajevo:centar_2': {
                holdout: true,
                holdout_faction: 'RBiH',
                occupying_faction: 'RS',
                holdout_resistance: 0.75,
                holdout_since_turn: 3,
                isolated_turns: 1,
            },
        };
        wellFormed.military.faction_officer_maturity = {
            RBiH: 3,
            RS: 4.25,
        };

        const migratedAbsent = deserializeState(JSON.stringify(absent));
        const migratedWellFormed = deserializeState(JSON.stringify(wellFormed));

        expect(migratedAbsent.military.brigade_desired_aor_cap).toBeUndefined();
        expect(migratedAbsent.military.og_orders).toBeUndefined();
        expect(migratedAbsent.military.settlement_holdouts).toBeUndefined();
        expect(migratedAbsent.military.faction_officer_maturity).toBeUndefined();
        expect(migratedWellFormed.military.brigade_desired_aor_cap).toEqual(wellFormed.military.brigade_desired_aor_cap);
        expect(migratedWellFormed.military.og_orders).toEqual(wellFormed.military.og_orders);
        expect(migratedWellFormed.military.settlement_holdouts).toEqual(wellFormed.military.settlement_holdouts);
        expect(migratedWellFormed.military.faction_officer_maturity).toEqual(wellFormed.military.faction_officer_maturity);
    });

    it('rejects current-version saves with malformed local military order and scalar state', () => {
        const state = currentVersionState();
        state.military.brigade_desired_aor_cap = {
            rbih_101st_mountain: -1,
            rs_1st_krajina_light: 1.5,
        };
        state.military.og_orders = [{
            corps_id: '',
            donors: [{ brigade_id: 42, personnel_contribution: -1 }, 7],
            focus_settlements: ['op:sarajevo:centar_2', 42],
            posture: 'rush',
            max_duration: 0,
        }, 42];
        state.military.settlement_holdouts = {
            'op:sarajevo:centar_2': {
                holdout: 'yes',
                holdout_faction: '',
                occupying_faction: 42,
                holdout_resistance: Number.POSITIVE_INFINITY,
                holdout_since_turn: -1,
                isolated_turns: 1.5,
            },
            bad: 42,
        };
        state.military.faction_officer_maturity = {
            RBiH: -1,
            RS: Number.NaN,
        };

        expect(() => deserializeState(JSON.stringify(state))).toThrow(
            /Save schema validation failed after migration[\s\S]*military\.brigade_desired_aor_cap\.rbih_101st_mountain must be a non-negative integer[\s\S]*military\.brigade_desired_aor_cap\.rs_1st_krajina_light must be a non-negative integer[\s\S]*military\.og_orders\[0\]\.corps_id must be a non-empty string[\s\S]*military\.og_orders\[0\]\.donors\[0\]\.brigade_id must be a non-empty string[\s\S]*military\.og_orders\[0\]\.donors\[0\]\.personnel_contribution must be a finite non-negative number[\s\S]*military\.og_orders\[0\]\.donors\[1\] must be an object[\s\S]*military\.og_orders\[0\]\.focus_settlements must be a string array[\s\S]*military\.og_orders\[0\]\.posture must be a brigade posture[\s\S]*military\.og_orders\[0\]\.max_duration must be a positive integer[\s\S]*military\.og_orders\[1\] must be an object[\s\S]*military\.settlement_holdouts\.bad must be an object[\s\S]*military\.settlement_holdouts\.op:sarajevo:centar_2\.holdout must be a boolean[\s\S]*military\.settlement_holdouts\.op:sarajevo:centar_2\.holdout_faction must be a non-empty string[\s\S]*military\.settlement_holdouts\.op:sarajevo:centar_2\.occupying_faction must be a string when present[\s\S]*military\.settlement_holdouts\.op:sarajevo:centar_2\.holdout_resistance must be a finite non-negative number[\s\S]*military\.settlement_holdouts\.op:sarajevo:centar_2\.holdout_since_turn must be a non-negative integer[\s\S]*military\.settlement_holdouts\.op:sarajevo:centar_2\.isolated_turns must be a non-negative integer[\s\S]*military\.faction_officer_maturity\.RBiH must be a finite non-negative number[\s\S]*military\.faction_officer_maturity\.RS must be a finite non-negative number/
        );
    });

    // ─── Batch: remaining optional military surfaces (validate-when-present) ───
    it('rejects current-version saves with malformed front-edge and militia-strength surfaces', () => {
        const state = currentVersionState();
        state.military.war_militia_strength = {
            op_sarajevo: { RBiH: 150, bad: 10 },
            op_mostar: 42,
        };
        state.military.front_edges = [{ edge_id: '', a: '', b: '', side_a: 'XX', side_b: 'RS' }, 42];
        state.military.war_front_edges_osid = 42;
        state.military.assignable_front_segments = [{
            front_id: '',
            edge_ids: [42],
            side_a: 'XX',
            side_b: null,
            length_edges: -1,
            name: 42,
            theatre_id: 42,
        }, 7];

        expect(() => deserializeState(JSON.stringify(state))).toThrow(
            /Save schema validation failed after migration[\s\S]*military\.war_militia_strength\.op_mostar must be an object[\s\S]*military\.war_militia_strength\.op_sarajevo\.RBiH must be a number in \[0, 100\][\s\S]*military\.war_militia_strength\.op_sarajevo\.bad must use a canonical faction id key[\s\S]*military\.front_edges\[0\]\.edge_id must be a non-empty string[\s\S]*military\.front_edges\[0\]\.a must be a non-empty string[\s\S]*military\.front_edges\[0\]\.b must be a non-empty string[\s\S]*military\.front_edges\[0\]\.side_a must be null or one of: RBiH, RS, HRHB[\s\S]*military\.front_edges\[1\] must be an object[\s\S]*military\.war_front_edges_osid must be an array when present[\s\S]*military\.assignable_front_segments\[0\]\.front_id must be a non-empty string[\s\S]*military\.assignable_front_segments\[0\]\.edge_ids must be a string array[\s\S]*military\.assignable_front_segments\[0\]\.side_a must be null or one of: RBiH, RS, HRHB[\s\S]*military\.assignable_front_segments\[0\]\.length_edges must be a non-negative integer[\s\S]*military\.assignable_front_segments\[0\]\.name must be a string when present[\s\S]*military\.assignable_front_segments\[0\]\.theatre_id must be a string when present[\s\S]*military\.assignable_front_segments\[1\] must be an object/
        );
    });

    it('rejects current-version saves when front-edge and militia-strength surfaces are wrong root types', () => {
        const state = currentVersionState();
        state.military.war_militia_strength = [];
        expect(() => deserializeState(JSON.stringify(state))).toThrow(
            /Save schema validation failed after migration[\s\S]*military\.war_militia_strength must be an object when present/
        );

        const state2 = currentVersionState();
        state2.military.front_edges = {};
        expect(() => deserializeState(JSON.stringify(state2))).toThrow(
            /Save schema validation failed after migration[\s\S]*military\.front_edges must be an array when present/
        );

        const state3 = currentVersionState();
        state3.military.assignable_front_segments = {};
        expect(() => deserializeState(JSON.stringify(state3))).toThrow(
            /Save schema validation failed after migration[\s\S]*military\.assignable_front_segments must be an array when present/
        );
    });

    it('rejects current-version saves with malformed TG / Army-HQ-op / elite-tracker / guerrilla surfaces', () => {
        const state = currentVersionState();
        state.military.guerrilla_threats = [{
            faction: 'XX',
            municipalities: [42],
            intensity: Number.POSITIVE_INFINITY,
            expires_turn: -1,
        }, 42];
        state.military.og_promotions = {
            arbih_1st_corps: {
                corps_id: '',
                faction: 'XX',
                og_ordinal: -1,
                division_number: 1.5,
                division_display_name: '',
                promoted_on_turn: -1,
            },
            bad: 42,
        };
        state.military.army_hq_last_op_turn = { RBiH: -1, bad: 3 };
        state.military.army_hq_op_count_by_year = { RBiH: { 1992: -1 }, bad: 42 };
        state.military.elite_brigade_tracker = {
            arbih_elite: {
                brigade_id: '',
                total_loans: -1,
                total_turns_deployed: Number.NaN,
                total_battles: 0,
                total_casualties_taken: 0,
                total_osids_captured: 0,
                episodes: 42,
            },
            bad: 42,
        };
        state.military.tg_recent_compositions = { hash_a: -1 };
        state.military.tg_formations_by_corps = { rs_1st: 1.5 };

        expect(() => deserializeState(JSON.stringify(state))).toThrow(
            /Save schema validation failed after migration[\s\S]*military\.guerrilla_threats\[0\]\.faction must be one of: RBiH, RS, HRHB[\s\S]*military\.guerrilla_threats\[0\]\.municipalities must be a string array[\s\S]*military\.guerrilla_threats\[0\]\.intensity must be a finite number[\s\S]*military\.guerrilla_threats\[0\]\.expires_turn must be a non-negative integer[\s\S]*military\.guerrilla_threats\[1\] must be an object[\s\S]*military\.og_promotions\.arbih_1st_corps\.corps_id must be a non-empty string[\s\S]*military\.og_promotions\.arbih_1st_corps\.faction must be one of: RBiH, RS, HRHB[\s\S]*military\.og_promotions\.arbih_1st_corps\.og_ordinal must be a non-negative integer[\s\S]*military\.og_promotions\.arbih_1st_corps\.division_number must be a non-negative integer[\s\S]*military\.og_promotions\.arbih_1st_corps\.division_display_name must be a non-empty string[\s\S]*military\.og_promotions\.arbih_1st_corps\.promoted_on_turn must be a non-negative integer[\s\S]*military\.og_promotions\.bad must be an object[\s\S]*military\.army_hq_last_op_turn\.RBiH must be a non-negative integer[\s\S]*military\.army_hq_last_op_turn\.bad must use a canonical faction id key[\s\S]*military\.army_hq_op_count_by_year\.RBiH\.1992 must be a non-negative integer[\s\S]*military\.army_hq_op_count_by_year\.bad must use a canonical faction id key[\s\S]*military\.army_hq_op_count_by_year\.bad must be an object[\s\S]*military\.elite_brigade_tracker\.arbih_elite\.brigade_id must be a non-empty string[\s\S]*military\.elite_brigade_tracker\.arbih_elite\.total_loans must be a finite non-negative number[\s\S]*military\.elite_brigade_tracker\.arbih_elite\.total_turns_deployed must be a finite non-negative number[\s\S]*military\.elite_brigade_tracker\.arbih_elite\.episodes must be an array[\s\S]*military\.elite_brigade_tracker\.bad must be an object[\s\S]*military\.tg_recent_compositions\.hash_a must be a non-negative integer[\s\S]*military\.tg_formations_by_corps\.rs_1st must be a non-negative integer/
        );
    });

    it('rejects current-version saves when TG / Army-HQ-op surfaces are wrong root types', () => {
        const cases: Array<[string, unknown, string]> = [
            ['guerrilla_threats', {}, 'military\\.guerrilla_threats must be an array when present'],
            ['og_promotions', [], 'military\\.og_promotions must be an object when present'],
            ['army_hq_last_op_turn', [], 'military\\.army_hq_last_op_turn must be an object when present'],
            ['army_hq_op_count_by_year', [], 'military\\.army_hq_op_count_by_year must be an object when present'],
            ['elite_brigade_tracker', [], 'military\\.elite_brigade_tracker must be an object when present'],
            ['tg_recent_compositions', [], 'military\\.tg_recent_compositions must be an object when present'],
            ['tg_formations_by_corps', [], 'military\\.tg_formations_by_corps must be an object when present'],
        ];
        for (const [field, value, pattern] of cases) {
            const state = currentVersionState();
            (state.military as Record<string, unknown>)[field] = value;
            expect(() => deserializeState(JSON.stringify(state))).toThrow(
                new RegExp(`Save schema validation failed after migration[\\s\\S]*${pattern}`)
            );
        }
    });

    it('accepts current-version saves with well-formed optional military batch surfaces present', () => {
        const state = currentVersionState();
        state.military.war_militia_strength = { op_sarajevo: { RBiH: 80, RS: 20 } };
        state.military.front_edges = [{ edge_id: 'e1', a: 's1', b: 's2', side_a: 'RBiH', side_b: 'RS' }];
        state.military.war_front_edges_osid = [{ edge_id: 'e2', a: 'o1', b: 'o2', side_a: null, side_b: 'HRHB' }];
        state.military.assignable_front_segments = [{
            front_id: 'f1',
            edge_ids: ['e1', 'e2'],
            side_a: 'RBiH',
            side_b: 'RS',
            length_edges: 2,
            name: 'Sarajevo line',
            theatre_id: 'th1',
        }];
        state.military.brigade_front_assignment = { arbih_1st: 'f1', arbih_2nd: null };
        state.military.guerrilla_threats = [{ faction: 'RS', municipalities: ['op_foca'], intensity: 0.5, expires_turn: 30 }];
        state.military.og_promotions = {
            arbih_1st_corps: {
                corps_id: 'arbih_1st_corps',
                faction: 'RBiH',
                og_ordinal: 1,
                division_number: 21,
                division_display_name: '21. Division',
                promoted_on_turn: 40,
            },
        };
        state.military.army_hq_last_op_turn = { RBiH: 12, RS: 0 };
        state.military.army_hq_op_count_by_year = { RBiH: { 1992: 1, 1993: 2 } };
        state.military.elite_brigade_tracker = {
            arbih_elite: {
                brigade_id: 'arbih_elite',
                total_loans: 2,
                total_turns_deployed: 8,
                total_battles: 3,
                total_casualties_taken: 120,
                total_osids_captured: 4,
                episodes: [],
            },
        };
        state.military.tg_recent_compositions = { hash_a: 50 };
        state.military.tg_formations_by_corps = { arbih_1st_corps: 3 };

        expect(() => deserializeState(JSON.stringify(state))).not.toThrow();
    });
});
