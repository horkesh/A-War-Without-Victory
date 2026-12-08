/**
 * §450 / §452 safe-area restraint (Fable consult 27 appendix A1; §205.4 flag, default ON since §456).
 * Pins: default ON ('false'/'0' turn it off); the state-keyed rule (declaration fired, defender holds, fell flag unset,
 * asker not the defender, capitals only, no end date); and the static contract that every
 * operation-factory caller either asks the predicate or is on the named allow-list.
 */
import assert from 'node:assert';
import { readFileSync, readdirSync } from 'node:fs';
import { join, sep } from 'node:path';
import { test, afterEach } from 'vitest';

import type { GameState } from '../src/state/game_state.js';
import {
    ENCLAVE_DEFINITIONS,
    SAFE_AREA_RESTRAINT_ENCLAVE_IDS,
    isSafeAreaCapitalClosedToInitiative,
} from '../src/sim/combat/enclave_resilience.js';
import {
    isSafeAreaRsRestraintEnabled,
    resetSafeAreaRsRestraintGate,
    setSafeAreaRsRestraintOverride,
} from '../src/sim/combat/safe_area_restraint.js';

const SREB = 'op:srebrenica:srebrenica_2';
const ZEPA = 'op:rogatica:zepa_2';
const PRED = 'isSafeAreaCapitalClosedToInitiative(';

function mkState(opts: {
    controllers?: Record<string, string>;
    fired?: string[];
    flags?: Record<string, boolean>;
    turn?: number;
} = {}): GameState {
    return {
        meta: { turn: opts.turn ?? 100 },
        political: { political_controllers: { [SREB]: 'RBiH', [ZEPA]: 'RBiH', ...(opts.controllers ?? {}) } },
        military: {
            fired_event_ids: opts.fired ?? ['un_resolution_819_srebrenica_1993', 'un_safe_areas_declared_1993'],
            event_flags: opts.flags ?? {},
        },
    } as unknown as GameState;
}

afterEach(() => resetSafeAreaRsRestraintGate());

test('default ON (§456): env unset means closed while the safe area stands', () => {
    const saved = process.env.AWWV_SAFE_AREA_RS_RESTRAINT;
    delete process.env.AWWV_SAFE_AREA_RS_RESTRAINT;
    try {
        assert.equal(isSafeAreaRsRestraintEnabled(), true);
        assert.equal(isSafeAreaCapitalClosedToInitiative(mkState(), 'RS', SREB), true);
        assert.equal(isSafeAreaCapitalClosedToInitiative(mkState(), 'RS', ZEPA), true);
    } finally {
        if (saved !== undefined) process.env.AWWV_SAFE_AREA_RS_RESTRAINT = saved;
    }
});

test('env flag: OFF only for false/0 (SRK pattern); flag OFF means never closed', () => {
    const saved = process.env.AWWV_SAFE_AREA_RS_RESTRAINT;
    try {
        for (const [raw, on] of [['true', true], ['1', true], ['', true], ['yes', true], ['false', false], ['0', false]] as const) {
            process.env.AWWV_SAFE_AREA_RS_RESTRAINT = raw;
            assert.equal(isSafeAreaRsRestraintEnabled(), on, raw);
        }
        process.env.AWWV_SAFE_AREA_RS_RESTRAINT = 'false';
        assert.equal(isSafeAreaCapitalClosedToInitiative(mkState(), 'RS', SREB), false);
        assert.equal(isSafeAreaCapitalClosedToInitiative(mkState(), 'RS', ZEPA), false);
    } finally {
        if (saved === undefined) delete process.env.AWWV_SAFE_AREA_RS_RESTRAINT;
        else process.env.AWWV_SAFE_AREA_RS_RESTRAINT = saved;
    }
});

test('ON: closed while the safe area stands, with no end date', () => {
    setSafeAreaRsRestraintOverride(true);
    for (const turn of [60, 120, 165, 190, 250]) {
        assert.equal(isSafeAreaCapitalClosedToInitiative(mkState({ turn }), 'RS', SREB), true, `sreb t${turn}`);
        assert.equal(isSafeAreaCapitalClosedToInitiative(mkState({ turn }), 'RS', ZEPA), true, `zepa t${turn}`);
    }
});

test('ON: each condition opens it', () => {
    setSafeAreaRsRestraintOverride(true);
    // declaration not fired (read from the fired-event record, per enclave)
    assert.equal(isSafeAreaCapitalClosedToInitiative(mkState({ fired: [] }), 'RS', SREB), false);
    assert.equal(isSafeAreaCapitalClosedToInitiative(mkState({ fired: ['un_safe_areas_declared_1993'] }), 'RS', SREB), false);
    assert.equal(isSafeAreaCapitalClosedToInitiative(mkState({ fired: ['un_safe_areas_declared_1993'] }), 'RS', ZEPA), true);
    assert.equal(isSafeAreaCapitalClosedToInitiative(mkState({ fired: ['un_resolution_819_srebrenica_1993'] }), 'RS', ZEPA), false);
    // the defender no longer holds the capital
    assert.equal(isSafeAreaCapitalClosedToInitiative(mkState({ controllers: { [ZEPA]: 'RS' } }), 'RS', ZEPA), false);
    // the fell flag is set (the 1995 card ends it)
    assert.equal(isSafeAreaCapitalClosedToInitiative(mkState({ flags: { zepa_fell: true } }), 'RS', ZEPA), false);
    assert.equal(isSafeAreaCapitalClosedToInitiative(mkState({ flags: { srebrenica_fell: true } }), 'RS', SREB), false);
    assert.equal(isSafeAreaCapitalClosedToInitiative(mkState({ flags: { srebrenica_fell: true } }), 'RS', ZEPA), true);
    // the defender itself is never closed; any non-defender asker is
    assert.equal(isSafeAreaCapitalClosedToInitiative(mkState(), 'RBiH', SREB), false);
    assert.equal(isSafeAreaCapitalClosedToInitiative(mkState(), 'HRHB', ZEPA), true);
    // no state or no faction => not closed
    assert.equal(isSafeAreaCapitalClosedToInitiative(undefined, 'RS', SREB), false);
    assert.equal(isSafeAreaCapitalClosedToInitiative(mkState(), undefined, SREB), false);
});

test('ON: capitals of Srebrenica and Žepa only', () => {
    setSafeAreaRsRestraintOverride(true);
    const s = mkState({ controllers: { 'op:gorazde:gorazde_2': 'RBiH', 'op:srebrenica:suceska': 'RBiH' } });
    for (const osid of ['op:gorazde:gorazde_2', 'op:srebrenica:suceska', 'op:srebrenica:donji_potocari_2', 'op:bihac:bihac_2']) {
        assert.equal(isSafeAreaCapitalClosedToInitiative(s, 'RS', osid), false, osid);
    }
    assert.deepEqual([...SAFE_AREA_RESTRAINT_ENCLAVE_IDS], ['srebrenica', 'zepa']);
    for (const id of SAFE_AREA_RESTRAINT_ENCLAVE_IDS) {
        assert.ok(ENCLAVE_DEFINITIONS.find((d) => d.id === id)?.capital_osid, id);
    }
});

test('the declaration events and fell flags exist in the event data', () => {
    const load = (f: string) => JSON.parse(readFileSync(`data/scenarios/events/${f}`, 'utf8')) as Array<{ id: string; sets_flags?: Record<string, unknown> }>;
    const y93 = load('war_1993.json');
    const y95 = load('war_1995.json');
    assert.ok(y93.some((e) => e.id === 'un_resolution_819_srebrenica_1993'));
    assert.ok(y93.some((e) => e.id === 'un_safe_areas_declared_1993'));
    assert.equal(y95.find((e) => e.id === 'srebrenica_falls_1995')?.sets_flags?.srebrenica_fell, true);
    assert.equal(y95.find((e) => e.id === 'zepa_falls_1995')?.sets_flags?.zepa_fell, true);
});

// ── Static contract (A1): every operation-factory caller asks the predicate or is allow-listed ──

const FACTORY = /\b(buildCorpsOperation|buildCommanderOperation|buildProbeOperation)\(/;

/** file::enclosing function::factory => 'asks' or the allow-list reason. */
const CALLERS: Readonly<Record<string, string>> = {
    // Commander-built ops (bot side or a played side's own staff). Targets are filtered where
    // they are chosen: opportunity plan (plan.ts), plan -> op objectives, local occupation
    // (single and group, which also feeds the reduction op) and probe candidates.
    'src/sim/combat/commander/emit.ts::buildOperationsImpl::buildProbeOperation': 'asks',
    'src/sim/combat/commander/emit.ts::buildOperationsImpl::buildCommanderOperation': 'asks',
    // The parked authored-op planner refuses with its own reason.
    'src/sim/turn_phases/war_phases.ts::injectAuthoredOperations::buildCorpsOperation': 'asks',
    // Allow-list.
    'src/sim/combat/pre_planned_operations.ts::injectPrePlannedOperations::buildCorpsOperation':
        'authored catalog op: an order, exempt (A1)',
    'src/sim/combat/pre_planned_operations.ts::injectQueuedOperation::buildCorpsOperation':
        'authored catalog op: an order, exempt (A1)',
    'src/sim/combat/triggered_operations.ts::buildOperation::buildCorpsOperation':
        'authored triggered op (Krivaja-95 / Stupčanica-95 fire only after their fall event): exempt (A1)',
    'src/sim/combat/operation_opportunities.ts::spawnCorpsOperationFromOpportunity::buildCorpsOperation':
        'authored opportunity catalog: objectives fixed in the catalog; no row names either capital (pinned below)',
    'src/sim/combat/operation_preparation.ts::createLinkedPreparationProbe::buildProbeOperation':
        'preparation probe takes its parent op\'s objective, which was already filtered or is authored',
    'src/sim/turn_phases/war_phases.ts::injectOpDirectives::buildCorpsOperation':
        'the President\'s order (REQUEST-OP directive): not asked; owner, §452.1',
};

function walkTs(dir: string): string[] {
    return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
        e.isDirectory() ? walkTs(join(dir, e.name)) : e.name.endsWith('.ts') ? [join(dir, e.name)] : []);
}

function factoryCallSites(): Array<{ key: string; body: string }> {
    const out: Array<{ key: string; body: string }> = [];
    for (const file of walkTs('src').sort()) {
        const lines = readFileSync(file, 'utf8').split('\n');
        const rel = file.split(sep).join('/');
        let fn = '(top)';
        let start = 0;
        lines.forEach((line, i) => {
            const decl = line.match(/^(?:export )?(?:async )?function (\w+)/);
            if (decl) { fn = decl[1]; start = i; }
            const call = line.match(FACTORY);
            if (!call || /^\s*(\/\/|\*)/.test(line) || /function build/.test(line)) return;
            let end = lines.length;
            for (let j = i + 1; j < lines.length; j++) {
                if (/^(?:export )?(?:async )?function \w+/.test(lines[j])) { end = j; break; }
            }
            out.push({ key: `${rel}::${fn}::${call[1]}`, body: lines.slice(start, end).join('\n') });
        });
    }
    return out;
}

/**
 * §456 condition 2: the number of factory call sites under each key, pinned. The key is
 * file::function, so without this pin an extra factory call inside an asking function would pass.
 * A new call site under a listed key must show that its targets are filtered, then bump the count.
 */
const CALL_SITES_PER_KEY: Readonly<Record<string, number>> = {
    // emit.ts::buildOperationsImpl: 2 probe calls and 2 commander calls (§456).
    'src/sim/combat/commander/emit.ts::buildOperationsImpl::buildProbeOperation': 2,
    'src/sim/combat/commander/emit.ts::buildOperationsImpl::buildCommanderOperation': 2,
    'src/sim/turn_phases/war_phases.ts::injectAuthoredOperations::buildCorpsOperation': 1,
    'src/sim/combat/pre_planned_operations.ts::injectPrePlannedOperations::buildCorpsOperation': 1,
    'src/sim/combat/pre_planned_operations.ts::injectQueuedOperation::buildCorpsOperation': 1,
    'src/sim/combat/triggered_operations.ts::buildOperation::buildCorpsOperation': 1,
    'src/sim/combat/operation_opportunities.ts::spawnCorpsOperationFromOpportunity::buildCorpsOperation': 1,
    'src/sim/combat/operation_preparation.ts::createLinkedPreparationProbe::buildProbeOperation': 1,
    'src/sim/turn_phases/war_phases.ts::injectOpDirectives::buildCorpsOperation': 1,
};

test('static: every operation-factory caller asks the predicate or is on the named allow-list', () => {
    const sites = factoryCallSites();
    const seen = new Set<string>();
    for (const { key, body } of sites) {
        seen.add(key);
        const rule = CALLERS[key];
        assert.ok(rule, `new operation-factory caller ${key}: ask isSafeAreaCapitalClosedToInitiative or add it to the allow-list with a reason`);
        if (rule === 'asks') assert.ok(body.includes(PRED), `${key} is listed as asking the predicate but does not`);
    }
    for (const key of Object.keys(CALLERS)) assert.ok(seen.has(key), `stale allow-list entry ${key}`);
});

test('static: the number of factory call sites per key is pinned (§456)', () => {
    const counts: Record<string, number> = {};
    for (const { key } of factoryCallSites()) counts[key] = (counts[key] ?? 0) + 1;
    assert.deepEqual(Object.keys(CALL_SITES_PER_KEY).sort(), Object.keys(CALLERS).sort());
    assert.deepEqual(counts, { ...CALL_SITES_PER_KEY });
});

test('static: the commander target pickers ask the predicate; the directive planner does not', () => {
    const count = (f: string) => (readFileSync(f, 'utf8').split(PRED).length - 1);
    // emit.ts: local occupation single + group, plan -> op objectives, probe candidates.
    assert.equal(count('src/sim/combat/commander/emit.ts'), 4);
    // plan.ts: the opportunity plan's candidate filter.
    assert.equal(count('src/sim/combat/commander/plan.ts'), 1);
    // war_phases.ts: only the parked authored-op injection; planDirectiveOperation untouched.
    const war = readFileSync('src/sim/turn_phases/war_phases.ts', 'utf8');
    assert.equal(war.split(PRED).length - 1, 1);
    const dirStart = war.indexOf('function planDirectiveOperation(');
    assert.ok(dirStart > 0);
    const dirEnd = war.indexOf('\nfunction ', dirStart + 10);
    assert.ok(!war.slice(dirStart, dirEnd).includes(PRED));
    // bot_brigade_eval_attack.ts: the attack-through (intermediate-target) filter (§456 (a)).
    assert.equal(count('src/sim/combat/bot_brigade_eval_attack.ts'), 1);
});

/**
 * §456 condition 2: no authored catalog names a safe-area capital, so the exempt authored paths
 * cannot reach one. Covers pre_planned_operations.ts and every opportunity catalog. The one
 * exception is triggered_operations.ts: Krivaja-95 / Stupčanica-95 name the capitals and fire only
 * after their 1995 fall events (the Supreme Command's order).
 */
const AUTHORED_CATALOGS_EXEMPT_FROM_CAPITAL_CHECK: readonly string[] = ['triggered_operations.ts'];

test('static: no authored catalog row names a safe-area capital (except triggered_operations.ts)', () => {
    const all = readdirSync('src/sim/combat');
    const files = all.filter((f) => f === 'pre_planned_operations.ts' || f.startsWith('operation_opportunit')).sort();
    assert.ok(files.includes('pre_planned_operations.ts'));
    assert.ok(files.filter((f) => f.startsWith('operation_opportunity_catalog_')).length >= 4);
    for (const f of files) {
        const text = readFileSync(join('src/sim/combat', f), 'utf8');
        assert.ok(!text.includes(SREB) && !text.includes(ZEPA), f);
    }
    // The exemption is real and still needed: the triggered fall ops do name the capitals.
    for (const f of AUTHORED_CATALOGS_EXEMPT_FROM_CAPITAL_CHECK) {
        assert.ok(all.includes(f), f);
        const text = readFileSync(join('src/sim/combat', f), 'utf8');
        assert.ok(text.includes(SREB) || text.includes(ZEPA), `${f} no longer names a capital: drop its exemption`);
    }
});
