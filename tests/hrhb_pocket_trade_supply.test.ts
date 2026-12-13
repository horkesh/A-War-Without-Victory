/**
 * HVO-POCKET-TRADE (rulings §599; engine audit 17c, coordination 18f62a71): the HRHB
 * supply-source list holds Kiseljak (S125067) and Žepče (S163970), the municipal HQ
 * settlements of the two HVO pockets that lived on VRS trade and fire support
 * (BB1 p.182, BB2 pp.425-426, Blaškić TJ n.1436). Same pattern as Vitez (§133.2).
 *
 * - Alliance broken and the pocket cut off: its HRHB cells read strained with the source,
 *   critical without it, and never adequate. Nothing else on the map changes.
 * - Alliance whole: supply is exactly as without the two sources.
 *
 * Žepče is cut off on the birth map already. Kiseljak still traces to Vitez on the birth
 * map, so its fixture hands the Central Bosnia ground around it to RBiH (as by week 50 of
 * the 1992 run, when all four Kiseljak HRHB cells read critical).
 */
import { expect, test } from 'vitest';

import { checkDataPrereqs } from '../src/data_prereq/check_data_prereqs.js';
import { loadOperationalData, loadOperationalEdges } from '../src/data/operational_data.js';
import { canonicalizeStartupState, createInitialGameState } from '../src/scenario/scenario_runner.js';
import type { GameState } from '../src/state/game_state.js';
import { computeSupplyReachabilityOsid } from '../src/state/supply_reachability_osid.js';
import { deriveCorridorsOsid, deriveSupplyStateByOsid } from '../src/state/supply_state_derivation.js';

const KISELJAK = 'S125067';
const ZEPCE = 'S163970';
const BROKEN = -0.5;
const KISELJAK_POCKET = /^op:(kiseljak|kresevo):/;
const ZEPCE_POCKET = /^op:zepce:/;
// Central Bosnia ground between the Kiseljak pocket and the Lašva pocket.
const KISELJAK_CUT = /^op:(busovaca|vitez|novi_travnik|fojnica|kakanj|travnik|vares|zenica|visoko|ilijas|hadzici|breza|tarcin):/;

async function fixture() {
    const baseDir = process.cwd();
    const opData = await loadOperationalData(baseDir);
    const edges = await loadOperationalEdges(baseDir);
    const birth = canonicalizeStartupState(await createInitialGameState('hrhb-pocket-trade-supply')).state;
    return { opData, edges, birth };
}

function controllers(s: GameState): Record<string, string | null> {
    return (s.political as { political_controllers?: Record<string, string | null> }).political_controllers ?? {};
}

function hrhbSupply(
    fx: Awaited<ReturnType<typeof fixture>>,
    { alliance, sources, cut }: { alliance?: number; sources: string[]; cut?: RegExp },
): Map<string, string> {
    const s: GameState = structuredClone(fx.birth);
    if (alliance !== undefined) s.political.war_alliance_rbih_hrhb = alliance;
    if (cut) {
        const pc = controllers(s);
        for (const osid of Object.keys(pc)) if (cut.test(osid) && pc[osid] === 'HRHB') pc[osid] = 'RBiH';
    }
    const hrhb = s.factions.find((f) => f.id === 'HRHB')!;
    hrhb.supply_sources = [...hrhb.supply_sources.filter((sid) => sid !== KISELJAK && sid !== ZEPCE), ...sources];
    const reach = computeSupplyReachabilityOsid(s, fx.edges, fx.opData.canonicalToOperational, fx.opData.operationalToCanonical);
    const corridors = deriveCorridorsOsid(s, fx.edges, reach);
    const report = deriveSupplyStateByOsid(s, fx.edges, reach, corridors);
    const out = new Map<string, string>();
    for (const f of report.factions) for (const e of f.by_osid) out.set(`${f.faction_id}|${e.osid}`, e.state);
    return out;
}

function pocketCells(fx: Awaited<ReturnType<typeof fixture>>, re: RegExp, supply: Map<string, string>): string[] {
    const pc = controllers(fx.birth);
    return Object.keys(pc).filter((osid) => re.test(osid) && pc[osid] === 'HRHB' && supply.has(`HRHB|${osid}`)).sort();
}

function changedKeys(a: Map<string, string>, b: Map<string, string>): string[] {
    return [...a.keys()].filter((k) => a.get(k) !== b.get(k)).sort();
}

test('the HRHB supply-source list holds Kiseljak and Žepče, not Vareš', { timeout: 120000 }, async () => {
    const prereq = checkDataPrereqs({ baseDir: process.cwd() });
    if (!prereq.ok) return;

    const raw = await createInitialGameState('hrhb-pocket-trade-list');
    const hrhb = raw.factions.find((f) => f.id === 'HRHB')?.supply_sources ?? [];
    expect(hrhb).toContain(KISELJAK);
    expect(hrhb).toContain(ZEPCE);
    expect(raw.factions.find((f) => f.id === 'RBiH')?.supply_sources).not.toContain(KISELJAK);
    expect(raw.factions.find((f) => f.id === 'RBiH')?.supply_sources).not.toContain(ZEPCE);
});

test('alliance broken: the cut-off Kiseljak pocket reads strained with its source, critical without; nothing else moves', { timeout: 120000 }, async () => {
    const prereq = checkDataPrereqs({ baseDir: process.cwd() });
    if (!prereq.ok) return;
    const fx = await fixture();

    const without = hrhbSupply(fx, { alliance: BROKEN, sources: [ZEPCE], cut: KISELJAK_CUT });
    const withSource = hrhbSupply(fx, { alliance: BROKEN, sources: [ZEPCE, KISELJAK], cut: KISELJAK_CUT });
    const cells = pocketCells(fx, KISELJAK_POCKET, without);
    expect(cells).toContain('op:kiseljak:kiseljak_2');
    expect(cells).toContain('op:kiseljak:brnjaci_2');
    expect(cells).toContain('op:kresevo:kresevo_2');
    for (const osid of cells) {
        expect(without.get(`HRHB|${osid}`), osid).toBe('critical');
        expect(withSource.get(`HRHB|${osid}`), osid).toBe('strained');
    }
    expect(changedKeys(without, withSource)).toEqual(cells.map((o) => `HRHB|${o}`));
});

test('alliance broken: the Žepče pocket reads strained with its source, critical without; nothing else moves', { timeout: 120000 }, async () => {
    const prereq = checkDataPrereqs({ baseDir: process.cwd() });
    if (!prereq.ok) return;
    const fx = await fixture();

    const without = hrhbSupply(fx, { alliance: BROKEN, sources: [KISELJAK] });
    const withSource = hrhbSupply(fx, { alliance: BROKEN, sources: [KISELJAK, ZEPCE] });
    const cells = pocketCells(fx, ZEPCE_POCKET, without);
    expect(cells).toContain('op:zepce:zepce_2');
    for (const osid of cells) {
        expect(without.get(`HRHB|${osid}`), osid).toBe('critical');
        expect(withSource.get(`HRHB|${osid}`), osid).toBe('strained');
    }
    expect(changedKeys(without, withSource)).toEqual(cells.map((o) => `HRHB|${o}`));
});

test('alliance whole: supply is exactly as without the two pocket sources', { timeout: 120000 }, async () => {
    const prereq = checkDataPrereqs({ baseDir: process.cwd() });
    if (!prereq.ok) return;
    const fx = await fixture();

    const without = hrhbSupply(fx, { sources: [] });
    const withSources = hrhbSupply(fx, { sources: [KISELJAK, ZEPCE] });
    expect(withSources.size).toBe(without.size);
    expect(changedKeys(without, withSources)).toEqual([]);
});
