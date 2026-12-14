/**
 * MILITIA-CAS-OP-ATTRIBUTION (defect fix, built default OFF per §205.4).
 *
 * Defect. Under E1 (`RESERVE_CASUALTY_SHARE_BY_WEIGHT`, bot_constants.ts) the part of the
 * defender bill no off-cell reserve pays is booked to the cell's militia
 * (`defenderMilitiaRemainder` in attack_resolution_osid.ts) and is included in the battle
 * record's `defender_casualties`. Operation casualty attribution passed that whole total to
 * `sharesPreservingTotal`, which gives any gap over the brigade contributions to the lead
 * defender. So the primary defending brigade's operation was charged the militia's losses:
 * an inflated AAR `suffered` and `equipment_lost`, a worse exchange-ratio grade, and through
 * `applyOperationExperience` a worse officer competence/experience read in combat.
 *
 * Fix (ruled shape), behind `AWWV_MILITIA_CAS_OP_ATTRIBUTION`:
 * - the battle record carries the militia part as the optional `defender_militia_casualties`
 *   (written only while ON and only when > 0);
 * - the DEFENDER side's suffered attribution (and the per-brigade equipment-lost estimate
 *   built from it) uses `defender_casualties` minus that part, never below 0;
 * - the ATTACKER side is untouched: its `inflicted` stays the full `defender_casualties`.
 *
 * Default ON since §681 (built default OFF per §205.4). Env values (read per call; not saved in
 * state):
 * - unset, '', '1', 'true', 'on', 'yes' or any other value => ON;
 * - '0', 'false', 'off' or 'no' (case and whitespace ignored) => OFF (pre-fix, byte-identical).
 *
 * Measurement only: `AWWV_MILITIA_CAS_OP_ATTRIBUTION_TRACE=1` prints one `[MCA]` line to stdout
 * per battle whose militia part is > 0, in either mode. It never touches state: while OFF the
 * militia part is held in a module-level WeakMap keyed by the in-memory battle record, which
 * is never serialized.
 */

import type { AttackResolutionOsidReport } from './attack_resolution_types.js';

type BattleRecord = AttackResolutionOsidReport['battles'][number];

let _override: boolean | null = null;

const OFF_VALUES = new Set(['0', 'false', 'off', 'no']);

/** Parse an env value (default ON): only '0' / 'false' / 'off' / 'no' (case and whitespace ignored) are OFF. */
export function parseMilitiaCasOpAttributionEnv(raw: string | undefined): boolean {
    if (raw === undefined) return true;
    return !OFF_VALUES.has(raw.trim().toLowerCase());
}

export function isMilitiaCasOpAttributionEnabled(): boolean {
    if (_override !== null) return _override;
    const raw = typeof process === 'undefined' ? undefined : process.env.AWWV_MILITIA_CAS_OP_ATTRIBUTION;
    return parseMilitiaCasOpAttributionEnv(raw);
}

/** Test-only: force the flag on/off; `null` falls back to the env. */
export function setMilitiaCasOpAttributionOverride(value: boolean | null): void {
    _override = value;
}

/** Trace lines print in either mode when the trace env is exactly '1'. */
export function isMilitiaCasOpAttributionTraceEnabled(): boolean {
    return typeof process !== 'undefined' && process.env.AWWV_MILITIA_CAS_OP_ATTRIBUTION_TRACE === '1';
}

/**
 * Trace-only side channel: the militia part of a battle record while the flag is OFF (the
 * record then carries no field). Keyed by object identity; never serialized, never read by
 * the simulation.
 */
const _traceMilitiaPart = new WeakMap<object, number>();

/**
 * Battle-record fields to spread into the record literal. OFF, or a militia part of 0:
 * `{}` (no key, so the record is unchanged). ON with a positive part: the optional field.
 */
export function militiaCasualtyRecordFields(militiaPart: number): { defender_militia_casualties?: number } {
    if (!(militiaPart > 0) || !isMilitiaCasOpAttributionEnabled()) return {};
    return { defender_militia_casualties: militiaPart };
}

/** Trace only: remember the militia part of a record for the `[MCA]` line. No-op unless tracing. */
export function noteMilitiaPartForTrace(record: BattleRecord, militiaPart: number): void {
    if (!(militiaPart > 0) || !isMilitiaCasOpAttributionTraceEnabled()) return;
    _traceMilitiaPart.set(record, militiaPart);
}

/** The militia part the defender-side attribution excludes: the record field while ON, else 0. */
export function attributableMilitiaPart(record: BattleRecord): number {
    if (!isMilitiaCasOpAttributionEnabled()) return 0;
    return Math.max(0, record.defender_militia_casualties ?? 0);
}

/** The militia part for the trace line, in either mode. */
export function militiaPartForTrace(record: BattleRecord): number {
    return Math.max(0, record.defender_militia_casualties ?? _traceMilitiaPart.get(record) ?? 0);
}

/** One `[MCA]` line (stdout only). */
export function traceMilitiaCasOpAttribution(line: {
    turn: number;
    battle_id: string;
    target_osid: string;
    defender_faction: string;
    defender_casualties: number;
    militia_part: number;
    lead_brigade: string | null;
    op_id: string | null;
    charged: number;
}): void {
    const mode = isMilitiaCasOpAttributionEnabled() ? 'ON' : 'OFF';
    console.log(`[MCA] t=${line.turn} mode=${mode} battle=${line.battle_id} cell=${line.target_osid} `
        + `def=${line.defender_faction} def_cas=${line.defender_casualties} militia=${line.militia_part} `
        + `lead=${line.lead_brigade ?? 'none'} op=${line.op_id ?? 'none'} charged=${line.charged}`);
}
