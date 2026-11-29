/**
 * HOME-DISTANCE-FRESH (ruling §100; lane B s45 root cause, coordination 45de5d1).
 *
 * `home_distance_cache` is transient (never saved). `distribute-brigades-to-front` reaches
 * `computeDefenderPower` (D3 contact relief, `defenderPowerAtCell`), which reads the cache, but it
 * ran before the turn's first refresh (`compute-sector-combat-ratings`). An uninterrupted run read
 * last turn's cache and a resumed save read none, so the two played different wars.
 *
 * The run-level proof is in the PR (saves at w20/w104/w170 continued equal the uninterrupted hash
 * in both modes, and a run that drops every transient field at every turn start equals the normal
 * run). This file pins the contract in the step itself.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { TRANSIENT_MILITARY_STATE_FIELDS } from '../src/state/serializeGameState.js';
import { warPhases } from '../src/sim/turn_phases/war_phases.js';

const src = readFileSync(new URL('../src/sim/turn_phases/war_phases.ts', import.meta.url), 'utf8');
const stepBody = (name: string): string => {
    const start = src.indexOf(`name: '${name}'`);
    expect(start, name).toBeGreaterThan(0);
    const next = src.indexOf("name: '", start + 10);
    return src.slice(start, next < 0 ? undefined : next);
};

describe('HOME-DISTANCE-FRESH: the home-distance cache is derived before its first reader in the turn', () => {
    it('stays a transient field (never serialized)', () => {
        expect(TRANSIENT_MILITARY_STATE_FIELDS).toContain('home_distance_cache');
    });

    it('distribute-brigades-to-front refreshes the cache before distributing', () => {
        const body = stepBody('distribute-brigades-to-front');
        const refresh = body.indexOf('refreshHomeDistanceCache(context)');
        const distribute = body.indexOf('distributeBrigadesToFront(');
        expect(refresh).toBeGreaterThan(0);
        expect(distribute).toBeGreaterThan(refresh);
    });

    it('distribute-brigades-to-front runs before the other refreshing steps, so it must refresh itself', () => {
        const order = warPhases.map((step: { name: string }) => step.name);
        const at = (name: string) => order.indexOf(name);
        expect(at('distribute-brigades-to-front')).toBeGreaterThan(-1);
        expect(at('distribute-brigades-to-front')).toBeLessThan(at('compute-sector-combat-ratings'));
        expect(stepBody('compute-sector-combat-ratings')).toContain('refreshHomeDistanceCache(context)');
    });
});
