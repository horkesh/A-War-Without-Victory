import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { runScenario } from '../src/scenario/scenario_runner.js';
import { loadEventDefinitions } from '../src/sim/events/event_loader.js';
import { applyEventEffects } from '../src/sim/events/apply_effects.js';
import type { EventEffect } from '../src/sim/events/event_types.js';
import type { GameState } from '../src/state/game_state.js';

const root = process.cwd();
const scenario = join(root, 'data/scenarios/apr1992_definitive_188w.json');
const EVENT_ID = 'zepa_ambush_1992';
const RS_SCOPE = ['oob:rs_2nd_romanija_brigade'];
// The 285th Light Brigade (formation arbih_285th_light) carries no oob: tag; its tightest
// unique set is the enclave tag plus its home municipality.
const RBIH_SCOPE = ['enclave', 'mun:rogatica'];
const RS_ID = 'F_RS_0002';
const RBIH_ID = 'arbih_285th_light';

// Rulings §410.4 / §415 (commit 2). The ambush near Žepa, early June 1992, fires hands-off in
// t8-t10. Its morale/cohesion effects are tag-scoped: each scope must match exactly one active
// formation of the effect's faction when it fires, and nothing else may change.
function scoped(state: GameState, faction: string, tags: string[]): string[] {
    const formations = state.military.formations;
    return Object.keys(formations).sort().filter((id) => {
        const f = formations[id];
        return f.faction === faction && f.status === 'active' && tags.every((t) => (f.tags ?? []).includes(t));
    });
}

describe('zepa_ambush_1992 (rulings §410.4, §415)', () => {
    it('is authored as a once-only t8-t10 row with tag-scoped effects and no control or personnel effect', () => {
        const def = loadEventDefinitions(0).find((e) => e.id === EVENT_ID);
        expect(def).toBeDefined();
        expect(def!.once).toBe(true);
        expect(def!.trigger).toMatchObject({ turn_min: 8, turn_max: 10 });
        const effects = [def!.effect, ...(def!.effects ?? [])] as EventEffect[];
        const kinds = effects.map((e) => e.kind).sort();
        expect(kinds).toEqual(['cohesion_change', 'cost_ledger_annotation', 'morale_change', 'morale_change', 'narrative']);
        for (const e of effects) {
            if (e.kind === 'morale_change' || e.kind === 'cohesion_change') {
                expect((e as { target_tags?: string[] }).target_tags?.length).toBeGreaterThan(0);
            }
        }
    });

    it('fires hands-off in t8-t10; each scope matches exactly one active formation; only those two change', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'awwv-zepa-ambush-'));
        try {
            let prev: GameState | null = null;
            let fire: { turn: number; before: GameState } | null = null;
            await runScenario({
                scenarioPath: scenario,
                baseDir: root,
                weeksOverride: 11,
                outDirOverride: join(dir, 'runner'),
                consoleDiagnostics: false,
                diagnosticTurnBoundaryObserver: ({ state }) => {
                    const firedTurn = state.military.event_last_fired_turn?.[EVENT_ID];
                    if (firedTurn != null && fire == null && prev != null) {
                        fire = { turn: firedTurn, before: prev };
                    }
                    prev = structuredClone(state);
                },
            });
            expect(fire).not.toBeNull();
            const { turn, before } = fire as unknown as { turn: number; before: GameState };
            expect(turn).toBeGreaterThanOrEqual(8);
            expect(turn).toBeLessThanOrEqual(10);
            expect(before.military.event_fire_counts?.[EVENT_ID] ?? 0).toBe(0);

            const rs = scoped(before, 'RS', RS_SCOPE);
            const rbih = scoped(before, 'RBiH', RBIH_SCOPE);
            expect(rs).toEqual([RS_ID]);
            expect(rbih).toEqual([RBIH_ID]);

            // Apply the row's effects to the pre-fire state: only the two scoped formations move.
            const def = loadEventDefinitions(0).find((e) => e.id === EVENT_ID)!;
            const after = structuredClone(before);
            applyEventEffects(after, [def.effect, ...(def.effects ?? [])] as EventEffect[]);
            const clamp = (v: number) => Math.max(0, Math.min(100, v));
            for (const id of Object.keys(before.military.formations).sort()) {
                const b = before.military.formations[id];
                const a = after.military.formations[id];
                if (id === rs[0]) {
                    expect(a.morale).toBe(clamp((b.morale ?? 0) - 5));
                    expect(a.cohesion).toBe(clamp((b.cohesion ?? 0) - 3));
                } else if (id === rbih[0]) {
                    expect(a.morale).toBe(clamp((b.morale ?? 0) + 5));
                    expect(a.cohesion).toBe(b.cohesion);
                } else {
                    expect(a.morale).toBe(b.morale);
                    expect(a.cohesion).toBe(b.cohesion);
                }
            }
        } finally {
            await rm(dir, { recursive: true, force: true });
        }
    }, 900_000);
});
