/**
 * HVO-1993-INITIATIVE hv2 (rulings §133.2, Fable consult 18 appendix B; historian ruling
 * AWWV-coordination evidence/lanec_s48_20261130/lanec48_historian_vitez_supply_ruling.md):
 * the HRHB supply-source list holds Vitez (S160431), the Lašva pocket's supply head.
 *
 * - With the RBiH-HRHB alliance broken, the pocket's HRHB cells read strained, not critical
 *   (the same class as Bihać, Sarajevo and Orašje). Without the source they are critical.
 * - With the alliance whole, supply is exactly as without the source: the entry is inert
 *   while the pocket can trace through allied ground.
 *
 * The birth map stands in for the pocket: at turn 0 the Lašva municipalities' HRHB cells are
 * the ones the entry reaches. (On the week-41 map of the pair the pocket is nine cells.)
 */
import { expect, test } from 'vitest';

import { checkDataPrereqs } from '../src/data_prereq/check_data_prereqs.js';
import { loadOperationalData, loadOperationalEdges } from '../src/data/operational_data.js';
import { canonicalizeStartupState, createInitialGameState } from '../src/scenario/scenario_runner.js';
import type { GameState } from '../src/state/game_state.js';
import { computeSupplyReachabilityOsid } from '../src/state/supply_reachability_osid.js';
import { deriveCorridorsOsid, deriveSupplyStateByOsid } from '../src/state/supply_state_derivation.js';

const VITEZ = 'S160431';
// The Kiseljak and Žepče pocket sources (§599) sit on ground the birth map still links to the
// Lašva pocket, so they are left out here: this file measures the Vitez entry alone
// (tests/hrhb_pocket_trade_supply.test.ts measures those two).
const OTHER_POCKET_SOURCES = ['S125067', 'S163970'];
const LASVA_MUNS = /^op:(vitez|busovaca|novi_travnik):/;
const BROKEN = -0.5;

async function fixture() {
    const baseDir = process.cwd();
    const opData = await loadOperationalData(baseDir);
    const edges = await loadOperationalEdges(baseDir);
    const birth = canonicalizeStartupState(await createInitialGameState('hrhb-vitez-supply-head')).state;
    return { opData, edges, birth };
}

function hrhbSupply(
    fx: Awaited<ReturnType<typeof fixture>>,
    { alliance, withVitez }: { alliance?: number; withVitez: boolean },
): Map<string, string> {
    const s: GameState = structuredClone(fx.birth);
    if (alliance !== undefined) s.political.war_alliance_rbih_hrhb = alliance;
    const hrhb = s.factions.find((f) => f.id === 'HRHB')!;
    hrhb.supply_sources = hrhb.supply_sources.filter((sid) => sid !== VITEZ && !OTHER_POCKET_SOURCES.includes(sid));
    if (withVitez) hrhb.supply_sources = [...hrhb.supply_sources, VITEZ];
    const reach = computeSupplyReachabilityOsid(s, fx.edges, fx.opData.canonicalToOperational, fx.opData.operationalToCanonical);
    const corridors = deriveCorridorsOsid(s, fx.edges, reach);
    const report = deriveSupplyStateByOsid(s, fx.edges, reach, corridors);
    const out = new Map<string, string>();
    for (const f of report.factions) for (const e of f.by_osid) out.set(`${f.faction_id}|${e.osid}`, e.state);
    return out;
}

function lasvaHrhbCells(birth: GameState): string[] {
    const pc = (birth.political as { political_controllers?: Record<string, string | null> }).political_controllers ?? {};
    return Object.keys(pc).filter((osid) => LASVA_MUNS.test(osid) && pc[osid] === 'HRHB').sort();
}

test('the HRHB supply-source list holds Vitez, the Lašva pocket supply head', { timeout: 120000 }, async () => {
    const prereq = checkDataPrereqs({ baseDir: process.cwd() });
    if (!prereq.ok) return;

    const raw = await createInitialGameState('hrhb-vitez-supply-head-list');
    expect(raw.factions.find((f) => f.id === 'HRHB')?.supply_sources).toContain(VITEZ);
    expect(raw.factions.find((f) => f.id === 'RBiH')?.supply_sources).not.toContain(VITEZ);
});

test('alliance broken: the Lašva HRHB cells read strained with Vitez, critical without it', { timeout: 120000 }, async () => {
    const prereq = checkDataPrereqs({ baseDir: process.cwd() });
    if (!prereq.ok) return;
    const fx = await fixture();

    const cells = lasvaHrhbCells(fx.birth);
    expect(cells).toContain('op:vitez:vitez_2');
    expect(cells).toContain('op:busovaca:gornja_rovna');

    const without = hrhbSupply(fx, { alliance: BROKEN, withVitez: false });
    const withSource = hrhbSupply(fx, { alliance: BROKEN, withVitez: true });
    for (const osid of cells) {
        expect(without.get(`HRHB|${osid}`), osid).toBe('critical');
        expect(withSource.get(`HRHB|${osid}`), osid).toBe('strained');
    }
});

test('alliance whole: supply is exactly as without the Vitez source', { timeout: 120000 }, async () => {
    const prereq = checkDataPrereqs({ baseDir: process.cwd() });
    if (!prereq.ok) return;
    const fx = await fixture();

    const without = hrhbSupply(fx, { withVitez: false });
    const withSource = hrhbSupply(fx, { withVitez: true });
    expect(withSource.size).toBe(without.size);
    const differing = [...without.keys()].filter((k) => without.get(k) !== withSource.get(k));
    expect(differing).toEqual([]);
});
