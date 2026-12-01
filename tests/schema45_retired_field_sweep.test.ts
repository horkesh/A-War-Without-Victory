/**
 * THE RETIRED-FIELD SWEEP (schema 44 -> 45; rulings §134.2a, §151; lane A s3).
 *
 * Migration v45 deletes every retired optional field from an old save:
 * - military: siege_turn_counters, general_supply_reserve, heavy_munitions_reserve, airdrop_allocation,
 *   smuggling_allocation, smuggling_routes, pending_convoy_decisions, convoy_decision_history,
 *   political_leaders (B5-9a), front_segments and front_pressure (SD2, §151);
 * - meta: supply_reserves_enabled, peace_scheduled_referendum_turn, peace_scheduled_war_start_turn;
 * - political: enclaves (F1i-1/2).
 * It refuses a save still in the retired peace phase (S2). An old schema-44 save loads and plays on to
 * exactly the state the clean save reaches.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import { runTurn } from '../src/sim/turn_pipeline.js';
import { normalizeFrontPosture } from '../src/state/front_posture.js';
import { CURRENT_SCHEMA_VERSION, type GameState } from '../src/state/game_state.js';
import { applyMigrations } from '../src/state/save_migration.js';
import { deserializeState, serializeState } from '../src/state/serialize.js';

const FIXTURE = resolve(process.cwd(), 'tests', 'fixtures', 'save_migration', 'v44_retired_field_sweep.json');
const STARTUP = resolve(process.cwd(), 'data', 'derived', 'startup', 'apr_1992_initial_save.json');

const RETIRED_MILITARY = [
    'siege_turn_counters',
    'general_supply_reserve',
    'heavy_munitions_reserve',
    'airdrop_allocation',
    'smuggling_allocation',
    'smuggling_routes',
    'pending_convoy_decisions',
    'convoy_decision_history',
    'political_leaders',
    'front_segments',
    'front_pressure',
] as const;
const RETIRED_META = ['supply_reserves_enabled', 'peace_scheduled_referendum_turn', 'peace_scheduled_war_start_turn'] as const;
const RETIRED_POLITICAL = ['enclaves'] as const;

function retiredKeysPresent(state: unknown): string[] {
    const s = state as Record<string, Record<string, unknown> | undefined>;
    const found: string[] = [];
    for (const k of RETIRED_MILITARY) if (s.military && k in s.military) found.push(`military.${k}`);
    for (const k of RETIRED_META) if (s.meta && k in s.meta) found.push(`meta.${k}`);
    for (const k of RETIRED_POLITICAL) if (s.political && k in s.political) found.push(`political.${k}`);
    return found;
}

/** The current startup save, turned back into the schema-44 shape a 1.0-beta save had. */
function asSchema44Save(raw: Record<string, any>): Record<string, any> {
    const old = JSON.parse(JSON.stringify(raw));
    old.schema_version = 44;
    old.meta.peace_scheduled_referendum_turn = null;
    old.meta.peace_scheduled_war_start_turn = null;
    old.military.front_segments = {};
    old.military.front_pressure = {};
    old.military.pending_convoy_decisions = [];
    old.military.convoy_decision_history = [];
    return old;
}

describe('schema 45: the retired-field sweep', () => {
    it('the current schema is 45', () => {
        expect(CURRENT_SCHEMA_VERSION).toBe(45);
    });

    it('the v44 fixture holds every retired field, and v45 deletes them all and keeps the rest', () => {
        const raw = JSON.parse(readFileSync(FIXTURE, 'utf8'));
        expect(retiredKeysPresent(raw)).toHaveLength(RETIRED_MILITARY.length + RETIRED_META.length + RETIRED_POLITICAL.length);
        const migrated = deserializeState(JSON.stringify(raw));
        expect(migrated.schema_version).toBe(45);
        expect(retiredKeysPresent(migrated)).toEqual([]);
        expect(migrated.meta.seed).toBe('v44-retired-field-sweep');
        expect(migrated.meta.player_faction).toBe('RS');
        expect(migrated.military.front_posture).toEqual(raw.military.front_posture);
        expect(migrated.political.political_controllers).toEqual(raw.political.political_controllers);
        const text = serializeState(migrated);
        // Quoted keys: `assignable_front_segments` (a live compatibility snapshot) must not match.
        for (const k of [...RETIRED_MILITARY, ...RETIRED_META, ...RETIRED_POLITICAL]) {
            expect(text).not.toContain(`"${k}"`);
        }
    });

    it('v45 is idempotent', () => {
        const state = deserializeState(readFileSync(FIXTURE, 'utf8'));
        const once = serializeState(state);
        (state as { schema_version: number }).schema_version = 44;
        applyMigrations(state);
        expect(serializeState(state)).toBe(once);
    });

    it('refuses a save in the retired peace phase', () => {
        const raw = JSON.parse(readFileSync(FIXTURE, 'utf8'));
        raw.meta.phase = 'peace';
        expect(() => deserializeState(JSON.stringify(raw))).toThrow(/peace/);
        const state = { schema_version: 44, meta: { turn: 0, phase: 'peace' } } as unknown as GameState;
        expect(() => applyMigrations(state)).toThrow(/peace/);
    });

    it('the startup save is schema 45 and carries none of the retired fields', () => {
        const raw = JSON.parse(readFileSync(STARTUP, 'utf8'));
        expect(raw.schema_version).toBe(45);
        expect(retiredKeysPresent(raw)).toEqual([]);
    });

    it('an old schema-44 save loads and plays on to exactly the clean save\'s state', async () => {
        const raw = JSON.parse(readFileSync(STARTUP, 'utf8'));
        const fromOld = deserializeState(JSON.stringify(asSchema44Save(raw)));
        const fromNew = deserializeState(JSON.stringify(raw));
        expect(serializeState(fromOld)).toBe(serializeState(fromNew));

        const input = { seed: 'schema45-play-on', settlementEdges: [] };
        const a = await runTurn(fromOld, input);
        const b = await runTurn(fromNew, input);
        const textA = serializeState(a.nextState);
        expect(textA).toBe(serializeState(b.nextState));
        expect(a.nextState.meta.turn).toBe(fromNew.meta.turn + 1);
        expect(retiredKeysPresent(a.nextState)).toEqual([]);
    }, 120_000);
});

describe('§151.2: the edge-posture strip stays explicit', () => {
    it('with no segment map, every edge-posture assignment is stripped', () => {
        const state = {
            military: {
                front_posture: {
                    RBiH: { assignments: { 'S1:S2': { edge_id: 'S1:S2', posture: 'push', weight: 3 } } },
                    RS: { assignments: { 'S3:S4': { edge_id: 'S3:S4', posture: 'hold', weight: 1 } } },
                },
            },
        } as unknown as GameState;
        normalizeFrontPosture(state);
        expect(state.military.front_posture.RBiH!.assignments).toEqual({});
        expect(state.military.front_posture.RS!.assignments).toEqual({});
    });
});
