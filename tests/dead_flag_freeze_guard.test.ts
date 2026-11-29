/**
 * DEAD-FLAGS freeze guard (orchestrator rulings §62.2, §66, §102).
 *
 * An event whose trigger, option/response condition or pressure modifier reads an event flag that
 * nothing writes is a dead guard: it can never fire (or never apply), and a counterfactual that
 * "exists" but cannot fire misleads the reader of the catalog. The rule: every flag an event JSON
 * reads must have a writer, either an event/option `sets_flags` key or a reviewed non-test src
 * writer listed in SRC_WRITERS below. The only exceptions are the ALLOWLIST flags, owned by the
 * ALLIANCE-HOLDS-PREFIRE lane.
 *
 * Data only: reads `data/scenarios/events/*.json` and a text check of the named src files. No
 * simulation is run.
 */
import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';

const ROOT = path.resolve(__dirname, '..');
const EVENT_DIR = path.join(ROOT, 'data/scenarios/events');

/**
 * Flags that non-test, non-UI src writes into `state.military.event_flags`. Reviewed by hand from a
 * scan of every `event_flags` write under src/. `needle` is the text that must still appear in
 * `file` (a dynamic key names its template instead of the full key).
 */
const SRC_WRITERS: ReadonlyArray<{ key: string; file: string; needle?: string }> = [
    // src/sim/negotiation/dayton_negotiation.ts: DAYTON_* constants and the cease-fire reset.
    { key: 'dayton_declined_by', file: 'src/sim/negotiation/dayton_negotiation.ts' },
    { key: 'dayton_imposition_due', file: 'src/sim/negotiation/dayton_negotiation.ts' },
    { key: 'dayton_settlement_signed', file: 'src/sim/negotiation/dayton_negotiation.ts' },
    { key: 'advance_halted', file: 'src/sim/negotiation/dayton_negotiation.ts' },
    // OCT1995_CEASEFIRE_FLAG is reset (false) in dayton_negotiation.ts; the accept_ceasefire response sets it true in data.
    { key: 'ceasefire_oct1995_in_force', file: 'src/sim/negotiation/dayton_negotiation.ts', needle: 'OCT1995_CEASEFIRE_FLAG' },
    // src/sim/negotiation/peace_plans.ts: set when every faction accepts a plan.
    { key: 'war_ended_early', file: 'src/sim/negotiation/peace_plans.ts' },
    { key: 'early_peace_implemented', file: 'src/sim/negotiation/peace_plans.ts' },
    // src/sim/negotiation/rupture_consequences.ts: the scripted Srebrenica fall.
    { key: 'srebrenica_fell', file: 'src/sim/negotiation/rupture_consequences.ts' },
    // src/sim/negotiation/patron_pressure.ts: lazily stamped first-observed turn of the Drina cleansing.
    { key: 'drina_cleansing_first_turn', file: 'src/sim/negotiation/patron_pressure.ts' },
    // src/state/displacement_takeover.ts: dynamic keys from minorityPolicyAppliedFlag / minorityPolicyWarCrimeFlag.
    { key: 'hrhb_minority_policy_applied_turn', file: 'src/state/displacement_takeover.ts', needle: '_minority_policy_applied_turn' },
    { key: 'rbih_minority_policy_applied_turn', file: 'src/state/displacement_takeover.ts', needle: '_minority_policy_applied_turn' },
    { key: 'hrhb_minority_policy_war_crime_recorded', file: 'src/state/displacement_takeover.ts', needle: '_minority_policy_war_crime_recorded' },
    { key: 'rbih_minority_policy_war_crime_recorded', file: 'src/state/displacement_takeover.ts', needle: '_minority_policy_war_crime_recorded' },
    // src/sim/codex/observer_threshold_flags.ts: observer threshold flags (write-gated).
    { key: 'equipment_quality_collapsed', file: 'src/sim/codex/observer_threshold_flags.ts' },
    { key: 'negotiation_capital_exhausted', file: 'src/sim/codex/observer_threshold_flags.ts' },
    // src/sim/events/opening_policy_transition.ts: stamps the identity flag from the chosen option.
    { key: 'rbih_state_identity', file: 'src/sim/events/opening_policy_transition.ts' },
];

/**
 * Dead on purpose until the ALLIANCE-HOLDS-PREFIRE PR writes them. Nothing else may be added here:
 * a new dead flag is retired or given a writer (rulings §62.2, §102).
 */
const ALLOWLIST: ReadonlyArray<{ flag: string; note: string }> = [
    { flag: 'rbih_hrhb_war_active', note: 'owned by ALLIANCE-HOLDS-PREFIRE (rulings §62.1/§102); remove when that PR lands' },
    { flag: 'alliance_low_water_mark_below_0_10', note: 'owned by ALLIANCE-HOLDS-PREFIRE (rulings §62.1/§102); remove when that PR lands' },
    { flag: 'winter_supply_attrition_active_RS', note: 'owned by ALLIANCE-HOLDS-PREFIRE (rulings §62.1/§102); remove when that PR lands' },
    { flag: 'winter_supply_attrition_active_RBiH', note: 'owned by ALLIANCE-HOLDS-PREFIRE (rulings §62.1/§102); remove when that PR lands' },
    { flag: 'winter_supply_attrition_active_HRHB', note: 'owned by ALLIANCE-HOLDS-PREFIRE (rulings §62.1/§102); remove when that PR lands' },
    { flag: 'croat_bosniak_war_active', note: 'owned by ALLIANCE-HOLDS-PREFIRE (rulings §62.1/§102); remove when that PR lands' },
];

/**
 * Second-order dead flags found when the DEAD-FLAGS retirement removed their only writers. They are
 * NOT silently allowed: each is an open decision for the orchestrator (rulings §62.2, §102) and this
 * list must shrink to empty. Remove an entry when its reader is retired, retargeted or given a writer.
 *  - patron_partial_disavowal: sole trigger clause of csq_patron_recovery_offer (can never fire). The event is
 *    wired into patron_support_allowlist.json, save_migration.ts and the authored-default UI tests, so it was
 *    not retired with the data-only batch.
 *  - patron_arms_review_active, political_split_temporary_active_*: `flag_not_set` clauses of
 *    csq_patron_equipment_delivery_confirmed and csq_political_unity_audit. Vacuously true (never set); the
 *    events are live, so retiring them would change history. Dropping the clause is the neutral fix.
 */
const PENDING_SECOND_ORDER: readonly string[] = [
    'patron_partial_disavowal',
    'patron_arms_review_active',
    'political_split_temporary_active_RBiH',
    'political_split_temporary_active_RS',
    'political_split_temporary_active_HRHB',
];

interface FlagRead { flag: string; where: string }

function collect(node: unknown, where: string, reads: FlagRead[], writers: Set<string>): void {
    if (Array.isArray(node)) {
        node.forEach((item, i) => collect(item, `${where}[${i}]`, reads, writers));
        return;
    }
    if (!node || typeof node !== 'object') return;
    const obj = node as Record<string, unknown>;
    if (typeof obj.type === 'string' && obj.type.startsWith('flag_') && typeof obj.flag === 'string') {
        reads.push({ flag: obj.flag, where });
    }
    for (const [key, value] of Object.entries(obj)) {
        if (key === 'sets_flags') {
            if (value && typeof value === 'object') Object.keys(value as object).forEach((f) => writers.add(f));
            continue;
        }
        collect(value, `${where}.${key}`, reads, writers);
    }
}

function scanEvents(): { reads: FlagRead[]; writers: Set<string> } {
    const reads: FlagRead[] = [];
    const writers = new Set<string>();
    const files = fs.readdirSync(EVENT_DIR).filter((f) => f.endsWith('.json')).sort();
    for (const file of files) {
        const parsed = JSON.parse(fs.readFileSync(path.join(EVENT_DIR, file), 'utf8')) as unknown;
        const list = Array.isArray(parsed) ? parsed : ((parsed as { events?: unknown[] }).events ?? []);
        for (const ev of list) {
            const id = (ev as { id?: string } | null)?.id ?? '?';
            collect(ev, `${file}:${id}`, reads, writers);
        }
    }
    return { reads, writers };
}

describe('dead-flag freeze guard (rulings §62.2, §102)', () => {
    const { reads, writers } = scanEvents();
    const srcWritten = new Set(SRC_WRITERS.map((w) => w.key));
    const allowed = new Set([...ALLOWLIST.map((a) => a.flag), ...PENDING_SECOND_ORDER]);
    const written = (flag: string): boolean => writers.has(flag) || srcWritten.has(flag);

    it('finds the event flag reads it is meant to guard', () => {
        expect(reads.length).toBeGreaterThan(50);
        expect(writers.size).toBeGreaterThan(50);
    });

    it('every flag an event reads has a writer, or is on the ALLIANCE allowlist', () => {
        const offenders = reads
            .filter((r) => !written(r.flag) && !allowed.has(r.flag))
            .map((r) => `${r.flag}  <-  ${r.where}`);
        expect(
            offenders,
            'Rulings §62.2: an event may not read an event flag that nothing writes (its trigger can never be met). '
            + 'Give the flag a writer (event/option sets_flags or a reviewed src writer in SRC_WRITERS), retarget the '
            + 'reader to a live key, or retire the event. Dead reads:\n' + offenders.join('\n'),
        ).toEqual([]);
    });

    it('every allowlisted flag is still read and still has no writer, so the allowlist cannot go stale', () => {
        const readFlags = new Set(reads.map((r) => r.flag));
        for (const { flag } of ALLOWLIST) {
            expect(readFlags.has(flag), `${flag} is no longer read by any event: drop it from ALLOWLIST (rulings §62.2)`).toBe(true);
            expect(written(flag), `${flag} now has a writer: drop it from ALLOWLIST (rulings §62.2)`).toBe(false);
        }
        expect(ALLOWLIST.length).toBe(6);
    });

    it('every PENDING_SECOND_ORDER flag is still read and still has no writer (the list cannot go stale)', () => {
        const readFlags = new Set(reads.map((r) => r.flag));
        for (const flag of PENDING_SECOND_ORDER) {
            expect(readFlags.has(flag), `${flag} is no longer read: drop it from PENDING_SECOND_ORDER`).toBe(true);
            expect(written(flag), `${flag} now has a writer: drop it from PENDING_SECOND_ORDER`).toBe(false);
        }
    });

    it('every SRC_WRITERS entry still exists in its src file', () => {
        for (const w of SRC_WRITERS) {
            const text = fs.readFileSync(path.join(ROOT, w.file), 'utf8');
            expect(text.includes(w.needle ?? w.key), `${w.key} not found in ${w.file}: update SRC_WRITERS`).toBe(true);
        }
    });
});
