/**
 * §450 safe-area RS restraint (rulings §450.3, §451; §205.4 flag, default OFF).
 * Pins: default OFF, RS-only, capitals only, the declaration-to-fall-window turns, and the source
 * contract that every bot target-choice site asks the one predicate.
 */
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import { test, afterEach } from 'vitest';

import { ENCLAVE_DEFINITIONS } from '../src/sim/combat/enclave_resilience.js';
import {
    SAFE_AREA_RESTRAINT_WINDOWS,
    isSafeAreaCapitalRestrained,
    isSafeAreaRsRestraintEnabled,
    resetSafeAreaRsRestraintGate,
    setSafeAreaRsRestraintOverride,
} from '../src/sim/combat/safe_area_restraint.js';

const SREB = 'op:srebrenica:srebrenica_2';
const ZEPA = 'op:rogatica:zepa_2';

afterEach(() => resetSafeAreaRsRestraintGate());

test('default OFF: env unset means no restraint anywhere', () => {
    const saved = process.env.AWWV_SAFE_AREA_RS_RESTRAINT;
    delete process.env.AWWV_SAFE_AREA_RS_RESTRAINT;
    try {
        assert.equal(isSafeAreaRsRestraintEnabled(), false);
        for (let t = 0; t <= 200; t++) {
            assert.equal(isSafeAreaCapitalRestrained('RS', SREB, t), false);
            assert.equal(isSafeAreaCapitalRestrained('RS', ZEPA, t), false);
        }
    } finally {
        if (saved !== undefined) process.env.AWWV_SAFE_AREA_RS_RESTRAINT = saved;
    }
});

test('env flag reads true/1 only', () => {
    const saved = process.env.AWWV_SAFE_AREA_RS_RESTRAINT;
    try {
        for (const [raw, on] of [['true', true], ['1', true], ['false', false], ['0', false], ['yes', false]] as const) {
            process.env.AWWV_SAFE_AREA_RS_RESTRAINT = raw;
            assert.equal(isSafeAreaRsRestraintEnabled(), on, raw);
        }
    } finally {
        if (saved === undefined) delete process.env.AWWV_SAFE_AREA_RS_RESTRAINT;
        else process.env.AWWV_SAFE_AREA_RS_RESTRAINT = saved;
    }
});

test('ON: Srebrenica capital restrained t54-168, Žepa capital t57-159, nowhere else', () => {
    setSafeAreaRsRestraintOverride(true);
    assert.equal(isSafeAreaCapitalRestrained('RS', SREB, 53), false);
    assert.equal(isSafeAreaCapitalRestrained('RS', SREB, 54), true);
    assert.equal(isSafeAreaCapitalRestrained('RS', SREB, 168), true);
    assert.equal(isSafeAreaCapitalRestrained('RS', SREB, 169), false);
    assert.equal(isSafeAreaCapitalRestrained('RS', ZEPA, 56), false);
    assert.equal(isSafeAreaCapitalRestrained('RS', ZEPA, 57), true);
    assert.equal(isSafeAreaCapitalRestrained('RS', ZEPA, 159), true);
    assert.equal(isSafeAreaCapitalRestrained('RS', ZEPA, 160), false);
});

test('ON: RS only; capitals only; Goražde and other enclave cells untouched', () => {
    setSafeAreaRsRestraintOverride(true);
    for (const f of ['RBiH', 'HRHB', undefined, null]) {
        assert.equal(isSafeAreaCapitalRestrained(f, SREB, 100), false);
        assert.equal(isSafeAreaCapitalRestrained(f, ZEPA, 100), false);
    }
    for (const osid of ['op:gorazde:gorazde_2', 'op:srebrenica:donji_potocari_2', 'op:srebrenica:suceska', 'op:bihac:bihac_2']) {
        assert.equal(isSafeAreaCapitalRestrained('RS', osid, 100), false, osid);
    }
});

test('windows name the ENCLAVE_DEFINITIONS capitals of the event-owned falls', () => {
    for (const w of SAFE_AREA_RESTRAINT_WINDOWS) {
        const def = ENCLAVE_DEFINITIONS.find((d) => d.id === w.enclave_id);
        assert.ok(def, w.enclave_id);
        assert.equal(def!.capital_osid, w.capital_osid);
        assert.ok(w.from_turn <= w.to_turn);
    }
    assert.deepEqual(SAFE_AREA_RESTRAINT_WINDOWS.map((w) => w.enclave_id), ['srebrenica', 'zepa']);
});

test('windows match the event schedule: declarations open, fall windows close', () => {
    const ev = (file: string) => {
        const j = JSON.parse(readFileSync(`data/scenarios/events/${file}`, 'utf8'));
        const arr: Array<{ id: string; turn_min?: number; trigger?: { turn_min?: number } }> =
            Array.isArray(j) ? j : (j.events ?? Object.values(j).find(Array.isArray) ?? []);
        return (id: string) => {
            const e = arr.find((x) => x.id === id);
            assert.ok(e, id);
            return e!.turn_min ?? e!.trigger?.turn_min;
        };
    };
    const y93 = ev('war_1993.json');
    const y95 = ev('war_1995.json');
    const sreb = SAFE_AREA_RESTRAINT_WINDOWS.find((w) => w.enclave_id === 'srebrenica')!;
    const zepa = SAFE_AREA_RESTRAINT_WINDOWS.find((w) => w.enclave_id === 'zepa')!;
    assert.equal(sreb.from_turn, y93('un_resolution_819_srebrenica_1993'));
    assert.equal(zepa.from_turn, y93('un_safe_areas_declared_1993'));
    assert.equal(sreb.to_turn + 1, y95('srebrenica_falls_1995'));
    assert.equal(zepa.to_turn + 1, y95('zepa_falls_1995'));
});

test('source contract: every bot target-choice site asks the predicate; player paths do not', () => {
    const emit = readFileSync('src/sim/combat/commander/emit.ts', 'utf8');
    const plan = readFileSync('src/sim/combat/commander/plan.ts', 'utf8');
    const war = readFileSync('src/sim/turn_phases/war_phases.ts', 'utf8');
    const calls = (s: string) => (s.match(/isSafeAreaCapitalRestrained\(/g) ?? []).length;
    // local occupation single + group, plan -> op objectives, probe candidates
    assert.equal(calls(emit), 4);
    assert.equal(calls(plan), 1);
    // player-authored ops and directives are out of scope until Fable consult 27 (§451)
    assert.equal(calls(war), 0);
});
