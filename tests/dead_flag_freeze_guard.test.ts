/**
 * DEAD-FLAGS freeze guard (orchestrator rulings §62.2, §66, §102).
 *
 * An event whose trigger, option/response condition or pressure modifier reads an event flag that
 * nothing writes is a dead guard: it can never fire (or never apply), and a counterfactual that
 * "exists" but cannot fire misleads the reader of the catalog. The rule: every flag an event JSON
 * reads must have a writer, either an event/option `sets_flags` key or a reviewed non-test src
 * writer listed in SRC_WRITERS below. The ALLOWLIST is EMPTY since ALLIANCE-HOLDS-PREFIRE retired or
 * retargeted the last six dead alliance/winter reads (rulings §102 and its addendum).
 *
 * Src readers too (ALLIANCE §6 panel, red-team R4): a non-test src file that reads a literal event
 * flag (`flagOperand(state, '<flag>'`, `event_flags.<flag>`, `event_flags?.['<flag>']`) must read a
 * flag with a writer, except the pre-existing dormant reads in SRC_DORMANT_READS, which may only shrink.
 *
 * Data and text only: reads `data/scenarios/events/*.json` and the text of src files. No simulation
 * is run.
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
 * Empty: ALLIANCE-HOLDS-PREFIRE (rulings §102) retired or retargeted every read it owned. Nothing may be
 * added here: a new dead flag is retired or given a writer (rulings §62.2, §102).
 */
const ALLOWLIST: ReadonlyArray<{ flag: string; note: string }> = [];

/**
 * Pre-existing src reads of event flags that nothing writes, found when the src scan was added
 * (lane C s39, 2026-11-29) and sent to the register; they are outside ALLIANCE-HOLDS's scope. The
 * Wave 2/3 codex ghost predicates read observer flags whose observer lane never landed (dormant by
 * design, per dynamic_section_builder.ts); the patron_* cost-ledger data_sources lost their only
 * writers when DEAD-FLAGS (#918) retired never-firing events. This list may only shrink: a new dead
 * src read fails the test, and an entry that gains a writer or loses its reader must be removed.
 */
const SRC_DORMANT_READS: ReadonlyArray<{ flag: string; file: string }> = [
    { flag: 'ceasefire_held_through_turn', file: 'src/sim/codex/dynamic_section_builder.ts' },
    { flag: 'civilian_displacement_contained_through_turn', file: 'src/sim/codex/dynamic_section_builder.ts' },
    { flag: 'enclave_held_through_turn', file: 'src/sim/codex/dynamic_section_builder.ts' },
    { flag: 'mediator_trust_held_through_turn', file: 'src/sim/codex/dynamic_section_builder.ts' },
    { flag: 'negotiation_capital_recovered', file: 'src/sim/codex/dynamic_section_builder.ts' },
    { flag: 'rear_pocket_discipline_held_through_turn', file: 'src/sim/codex/dynamic_section_builder.ts' },
    { flag: 'vrs_quality_inverted', file: 'src/sim/codex/dynamic_section_builder.ts' },
    { flag: 'patron_arms_review_active', file: 'src/sim/endgame/cost_ledger_templates/index.ts' },
    { flag: 'patron_partial_disavowal', file: 'src/sim/endgame/cost_ledger_templates/index.ts' },
    { flag: 'patron_recovery_accepted', file: 'src/sim/endgame/cost_ledger_templates/index.ts' },
    { flag: 'patron_recovery_refused', file: 'src/sim/endgame/cost_ledger_templates/index.ts' },
    { flag: 'provide_promise_suspended', file: 'src/state/sarajevo_lifeline.ts' },
];

const SRC_READ_PATTERNS: ReadonlyArray<RegExp> = [
    /flagOperand\(\s*state,\s*'([A-Za-z0-9_]+)'/g,
    /event_flags(?:\?\.|\.)([A-Za-z_][A-Za-z0-9_]*)/g,
    /event_flags(?:\?\.)?\[\s*'([A-Za-z0-9_]+)'\s*\]/g,
];

function scanSrcReads(): Array<{ flag: string; file: string }> {
    const out: Array<{ flag: string; file: string }> = [];
    const walk = (dir: string): void => {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
            const full = path.join(dir, entry.name);
            if (entry.isDirectory()) { walk(full); continue; }
            if (!/\.(ts|tsx)$/.test(entry.name) || /\.test\./.test(entry.name)) continue;
            const text = fs.readFileSync(full, 'utf8');
            const file = path.relative(ROOT, full).split(path.sep).join('/');
            for (const re of SRC_READ_PATTERNS) {
                for (const m of text.matchAll(re)) out.push({ flag: m[1]!, file });
            }
        }
    };
    walk(path.join(ROOT, 'src'));
    return out;
}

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
    const allowed = new Set(ALLOWLIST.map((a) => a.flag));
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
        expect(ALLOWLIST.length).toBe(0);
    });

    it('ALLIANCE-HOLDS-PREFIRE emptied the allowlist: no event reads the six retired alliance/winter flags', () => {
        const retired = ['rbih_hrhb_war_active', 'alliance_low_water_mark_below_0_10', 'croat_bosniak_war_active',
            'winter_supply_attrition_active_RBiH', 'winter_supply_attrition_active_RS', 'winter_supply_attrition_active_HRHB'];
        const still = reads.filter((r) => retired.includes(r.flag)).map((r) => `${r.flag}  <-  ${r.where}`);
        expect(still, 'rulings §102: these reads were retired or retargeted to hvo_arbih_war_active').toEqual([]);
    });

    it('every src read of a literal event flag has a writer, or is a listed pre-existing dormant read (R4)', () => {
        const srcReads = scanSrcReads();
        expect(srcReads.length).toBeGreaterThan(20);
        const dormant = new Set(SRC_DORMANT_READS.map((d) => `${d.flag}@${d.file}`));
        const offenders = [...new Set(srcReads
            .filter((r) => !written(r.flag) && !dormant.has(`${r.flag}@${r.file}`))
            .map((r) => `${r.flag}  <-  ${r.file}`))].sort();
        expect(
            offenders,
            'ALLIANCE §6 panel R4: src reads an event flag that nothing writes (the reader can never see it set). '
            + 'Give it a writer, retarget the reader to a live key, or retire the reader. Dead src reads:\n' + offenders.join('\n'),
        ).toEqual([]);
        const present = new Set(srcReads.map((r) => `${r.flag}@${r.file}`));
        for (const d of SRC_DORMANT_READS) {
            expect(present.has(`${d.flag}@${d.file}`), `${d.flag} is no longer read in ${d.file}: drop it from SRC_DORMANT_READS`).toBe(true);
            expect(written(d.flag), `${d.flag} now has a writer: drop it from SRC_DORMANT_READS`).toBe(false);
        }
    });

    it('every SRC_WRITERS entry still exists in its src file', () => {
        for (const w of SRC_WRITERS) {
            const text = fs.readFileSync(path.join(ROOT, w.file), 'utf8');
            expect(text.includes(w.needle ?? w.key), `${w.key} not found in ${w.file}: update SRC_WRITERS`).toBe(true);
        }
    });
});
