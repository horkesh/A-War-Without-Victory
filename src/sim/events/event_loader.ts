/**
 * v0.4.1 Phase 3+4: Load historical event definitions from scenario JSON files.
 * Events are loaded from data/scenarios/events/ and filtered by scenario start week.
 * Deterministic: sorted by turn_min for stable evaluation order.
 */

import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { EventDefinition, EventResponseOption } from './event_types.js';
import {
    KNOWN_EVENT_CONDITION_TYPE_SET,
    KNOWN_EVENT_EFFECT_KIND_SET,
    VALID_EVENT_FACTION_SET,
} from './event_vocabulary.js';
import {
    ALL_BRANCH_TAGS,
    COMPOSITE_TAG_SET,
    isCampExposureFamily,
    isRing3SensitiveFamily,
} from './event_families.js';
import { DIMENSION_IDS } from './strategic_dimensions.js';
import { stableStringify } from '../../utils/stable_json.js';
import sourceTierContract from './source_tiers.json';
import patronSupportAllowlist from './patron_support_allowlist.json';
import { DAYTON_PLAN, PEACE_PLANS } from '../negotiation/peace_plan_data.js';
import { ANSWER_AHEAD_EVENT_IDS } from './answer_ahead_of_firing.js';
import { resolveEngineFlagRows } from '../early_war/alliance_onset_incidents.js';

/** §6 E4 round 3: plan ids a `peace_plan_response` condition may name. */
const KNOWN_PEACE_PLAN_IDS: ReadonlySet<string> = new Set<string>([...PEACE_PLANS.map((plan) => plan.id), DAYTON_PLAN.id]);

/**
 * Phase D Packet 44 — typed DimensionId vocabulary as a runtime Set. Mirrors
 * the `DimensionId` union in event_types.ts. Authoring shifts against an
 * unknown dimension is silently a DEAD write (apply_dimension_shifts.ts only
 * writes into `store[faction][dimension]` and skips when the dimension is not
 * present in the typed `DimensionStore`). Catching at load prevents the bug
 * class outright. */
const KNOWN_DIMENSION_ID_SET: ReadonlySet<string> = new Set<string>(DIMENSION_IDS);

function getModuleDir(): string {
    if (typeof __dirname === 'string') {
        return __dirname;
    }
    return dirname(fileURLToPath(import.meta.url));
}

const EVENTS_DIR = resolve(getModuleDir(), '../../../data/scenarios/events');

/** Event JSON file names in chronological order. Historical events first,
 *  then v0.9.0 Consequence System events (gated on ahistorical flags —
 *  calibration-safe by construction since they literally cannot fire on the
 *  historical path). */
export const EVENT_FILES = [
    'war_1992.json',
    // Jul–Sep 1992 HRHB (Herceg-Bosna / HVO) decision-event content. Separate
    // file (additive hook) so it does not collide with the RS-events lane that
    // edits war_1992.json in parallel. Loaded after war_1992.json so its
    // hrhb_political_goal-gated rows resolve in the same chronological band.
    // Calibration-inert: every historical-default option carries only
    // narrative / cost_ledger_annotation / read-model flags / political
    // dimension_shifts — no control/territory effect on the historical path.
    'war_1992_hrhb_summer.json',
    'war_1993.json',
    'war_1994.json',
    'war_1995.json',
    'consequences.json',
];

type JsonObject = Record<string, unknown>;

const VALID_CATEGORIES = new Set(['military', 'political', 'humanitarian', 'diplomatic', 'economic', 'command', 'territorial']);
const VALID_BOT_RESPONSE_LOGIC = new Set(['accept_first', 'reject_all', 'capital_based', 'capital_weighted', 'historical', 'personality_weighted', 'strategic_weighted']);
const VALID_FUTURE_CONSEQUENCE_TIMING = new Set(['immediate', 'next_turn', 'future', 'endgame']);
const VALID_FUTURE_CONSEQUENCE_CERTAINTY = new Set(['guaranteed', 'conditional', 'risk']);

/** Phase B Sub-slice B1 — `EventDefinition.source_tier` enum. */
const VALID_SOURCE_TIERS: ReadonlySet<string> = new Set(sourceTierContract.recognized);

/** Phase B Sub-slice B1 — `EventDefinition.emergence_class` enum. */
const VALID_EMERGENCE_CLASSES = new Set([
    'incident',
    'pressure',
    'threshold',
    'duration',
    'compound',
    'exogenous',
    'legacy_calendar_pending_conversion',
]);

/** Camp-exposure freeze: option set per R4 + H6 must be exactly these three. */
const CAMP_EXPOSURE_OPTION_IDS: readonly string[] = ['deny', 'obstruct', 'cooperate'];

/** Test plan gate 21 — rupture-foreclosure prohibition target ids.
 *  Per Canon Compliance Wave 2 review and Sensitive History Design Gate §1 #3
 *  ("no negotiable condemnation"), once a rupture is recorded it is permanent;
 *  no response option may foreclose it. Applies to EVERY catalog row. */
const RUPTURE_FORECLOSURE_FORBIDDEN_IDS: readonly string[] = [
    'srebrenica_falls_1995',
    'srebrenica_genocide_1995',
];

/**
 * Per Canon Compliance Wave 2 review: no row may foreclose
 * `srebrenica_falls_1995` or `srebrenica_genocide_1995` without explicit
 * user-level Sensitive History Design Gate §6 sign-off. The allowlist is
 * intentionally EMPTY in B1; add entries only with a citation block.
 *
 * Future Gate §6 sign-off candidates (B4 `accept_*`, X4 counterfactual A,
 * X5 D/E) go in as `${parent_event_id}#${response_option_id}` tuples with
 * a file-comment provenance line per entry (one line of citation per add).
 */
const SREBRENICA_FORECLOSURE_ALLOWLIST: ReadonlySet<string> = new Set<string>([
    // (empty in B1; do not add without explicit Gate §6 user sign-off + citation)
]);

/**
 * Phase B Sub-slice B1 — forbidden family slugs whose rows are categorically
 * rejected on load. Per Foundational packet `drina_cleansing_decision_1992`
 * ruling and the Stupčanica-95 "data-not-comment" lesson
 * (memory feedback_bot_pool_name_collision): canonical exclusions must be
 * enforced in data/loader code, never via author-side comments alone. The
 * loader treats any row carrying `family: 'rs_drina_campaign'` as a structural
 * canon violation regardless of intent.
 */
const FORBIDDEN_FAMILY_SLUGS: ReadonlySet<string> = new Set<string>([
    'rs_drina_campaign',
]);

/** Phase B Sub-slice B1 — packet §3.6 named-row carve-out for sensitive-act
 *  continuation. Only this event id may carry an option whose effects extend
 *  an in-state sensitive act (R12 maintain_hostages). */
const SENSITIVE_ACT_CONTINUATION_CARVE_OUTS: ReadonlySet<string> = new Set([
    'un_hostage_crisis_1995',
]);

/** Test plan gate 18 — §3.6 clause-overlap heuristic.
 *  Effect-kind `'doctrine_constraint'` or `'cost_ledger_annotation'` whose
 *  `sets_flags` key matches one of these patterns scales an existing
 *  sensitive-history act without authoring a new Ring-3 event. */
const CAMP_OPERATION_SCALING_FLAG_KEYS: readonly string[] = [
    'paramilitary_policy',
    'detention_camp_operation',
    'detention_camp_scale',
    'detention_operation',
];

function isObject(value: unknown): value is JsonObject {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
    return typeof value === 'string' && value.trim().length > 0;
}

function hasOwn(obj: JsonObject, key: string): boolean {
    return Object.prototype.hasOwnProperty.call(obj, key);
}

function failRow(filename: string, rowIndex: number, message: string): never {
    throw new Error(`Invalid event row in ${filename}[${rowIndex}]: ${message}`);
}

function strictCompare(a: string, b: string): number {
    if (a < b) return -1;
    if (a > b) return 1;
    return 0;
}

function validateKindedObject(value: unknown, path: string, filename: string, rowIndex: number): void {
    if (!isObject(value)) {
        failRow(filename, rowIndex, `${path} must be a non-null object`);
    }
    if (!isNonEmptyString(value.kind)) {
        failRow(filename, rowIndex, `${path}.kind must be a non-empty string`);
    }
    if (value.kind === 'patron_pressure') {
        // §6 E4 (rule d): the kind was renamed; its sign is now SUPPORT (positive = backing rises).
        failRow(filename, rowIndex, `${path}.kind 'patron_pressure' was renamed to 'patron_support' (§6 E4; positive = the patron's backing rises)`);
    }
    if (!KNOWN_EVENT_EFFECT_KIND_SET.has(value.kind)) {
        failRow(filename, rowIndex, `${path}.kind must be a known event effect kind: ${value.kind}`);
    }
    if (value.kind === 'alliance_tension_release') {
        // O1 (audit 14): share in (0, 1], max finite > 0.
        const share = value.share;
        const max = value.max;
        if (typeof share !== 'number' || !Number.isFinite(share) || share <= 0 || share > 1) {
            failRow(filename, rowIndex, `${path}.share must be a number in (0, 1]: ${String(share)}`);
        }
        if (typeof max !== 'number' || !Number.isFinite(max) || max <= 0) {
            failRow(filename, rowIndex, `${path}.max must be a finite number > 0: ${String(max)}`);
        }
    }
    if (value.kind === 'alliance_tension_ease') {
        // O2 (audit 14): amount finite > 0.
        const amount = value.amount;
        if (typeof amount !== 'number' || !Number.isFinite(amount) || amount <= 0) {
            failRow(filename, rowIndex, `${path}.amount must be a finite number > 0: ${String(amount)}`);
        }
    }
}

function validateKindedArray(value: unknown, path: string, filename: string, rowIndex: number): void {
    if (!Array.isArray(value)) {
        failRow(filename, rowIndex, `${path} must be an array when present`);
    }

    value.forEach((entry, entryIndex) => {
        validateKindedObject(entry, `${path}[${entryIndex}]`, filename, rowIndex);
    });
}

function validateStringArray(value: unknown, path: string, filename: string, rowIndex: number): void {
    if (!Array.isArray(value) || !value.every((entry) => typeof entry === 'string')) {
        failRow(filename, rowIndex, `${path} must be a string array when present`);
    }
}

function validateFutureConsequences(value: unknown, path: string, filename: string, rowIndex: number): void {
    if (!Array.isArray(value)) {
        failRow(filename, rowIndex, `${path} must be an array when present`);
    }

    value.forEach((entry, entryIndex) => {
        const consequencePath = `${path}[${entryIndex}]`;
        if (!isObject(entry)) {
            failRow(filename, rowIndex, `${consequencePath} must be a non-null object`);
        }
        if (!isNonEmptyString(entry.id)) {
            failRow(filename, rowIndex, `${consequencePath}.id must be a non-empty string`);
        }
        if (!isNonEmptyString(entry.label)) {
            failRow(filename, rowIndex, `${consequencePath}.label must be a non-empty string`);
        }
        if (!isNonEmptyString(entry.explanation)) {
            failRow(filename, rowIndex, `${consequencePath}.explanation must be a non-empty string`);
        }
        if (!isNonEmptyString(entry.timing) || !VALID_FUTURE_CONSEQUENCE_TIMING.has(entry.timing)) {
            failRow(filename, rowIndex, `${consequencePath}.timing must be one of immediate, next_turn, future, endgame`);
        }
        if (!isNonEmptyString(entry.certainty) || !VALID_FUTURE_CONSEQUENCE_CERTAINTY.has(entry.certainty)) {
            failRow(filename, rowIndex, `${consequencePath}.certainty must be one of guaranteed, conditional, risk`);
        }
        for (const key of ['opens_events', 'closes_events', 'opens_flags', 'closes_flags', 'material_effect_refs']) {
            if (hasOwn(entry, key)) {
                validateStringArray(entry[key], `${consequencePath}.${key}`, filename, rowIndex);
            }
        }
    });
}

function validateResponseOptions(value: unknown, filename: string, rowIndex: number): void {
    if (!Array.isArray(value)) {
        failRow(filename, rowIndex, 'response_options must be an array when present');
    }

    const optionIds = new Set<string>();
    value.forEach((option, optionIndex) => {
        const path = `response_options[${optionIndex}]`;
        if (!isObject(option)) {
            failRow(filename, rowIndex, `${path} must be a non-null object`);
        }
        if (!isNonEmptyString(option.id)) {
            failRow(filename, rowIndex, `${path}.id must be a non-empty string`);
        }
        if (!isNonEmptyString(option.label)) {
            failRow(filename, rowIndex, `${path}.label must be a non-empty string`);
        }
        if (optionIds.has(option.id)) {
            failRow(filename, rowIndex, `${path}.id must be unique within response_options: ${option.id}`);
        }
        optionIds.add(option.id);
        if (hasOwn(option, 'effect')) {
            validateKindedObject(option.effect, `${path}.effect`, filename, rowIndex);
        }
        if (hasOwn(option, 'effects')) {
            validateKindedArray(option.effects, `${path}.effects`, filename, rowIndex);
        }
        if (hasOwn(option, 'future_consequences')) {
            validateFutureConsequences(option.future_consequences, `${path}.future_consequences`, filename, rowIndex);
        }
        // Phase B Sub-slice B1 — schema-only validation for new runtime-causality fields.
        if (hasOwn(option, 'branch_tag')) {
            if (!isNonEmptyString(option.branch_tag)) {
                failRow(filename, rowIndex, `${path}.branch_tag must be a non-empty string when present`);
            }
            if (!ALL_BRANCH_TAGS.has(option.branch_tag)) {
                failRow(filename, rowIndex, `${path}.branch_tag must be a known branch tag in event_families.ts: ${option.branch_tag}`);
            }
        }
        if (hasOwn(option, 'enables_events_runtime')) {
            validateStringArray(option.enables_events_runtime, `${path}.enables_events_runtime`, filename, rowIndex);
        }
        if (hasOwn(option, 'closes_events_runtime')) {
            validateStringArray(option.closes_events_runtime, `${path}.closes_events_runtime`, filename, rowIndex);
        }
        // Disjointness: an option cannot have the same id in both arrays.
        const enables = Array.isArray(option.enables_events_runtime) ? (option.enables_events_runtime as string[]) : [];
        const closes = Array.isArray(option.closes_events_runtime) ? (option.closes_events_runtime as string[]) : [];
        if (enables.length > 0 && closes.length > 0) {
            const enablesSet = new Set(enables);
            const overlap: string[] = [];
            for (const id of closes) {
                if (enablesSet.has(id)) overlap.push(id);
            }
            if (overlap.length > 0) {
                overlap.sort(strictCompare);
                failRow(
                    filename,
                    rowIndex,
                    `${path}.enables_events_runtime and closes_events_runtime must be disjoint: ${overlap.join(', ')}`,
                );
            }
        }
        // Alignment: every id in enables_events_runtime must also appear in some
        //   future_consequences[*].opens_events on the same option. Symmetric for closes.
        const fcs = Array.isArray(option.future_consequences) ? option.future_consequences : [];
        const fcOpens = new Set<string>();
        const fcCloses = new Set<string>();
        for (const fc of fcs) {
            if (!isObject(fc)) continue;
            if (Array.isArray(fc.opens_events)) {
                for (const id of fc.opens_events) {
                    if (typeof id === 'string') fcOpens.add(id);
                }
            }
            if (Array.isArray(fc.closes_events)) {
                for (const id of fc.closes_events) {
                    if (typeof id === 'string') fcCloses.add(id);
                }
            }
        }
        const enablesUnaligned: string[] = [];
        for (const id of enables) {
            if (!fcOpens.has(id)) enablesUnaligned.push(id);
        }
        if (enablesUnaligned.length > 0) {
            enablesUnaligned.sort(strictCompare);
            failRow(
                filename,
                rowIndex,
                `${path}.enables_events_runtime ids must each appear in some future_consequences[*].opens_events on the same option: ${enablesUnaligned.join(', ')}`,
            );
        }
        const closesUnaligned: string[] = [];
        for (const id of closes) {
            if (!fcCloses.has(id)) closesUnaligned.push(id);
        }
        if (closesUnaligned.length > 0) {
            closesUnaligned.sort(strictCompare);
            failRow(
                filename,
                rowIndex,
                `${path}.closes_events_runtime ids must each appear in some future_consequences[*].closes_events on the same option: ${closesUnaligned.join(', ')}`,
            );
        }
    });
}

function validateCondition(value: unknown, path: string, filename: string, rowIndex: number): void {
    if (!isObject(value)) {
        failRow(filename, rowIndex, `${path} must be a non-null object`);
    }
    if (!isNonEmptyString(value.type)) {
        failRow(filename, rowIndex, `${path}.type must be a non-empty string`);
    }
    if (value.type === 'corridor_severed') {
        // evaluateCondition has `default: return true` for unknown types, so a retired type must be refused here.
        failRow(
            filename,
            rowIndex,
            `${path}.type must be a known event condition type: corridor_severed is retired (2026-11-18): its BFS ran over settlement edges but compared OSID ids, so it could never evaluate an OSID pair`,
        );
    }
    if (!KNOWN_EVENT_CONDITION_TYPE_SET.has(value.type)) {
        failRow(filename, rowIndex, `${path}.type must be a known event condition type: ${value.type}`);
    }
    if (value.type === 'alliance_tension_above') {
        const v = value.value;
        if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) {
            failRow(filename, rowIndex, `${path}.value must be a finite number >= 0: ${String(v)}`);
        }
    }
    if (value.type === 'operation_attacked') {
        if (!isNonEmptyString(value.operation_name_pattern)) {
            failRow(filename, rowIndex, `${path}.operation_name_pattern must be a non-empty string`);
        }
        if (hasOwn(value, 'min_attacks')
            && !(Number.isInteger(value.min_attacks) && (value.min_attacks as number) >= 1)) {
            failRow(filename, rowIndex, `${path}.min_attacks must be an integer >= 1 when present`);
        }
    }
    if (value.type === 'peace_plan_response') {
        // §6 E4 round 3 (Q3): reads the resolved plan record.
        if (!isNonEmptyString(value.plan_id) || !KNOWN_PEACE_PLAN_IDS.has(value.plan_id)) {
            failRow(filename, rowIndex, `${path}.plan_id must be a known peace plan id (${[...KNOWN_PEACE_PLAN_IDS].sort(strictCompare).join(', ')}): ${String(value.plan_id)}`);
        }
        if (!isNonEmptyString(value.faction) || !VALID_EVENT_FACTION_SET.has(value.faction)) {
            failRow(filename, rowIndex, `${path}.faction must be one of RBiH, RS, HRHB: ${String(value.faction)}`);
        }
        if (value.response !== 'accepted' && value.response !== 'rejected') {
            failRow(filename, rowIndex, `${path}.response must be 'accepted' or 'rejected': ${String(value.response)}`);
        }
    }

    if (hasOwn(value, 'conditions')) {
        if (!Array.isArray(value.conditions)) {
            failRow(filename, rowIndex, `${path}.conditions must be an array when present`);
        }
        value.conditions.forEach((entry, entryIndex) => {
            validateCondition(entry, `${path}.conditions[${entryIndex}]`, filename, rowIndex);
        });
    }
    if (hasOwn(value, 'condition')) {
        validateCondition(value.condition, `${path}.condition`, filename, rowIndex);
    }
}

function validatePressure(value: unknown, filename: string, rowIndex: number): void {
    if (!isObject(value)) {
        failRow(filename, rowIndex, 'pressure must be a non-null object when present');
    }
    if (!hasOwn(value, 'modifiers')) return;
    if (!Array.isArray(value.modifiers)) {
        failRow(filename, rowIndex, 'pressure.modifiers must be an array when present');
    }
    value.modifiers.forEach((modifier, modifierIndex) => {
        const path = `pressure.modifiers[${modifierIndex}]`;
        if (!isObject(modifier)) {
            failRow(filename, rowIndex, `${path} must be a non-null object`);
        }
        if (hasOwn(modifier, 'condition')) {
            validateCondition(modifier.condition, `${path}.condition`, filename, rowIndex);
        }
    });
}

function validateActionCadence(value: unknown, filename: string, rowIndex: number): void {
    if (!isObject(value)) {
        failRow(filename, rowIndex, 'action_cadence must be a non-null object when present');
    }
    // Renewable gestures (Fable consult 1 appendix D, 2026-11-15): max_fires is optional. Without
    // it the action is limited by its cooldown alone, which must then be positive.
    const hasMaxFires = value.max_fires !== undefined;
    if (hasMaxFires && (!Number.isInteger(value.max_fires) || (value.max_fires as number) <= 0)) {
        failRow(filename, rowIndex, 'action_cadence.max_fires must be a positive integer when present');
    }
    if (!Number.isInteger(value.cooldown_turns) || (value.cooldown_turns as number) < 0) {
        failRow(filename, rowIndex, 'action_cadence.cooldown_turns must be a non-negative integer');
    }
    if (!hasMaxFires && !((value.cooldown_turns as number) > 0)) {
        failRow(filename, rowIndex, 'action_cadence without max_fires needs a positive cooldown_turns');
    }
    if (!['static', 'escalating', 'deteriorating'].includes(String(value.escalation))) {
        failRow(filename, rowIndex, 'action_cadence.escalation must be one of static, escalating, deteriorating');
    }
}

function validateOptionalFiniteNumber(value: unknown, path: string, filename: string, rowIndex: number): void {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
        failRow(filename, rowIndex, `${path} must be a finite number when present`);
    }
}

function validateOptionalBoolean(value: unknown, path: string, filename: string, rowIndex: number): void {
    if (typeof value !== 'boolean') {
        failRow(filename, rowIndex, `${path} must be a boolean when present`);
    }
}

function validateEventRow(row: unknown, filename: string, rowIndex: number): void {
    if (!isObject(row)) {
        failRow(filename, rowIndex, 'row must be a non-null object');
    }
    if (!isNonEmptyString(row.id)) {
        failRow(filename, rowIndex, 'id must be a non-empty string');
    }
    if (hasOwn(row, 'category') && (!isNonEmptyString(row.category) || !VALID_CATEGORIES.has(row.category))) {
        failRow(filename, rowIndex, `category must be a known event category when present: ${String(row.category)}`);
    }
    if (hasOwn(row, 'bot_response_logic') && (!isNonEmptyString(row.bot_response_logic) || !VALID_BOT_RESPONSE_LOGIC.has(row.bot_response_logic))) {
        failRow(filename, rowIndex, `bot_response_logic must be a known response logic when present: ${String(row.bot_response_logic)}`);
    }
    if (hasOwn(row, 'probability')) {
        validateOptionalFiniteNumber(row.probability, 'probability', filename, rowIndex);
        if ((row.probability as number) < 0 || (row.probability as number) > 1) {
            failRow(filename, rowIndex, 'probability must be between 0 and 1 when present');
        }
    }
    if (hasOwn(row, 'audience')) {
        const audience = row.audience;
        const valid = audience === 'all'
            || (Array.isArray(audience) && audience.length > 0
                && audience.every((faction) => faction === 'RBiH' || faction === 'RS' || faction === 'HRHB')
                && new Set(audience).size === audience.length);
        if (!valid) {
            failRow(filename, rowIndex, `audience must be "all" or a non-empty list of distinct factions (RBiH, RS, HRHB) when present: ${JSON.stringify(audience)}`);
        }
    }
    if (hasOwn(row, 'once')) {
        validateOptionalBoolean(row.once, 'once', filename, rowIndex);
    }
    if (hasOwn(row, 'same_turn_requires_events')) {
        validateOptionalBoolean(row.same_turn_requires_events, 'same_turn_requires_events', filename, rowIndex);
    }
    if (row.once === true && hasOwn(row, 'recurrence')) {
        failRow(filename, rowIndex, 'once and recurrence cannot both be set');
    }
    if (hasOwn(row, 'action_cadence')) {
        validateActionCadence(row.action_cadence, filename, rowIndex);
    }
    if (hasOwn(row, 'requires_player_response')) {
        validateOptionalBoolean(row.requires_player_response, 'requires_player_response', filename, rowIndex);
    }
    if (hasOwn(row, 'authored_by_choice')) {
        validateOptionalBoolean(row.authored_by_choice, 'authored_by_choice', filename, rowIndex);
    }
    // Optional documentary-realism illustration key (EventModal renders it when an
    // asset resolves; absent → text-only). Validated as a non-empty string only —
    // the asset itself need not exist on disk yet (the UI degrades gracefully).
    if (hasOwn(row, 'image') && !isNonEmptyString(row.image)) {
        failRow(filename, rowIndex, 'image must be a non-empty string when present');
    }
    if (!isObject(row.trigger)) {
        failRow(filename, rowIndex, 'trigger must be a non-null object');
    }

    if (hasOwn(row.trigger, 'turn_min') && (typeof row.trigger.turn_min !== 'number' || !Number.isFinite(row.trigger.turn_min))) {
        failRow(filename, rowIndex, 'trigger.turn_min must be a finite number when present');
    }
    if (hasOwn(row.trigger, 'turn_max') && (typeof row.trigger.turn_max !== 'number' || !Number.isFinite(row.trigger.turn_max))) {
        failRow(filename, rowIndex, 'trigger.turn_max must be a finite number when present');
    }
    if (
        typeof row.trigger.turn_min === 'number' &&
        typeof row.trigger.turn_max === 'number' &&
        row.trigger.turn_min > row.trigger.turn_max
    ) {
        failRow(filename, rowIndex, 'trigger.turn_min must be less than or equal to trigger.turn_max');
    }
    if (hasOwn(row.trigger, 'phase') && row.trigger.phase !== 'war') {
        failRow(filename, rowIndex, 'trigger.phase must be "war" when present');
    }
    if (hasOwn(row.trigger, 'requires_events')) {
        const requiresEvents = row.trigger.requires_events;
        if (!Array.isArray(requiresEvents) || !requiresEvents.every((id) => typeof id === 'string')) {
            failRow(filename, rowIndex, 'trigger.requires_events must be a string array when present');
        }
    }
    if (row.same_turn_requires_events === true) {
        if (row.once !== true) {
            failRow(filename, rowIndex, 'same_turn_requires_events requires once:true');
        }
        if (!Array.isArray(row.trigger.requires_events) || row.trigger.requires_events.length === 0) {
            failRow(filename, rowIndex, 'same_turn_requires_events requires non-empty trigger.requires_events');
        }
        if (hasOwn(row, 'pressure')) {
            failRow(filename, rowIndex, 'same_turn_requires_events must not define pressure');
        }
        if (hasOwn(row, 'response_options')) {
            failRow(filename, rowIndex, 'same_turn_requires_events must not define response_options');
        }
    }
    if (hasOwn(row, 'enables_events')) {
        const enablesEvents = row.enables_events;
        if (!Array.isArray(enablesEvents) || !enablesEvents.every((id) => typeof id === 'string')) {
            failRow(filename, rowIndex, 'enables_events must be a string array when present');
        }
    }
    if (hasOwn(row, 'auto_resolve_turns')) {
        failRow(filename, rowIndex, 'auto_resolve_turns is retired (2026-11-17): the engine never auto-resolves an unanswered decision after N turns');
    }
    if (hasOwn(row.trigger, 'condition')) {
        validateCondition(row.trigger.condition, 'trigger.condition', filename, rowIndex);
    }

    validateKindedObject(row.effect, 'effect', filename, rowIndex);
    if (hasOwn(row, 'effects')) {
        validateKindedArray(row.effects, 'effects', filename, rowIndex);
    }
    if (hasOwn(row, 'response_options')) {
        validateResponseOptions(row.response_options, filename, rowIndex);
    }
    if (row.requires_player_response === true) {
        if (!isNonEmptyString(row.responding_faction)) {
            failRow(filename, rowIndex, 'responding_faction must be a non-empty string for required-response events');
        }
        if (!VALID_EVENT_FACTION_SET.has(row.responding_faction)) {
            failRow(filename, rowIndex, `responding_faction must be a valid event faction: ${row.responding_faction}`);
        }
    }
    if (hasOwn(row, 'responding_faction') && isNonEmptyString(row.responding_faction) && !VALID_EVENT_FACTION_SET.has(row.responding_faction)) {
        failRow(filename, rowIndex, `responding_faction must be a valid event faction: ${row.responding_faction}`);
    }
    if (hasOwn(row, 'historical_default_response_id') && isNonEmptyString(row.historical_default_response_id)) {
        const options = Array.isArray(row.response_options) ? row.response_options.filter(isObject) : [];
        const optionIds = new Set(options.map((option) => option.id).filter((id): id is string => typeof id === 'string'));
        if (!optionIds.has(row.historical_default_response_id)) {
            failRow(filename, rowIndex, `historical_default_response_id must match a response option id: ${row.historical_default_response_id}`);
        }
    }
    if (hasOwn(row, 'staff_recommended_response_id') && isNonEmptyString(row.staff_recommended_response_id)) {
        const options = Array.isArray(row.response_options) ? row.response_options.filter(isObject) : [];
        const optionIds = new Set(options.map((option) => option.id).filter((id): id is string => typeof id === 'string'));
        if (!optionIds.has(row.staff_recommended_response_id)) {
            failRow(filename, rowIndex, `staff_recommended_response_id must match a response option id: ${row.staff_recommended_response_id}`);
        }
    }
    if (hasOwn(row, 'pressure')) {
        validatePressure(row.pressure, filename, rowIndex);
    }
    // ─── Phase B Sub-slice B1 schema-only fields. ─────────────────────────
    if (hasOwn(row, 'requires_enabled')) {
        validateOptionalBoolean(row.requires_enabled, 'requires_enabled', filename, rowIndex);
    }
    if (hasOwn(row, 'family')) {
        if (!isNonEmptyString(row.family)) {
            failRow(filename, rowIndex, 'family must be a non-empty string when present');
        }
    }
    if (hasOwn(row, 'source_tier')) {
        if (!isNonEmptyString(row.source_tier) || !VALID_SOURCE_TIERS.has(row.source_tier)) {
            failRow(filename, rowIndex, `source_tier must be a known source tier when present: ${String(row.source_tier)}`);
        }
    }
    if (hasOwn(row, 'emergence_class')) {
        if (!isNonEmptyString(row.emergence_class) || !VALID_EMERGENCE_CLASSES.has(row.emergence_class)) {
            failRow(filename, rowIndex, `emergence_class must be a known emergence class when present: ${String(row.emergence_class)}`);
        }
    }
    // Composite-tag forbids meta-flag writer (test plan gate 10).
    if (hasOwn(row, 'sets_flags') && isObject(row.sets_flags)) {
        for (const key of Object.keys(row.sets_flags).sort(strictCompare)) {
            if (COMPOSITE_TAG_SET.has(key)) {
                failRow(
                    filename,
                    rowIndex,
                    `sets_flags must not write composite tag keys (compose via and/or trigger conditions instead): ${key}`,
                );
            }
        }
    }
    if (Array.isArray(row.response_options)) {
        for (let optionIndex = 0; optionIndex < row.response_options.length; optionIndex++) {
            const option = row.response_options[optionIndex];
            if (!isObject(option)) continue;
            if (!hasOwn(option, 'sets_flags') || !isObject(option.sets_flags)) continue;
            for (const key of Object.keys(option.sets_flags).sort(strictCompare)) {
                if (COMPOSITE_TAG_SET.has(key)) {
                    failRow(
                        filename,
                        rowIndex,
                        `response_options[${optionIndex}].sets_flags must not write composite tag keys (compose via and/or trigger conditions instead): ${key}`,
                    );
                }
            }
        }
    }
    // Camp-exposure option-set freeze (test plan gate 2).
    const familySlug = isNonEmptyString(row.family) ? row.family : undefined;
    const isCampExposureRow =
        row.id === 'concentration_camps_revealed_1992' ||
        isCampExposureFamily(familySlug) ||
        (isNonEmptyString(row.id) && row.id.startsWith('hvo_detention_camps_'));
    if (isCampExposureRow && Array.isArray(row.response_options) && row.response_options.length > 0) {
        const actualIds: string[] = [];
        for (const option of row.response_options) {
            if (isObject(option) && isNonEmptyString(option.id)) {
                actualIds.push(option.id);
            }
        }
        const actualSorted = [...actualIds].sort(strictCompare);
        const expectedSorted = [...CAMP_EXPOSURE_OPTION_IDS].sort(strictCompare);
        const sameLength = actualSorted.length === expectedSorted.length;
        const sameContents = sameLength && actualSorted.every((id, i) => id === expectedSorted[i]);
        if (!sameContents) {
            failRow(
                filename,
                rowIndex,
                `camp-exposure event ${String(row.id)} must use option set [deny, obstruct, cooperate] exactly; got [${actualSorted.join(', ')}]`,
            );
        }
    }
    // Staff-recommendation runtime-causality rejection (test plan gate 15).
    // A response option that carries runtime-causality arrays cannot belong to
    // a row whose modal-ready path is staff_recommended_response_id without
    // also having a historical_default_response_id.
    if (
        isNonEmptyString(row.staff_recommended_response_id) &&
        !isNonEmptyString(row.historical_default_response_id) &&
        Array.isArray(row.response_options)
    ) {
        for (let optionIndex = 0; optionIndex < row.response_options.length; optionIndex++) {
            const option = row.response_options[optionIndex];
            if (!isObject(option)) continue;
            const hasEnables = Array.isArray(option.enables_events_runtime) && option.enables_events_runtime.length > 0;
            const hasCloses = Array.isArray(option.closes_events_runtime) && option.closes_events_runtime.length > 0;
            if (hasEnables || hasCloses) {
                failRow(
                    filename,
                    rowIndex,
                    `response_options[${optionIndex}] on a staff-recommendation row must not carry enables_events_runtime or closes_events_runtime`,
                );
            }
        }
    }
    // §3.6 clause-overlap rejection (test plan gate 18) — heuristic detection
    // of an option whose effects scale an existing sensitive-history act.
    // Camp-exposure carve-out: the R4/H6 rows themselves are PERMITTED to
    // carry response-level paramilitary_policy effects because they ARE the
    // authored Ring-3 surfaces. Other rows that author the same flag keys are
    // assumed to be scaling continuation without authoring a new Ring-3 event.
    const isCarveOutId =
        SENSITIVE_ACT_CONTINUATION_CARVE_OUTS.has(String(row.id)) ||
        isCampExposureRow;
    if (!isCarveOutId && Array.isArray(row.response_options)) {
        for (let optionIndex = 0; optionIndex < row.response_options.length; optionIndex++) {
            const option = row.response_options[optionIndex];
            if (!isObject(option)) continue;
            if (isObject(option.sets_flags)) {
                for (const key of Object.keys(option.sets_flags).sort(strictCompare)) {
                    if (CAMP_OPERATION_SCALING_FLAG_KEYS.includes(key)) {
                        failRow(
                            filename,
                            rowIndex,
                            `response_options[${optionIndex}].sets_flags writes sensitive-history scaling key '${key}' outside the camp-exposure carve-out; author a new Ring-3 event instead`,
                        );
                    }
                }
            }
        }
    }
}

function validateEventRows(rows: unknown[], filename: string): void {
    rows.forEach((row, rowIndex) => validateEventRow(row, filename, rowIndex));
}

function validateUniqueEventIds(rows: EventDefinition[]): void {
    const byId = new Map<string, number>();
    for (const row of rows) {
        byId.set(row.id, (byId.get(row.id) ?? 0) + 1);
    }
    const duplicates = [...byId.entries()]
        .filter(([, count]) => count > 1)
        .map(([id]) => id)
        .sort(strictCompare);
    if (duplicates.length > 0) {
        throw new Error(`Duplicate event id(s) in required event catalog: ${duplicates.join(', ')}`);
    }
}

function collectConditionEventRefs(condition: unknown): string[] {
    if (!isObject(condition)) return [];
    const refs: string[] = [];
    if (
        (condition.type === 'week_since_event' || condition.type === 'event_fire_count') &&
        isNonEmptyString(condition.event_id)
    ) {
        refs.push(condition.event_id);
    }
    if (Array.isArray(condition.conditions)) {
        for (const entry of condition.conditions) refs.push(...collectConditionEventRefs(entry));
    }
    refs.push(...collectConditionEventRefs(condition.condition));
    return refs;
}

function collectFutureConsequenceEventRefs(row: EventDefinition): string[] {
    const refs: string[] = [];
    for (const option of row.response_options ?? []) {
        for (const consequence of option.future_consequences ?? []) {
            refs.push(...(consequence.opens_events ?? []), ...(consequence.closes_events ?? []));
        }
    }
    return refs;
}

function collectResponseOptionRuntimeRefs(row: EventDefinition): string[] {
    const refs: string[] = [];
    for (const option of row.response_options ?? []) {
        if (Array.isArray(option.enables_events_runtime)) {
            refs.push(...option.enables_events_runtime);
        }
        if (Array.isArray(option.closes_events_runtime)) {
            refs.push(...option.closes_events_runtime);
        }
    }
    return refs;
}

function collectEventRefs(row: EventDefinition): string[] {
    const refs = [...(row.trigger.requires_events ?? []), ...(row.enables_events ?? [])];
    refs.push(...collectConditionEventRefs(row.trigger.condition));
    refs.push(...collectFutureConsequenceEventRefs(row));
    // Phase B Sub-slice B1 — runtime-causality arrays use the same dangling-ref pass.
    refs.push(...collectResponseOptionRuntimeRefs(row));
    const pressure = (row as EventDefinition & { pressure?: unknown }).pressure;
    if (isObject(pressure) && Array.isArray(pressure.modifiers)) {
        for (const modifier of pressure.modifiers) {
            if (isObject(modifier)) refs.push(...collectConditionEventRefs(modifier.condition));
        }
    }
    return refs;
}

function validateEventReferences(rows: EventDefinition[]): void {
    const ids = new Set(rows.map((row) => row.id));
    const missing = rows.flatMap((row) =>
        collectEventRefs(row)
            .filter((id) => !ids.has(id))
            .map((id) => `${row.id}->${id}`),
    ).sort(strictCompare);
    if (missing.length > 0) {
        throw new Error(`Unknown event reference(s) in required event catalog: ${missing.join(', ')}`);
    }
}

/**
 * Reject prerequisite windows that cannot observe a receipt under the event
 * evaluator's turn ordering. Ordinary prerequisite rows can first observe an
 * event on the turn after that event's earliest possible turn. The bounded
 * `same_turn_requires_events` opt-in is the sole exception when both windows
 * meet on that turn.
 *
 * This is intentionally an earliest-bound proof only. Wider overlapping
 * windows remain valid because their conditions may allow the prerequisite to
 * fire early enough; the loader must not guess at runtime condition outcomes.
 */
function validateImpossiblePrerequisiteWindows(rows: EventDefinition[]): void {
    const byId = new Map(rows.map((row) => [row.id, row]));
    const impossible: string[] = [];

    for (const row of rows) {
        const dependentMax = row.trigger.turn_max;
        if (typeof dependentMax !== 'number' || !Number.isFinite(dependentMax)) continue;

        for (const prerequisiteId of row.trigger.requires_events ?? []) {
            const prerequisiteMin = byId.get(prerequisiteId)?.trigger.turn_min;
            if (typeof prerequisiteMin !== 'number' || !Number.isFinite(prerequisiteMin)) continue;

            const closesBeforePrerequisite = dependentMax < prerequisiteMin;
            const closesOnPrerequisite = dependentMax === prerequisiteMin;
            if (
                closesBeforePrerequisite ||
                (closesOnPrerequisite && row.same_turn_requires_events !== true)
            ) {
                impossible.push(`${row.id}->${prerequisiteId}`);
            }
        }
    }

    if (impossible.length > 0) {
        impossible.sort(strictCompare);
        throw new Error(
            `Impossible prerequisite window(s) in required event catalog: ${impossible.join(', ')}`,
        );
    }
}

/** The two parties of the one alliance the event layer can move. `alliance_change` and
 *  `alliance_lock` act only on the RBiH-HRHB alliance (event_types.ts, EventEffectAllianceChange
 *  and EventEffectAllianceLock; applyAllianceChange / applyAllianceLock take no faction). */
const ALLIANCE_PARTIES: ReadonlySet<string> = new Set(['RBiH', 'HRHB']);
const ALLIANCE_EFFECT_KINDS: ReadonlySet<string> = new Set(['alliance_change', 'alliance_lock', 'alliance_tension_release', 'alliance_tension_ease']);

/**
 * Closed allowlist for `validateAllianceEffectParties`: three authored RS choice options whose
 * RBiH-HRHB alliance effect is deliberate copy, held for the §6 card batch (one of them,
 * propose_trilateral, says the alliance "frays" while its effect raises it). Entries are
 * `event_id#option_id`. The list may only shrink: tests/event_alliance_effect_parties.test.ts
 * fails when an entry no longer matches a non-party alliance effect in the shipped catalog.
 */
export const NON_PARTY_ALLIANCE_EFFECT_ALLOWLIST: ReadonlySet<string> = new Set([
    'rs_autonomy_path_decision_1993#accept_federation_status',
    'rs_owen_stoltenberg_response_1993#accept_with_modifications',
    'rs_washington_rejection_1994#propose_trilateral',
]);

/**
 * Alliance effects belong to a party of the alliance (§6, orchestrator ruling 2026-11-17).
 * `csq_back_channel_communication_RS` carried an RBiH-HRHB floor copied from the RBiH variant,
 * so an RS card propped up the Federation. A row keyed to a faction, by its
 * `responding_faction`, that is not a party (RBiH, HRHB) may not carry an alliance effect: not
 * in `effect`, not in `effects`, not in any response option. A row with no `responding_faction`
 * is a global card and is not keyed to a faction.
 */
export function findNonPartyAllianceEffects(rows: EventDefinition[]): { violations: string[]; allowlisted: string[] } {
    const hasAllianceEffect = (effects: unknown): boolean => {
        const list = Array.isArray(effects) ? effects : effects ? [effects] : [];
        return list.some((e) => isObject(e) && typeof e.kind === 'string' && ALLIANCE_EFFECT_KINDS.has(e.kind));
    };
    const violations: string[] = [];
    const allowlisted: string[] = [];
    for (const row of [...rows].sort((a, b) => strictCompare(a.id, b.id))) {
        const faction = row.responding_faction;
        if (!faction || ALLIANCE_PARTIES.has(faction)) continue;
        if (hasAllianceEffect(row.effect) || hasAllianceEffect(row.effects)) {
            violations.push(`${row.id} (${faction})`);
        }
        for (const option of row.response_options ?? []) {
            if (!hasAllianceEffect(option.effects)) continue;
            const key = `${row.id}#${option.id}`;
            if (NON_PARTY_ALLIANCE_EFFECT_ALLOWLIST.has(key)) allowlisted.push(key);
            else violations.push(`${key} (${faction})`);
        }
    }
    return { violations, allowlisted };
}

export function validateAllianceEffectParties(rows: EventDefinition[]): void {
    const { violations } = findNonPartyAllianceEffects(rows);
    if (violations.length > 0) {
        throw new Error(
            `Alliance effect on a row keyed to a faction that is not a party of the RBiH-HRHB alliance: ${violations.join(', ')}`,
        );
    }
}

/**
 * Closed allowlist for `validateWarCrimeAuthorship`'s negative-standing check: authored rows
 * that still carry their own negative international_standing shift. Only
 * `csq_accelerated_camps_discovery_1992` (RS −10), whose shift §6 E3c strips when the authored
 * ceiling makes it a double count (lane-lead decision 2026-11-18, option (a)). The list may only
 * shrink: tests/s6_e3b_loader_rule.test.ts fails once an entry no longer matches.
 */
export const AUTHORED_NEGATIVE_STANDING_ALLOWLIST: ReadonlySet<string> = new Set([
    'csq_accelerated_camps_discovery_1992',
]);

const FLAG_READING_CONDITION_TYPES: ReadonlySet<string> = new Set(['flag_equals', 'flag_not_set', 'flag_at_least']);

/** Flags written by any response option's `sets_flags`: the state a choice leaves behind. */
export function choiceWrittenFlags(rows: readonly EventDefinition[]): Set<string> {
    const flags = new Set<string>();
    for (const row of rows) {
        for (const option of row.response_options ?? []) {
            if (!isObject(option.sets_flags)) continue;
            for (const key of Object.keys(option.sets_flags)) flags.add(key);
        }
    }
    return flags;
}

/** What a condition tree reads that a choice can set: choice-written flags and `paramilitary_*` conditions. */
function collectChoiceReads(condition: unknown, choiceFlags: ReadonlySet<string>, out: Set<string>): void {
    if (!isObject(condition)) return;
    const type = typeof condition.type === 'string' ? condition.type : '';
    if (FLAG_READING_CONDITION_TYPES.has(type) && typeof condition.flag === 'string' && choiceFlags.has(condition.flag)) {
        out.add(condition.flag);
    }
    if (type.startsWith('paramilitary_')) out.add(type);
    if (Array.isArray(condition.conditions)) {
        for (const entry of condition.conditions) collectChoiceReads(entry, choiceFlags, out);
    }
    collectChoiceReads(condition.condition, choiceFlags, out);
}

function hasWarCrimesDelta(...effectSources: unknown[]): boolean {
    for (const source of effectSources) {
        const list = Array.isArray(source) ? source : source ? [source] : [];
        if (list.some((effect) => isObject(effect) && typeof effect.war_crimes_delta === 'number' && effect.war_crimes_delta > 0)) {
            return true;
        }
    }
    return false;
}

function hasNegativeStandingShift(shifts: unknown): boolean {
    return Array.isArray(shifts) && shifts.some((shift) =>
        isObject(shift) && shift.dimension === 'international_standing' && typeof shift.delta === 'number' && shift.delta < 0);
}

export interface WarCrimeAuthorshipIssues {
    /** War-crimes rows whose trigger or prerequisites read a choice (sorted ids). */
    choiceDependent: string[];
    /** Choice-dependent rows that declare no `authored_by_choice`, with what they read. */
    unclassified: string[];
    /** Authored rows or options carrying a negative international_standing shift. */
    negativeStanding: string[];
    /** Authored rows whose negative shift the closed allowlist holds. */
    allowlisted: string[];
    /** `authored_by_choice` on a row that books no war-crimes delta. */
    strayClassification: string[];
    /** Response options carrying a war-crimes delta (authored by default), `event#option`. */
    authoredOptions: string[];
}

/**
 * §6 E3b loader rule (ruling 2026-11-17, signed 6/6). A row that books a `war_crimes_delta`
 * and whose trigger — or any prerequisite, transitively over `trigger.requires_events` — reads a
 * flag some response option writes (`sets_flags`), or a `paramilitary_*` condition, depends on a
 * choice, so it must say whether its firing is an incident its side authorized
 * (`authored_by_choice: true`) or a historical record that would happen regardless (`false`).
 * Every option-level `war_crimes_delta` is authored. An authored row or option may not carry a
 * negative international_standing shift (game-designer condition: the authored count is the
 * standing cost, E3c), save the closed `AUTHORED_NEGATIVE_STANDING_ALLOWLIST`.
 *
 * Shipped classifications: `csq_accelerated_camps_discovery_1992` true (it fires only on RS's
 * "aggressive" goals); `un_hostage_crisis_1995` false (it fires under all three RS goals);
 * `ahmici_massacre_1993` false (lane lead 2026-11-18, under SHDG §6 "Record (Ahmići windows and
 * H6, 2026-11-16)": no surface may present a withheld Ahmići card as restraint, a better outcome
 * or a spared village; the H6 exclusion is truthfulness to the modelled war, Ring 3 #11, not a
 * choice to commit or avoid the crime).
 */
export function findWarCrimeAuthorshipIssues(rows: readonly EventDefinition[]): WarCrimeAuthorshipIssues {
    const choiceFlags = choiceWrittenFlags(rows);
    const byId = new Map(rows.map((row) => [row.id, row]));
    const issues: WarCrimeAuthorshipIssues = {
        choiceDependent: [],
        unclassified: [],
        negativeStanding: [],
        allowlisted: [],
        strayClassification: [],
        authoredOptions: [],
    };

    /** What `id`'s trigger reads, and each prerequisite's, as `read` or `read via a>b`. */
    const choiceReads = (id: string): string[] => {
        const found: string[] = [];
        const visited = new Set<string>();
        const visit = (current: string, chain: string[]): void => {
            if (visited.has(current)) return;
            visited.add(current);
            const row = byId.get(current);
            if (!row) return;
            const reads = new Set<string>();
            collectChoiceReads(row.trigger?.condition, choiceFlags, reads);
            for (const read of [...reads].sort(strictCompare)) {
                found.push(chain.length === 0 ? read : `${read} via ${chain.join('>')}`);
            }
            for (const prerequisite of [...(row.trigger?.requires_events ?? [])].sort(strictCompare)) {
                visit(prerequisite, [...chain, prerequisite]);
            }
        };
        visit(id, []);
        return found;
    };

    for (const row of [...rows].sort((a, b) => strictCompare(a.id, b.id))) {
        const rowCarriesDelta = hasWarCrimesDelta(row.effect, row.effects);
        const classification = (row as { authored_by_choice?: unknown }).authored_by_choice;
        if (!rowCarriesDelta) {
            if (classification !== undefined) issues.strayClassification.push(row.id);
        } else {
            const reads = choiceReads(row.id);
            if (reads.length > 0) {
                issues.choiceDependent.push(row.id);
                if (typeof classification !== 'boolean') issues.unclassified.push(`${row.id} (reads ${reads.join(', ')})`);
            }
            if (classification === true && hasNegativeStandingShift(row.dimension_shifts)) {
                if (AUTHORED_NEGATIVE_STANDING_ALLOWLIST.has(row.id)) issues.allowlisted.push(row.id);
                else issues.negativeStanding.push(row.id);
            }
        }
        for (const option of row.response_options ?? []) {
            if (!hasWarCrimesDelta((option as { effect?: unknown }).effect, option.effects)) continue;
            const key = `${row.id}#${option.id}`;
            issues.authoredOptions.push(key);
            if (hasNegativeStandingShift(option.dimension_shifts)) issues.negativeStanding.push(key);
        }
    }
    return issues;
}

export function validateWarCrimeAuthorship(rows: readonly EventDefinition[]): void {
    const issues = findWarCrimeAuthorshipIssues(rows);
    const problems: string[] = [];
    if (issues.unclassified.length > 0) {
        problems.push(`war-crimes row reads a choice but declares no authored_by_choice: ${issues.unclassified.join(', ')}`);
    }
    if (issues.negativeStanding.length > 0) {
        problems.push(`authored war-crimes row or option carries a negative international_standing shift: ${issues.negativeStanding.join(', ')}`);
    }
    if (issues.strayClassification.length > 0) {
        problems.push(`authored_by_choice on a row with no war_crimes_delta: ${issues.strayClassification.join(', ')}`);
    }
    if (problems.length > 0) {
        throw new Error(`War-crimes authorship (§6 E3b) in required event catalog: ${problems.join('; ')}`);
    }
}

/**
 * Cross-faction option-id rejection (test plan gate 9). Two option ids
 * identical across rows of different `responding_faction` are rejected
 * WHEN the option carries runtime causality (`enables_events_runtime` or
 * `closes_events_runtime`). Generic shared option ids without causality
 * (`accept` / `reject` / `acknowledge_pressure`) are common authoring
 * practice in the existing 247-row catalog and remain permitted.
 *
 * Defense against near-name reintroduction: if a future authoring pass
 * adds runtime causality to an option whose id is already in use by a
 * different faction's row, the gate fires and forces an id rename so
 * causality cannot silently flow across factions.
 */
function validateCrossFactionOptionIds(rows: EventDefinition[]): void {
    const sorted = [...rows].sort((a, b) => strictCompare(a.id, b.id));
    type Entry = { rowId: string; faction: string; hasCausality: boolean };
    const optionEntries = new Map<string, Entry[]>();
    for (const row of sorted) {
        const faction = row.responding_faction;
        if (!faction) continue;
        if (!Array.isArray(row.response_options)) continue;
        for (const option of row.response_options) {
            if (typeof option.id !== 'string' || option.id.length === 0) continue;
            const hasCausality =
                (Array.isArray(option.enables_events_runtime) && option.enables_events_runtime.length > 0) ||
                (Array.isArray(option.closes_events_runtime) && option.closes_events_runtime.length > 0);
            const list = optionEntries.get(option.id) ?? [];
            list.push({ rowId: row.id, faction, hasCausality });
            optionEntries.set(option.id, list);
        }
    }
    const collisions: string[] = [];
    const sortedIds = Array.from(optionEntries.keys()).sort(strictCompare);
    for (const id of sortedIds) {
        const entries = optionEntries.get(id)!;
        // Find a cross-faction pair where at least one side carries runtime causality.
        for (let i = 0; i < entries.length; i++) {
            for (let j = i + 1; j < entries.length; j++) {
                if (entries[i].faction === entries[j].faction) continue;
                if (!entries[i].hasCausality && !entries[j].hasCausality) continue;
                const pair = [
                    `${entries[i].rowId}:${entries[i].faction}`,
                    `${entries[j].rowId}:${entries[j].faction}`,
                ].sort(strictCompare);
                collisions.push(`${id} (${pair[0]} & ${pair[1]})`);
            }
        }
    }
    if (collisions.length > 0) {
        const unique: string[] = [];
        const seen = new Set<string>();
        for (const c of collisions) {
            if (!seen.has(c)) {
                seen.add(c);
                unique.push(c);
            }
        }
        unique.sort(strictCompare);
        throw new Error(
            `Cross-faction option id collision(s) carrying runtime causality in required event catalog: ${unique.join(', ')}`,
        );
    }
}

/**
 * Ring-3 enabling rejection (test plan gate 14 / packet §3.6).
 * A response option's `enables_events_runtime[]` may not target an event
 * whose own `family` falls inside the Ring-3 sensitive-history set.
 */
function validateRing3EnablingRejection(rows: EventDefinition[]): void {
    const byId = new Map<string, EventDefinition>();
    for (const row of rows) byId.set(row.id, row);
    const violations: string[] = [];
    const sortedRows = [...rows].sort((a, b) => strictCompare(a.id, b.id));
    for (const row of sortedRows) {
        if (!Array.isArray(row.response_options)) continue;
        for (let optionIndex = 0; optionIndex < row.response_options.length; optionIndex++) {
            const option = row.response_options[optionIndex];
            const enables = Array.isArray(option.enables_events_runtime)
                ? [...option.enables_events_runtime].sort(strictCompare)
                : [];
            for (const targetId of enables) {
                const target = byId.get(targetId);
                if (!target) continue; // dangling ref handled elsewhere
                if (isRing3SensitiveFamily(target.family)) {
                    violations.push(`${row.id}#${option.id ?? optionIndex}->${targetId}(${target.family ?? '?'})`);
                }
            }
        }
    }
    if (violations.length > 0) {
        violations.sort(strictCompare);
        throw new Error(
            `Ring-3 enabling rejection in required event catalog (response cannot runtime-enable a sensitive-history event): ${violations.join(', ')}`,
        );
    }
}

/**
 * Rupture-foreclosure prohibition (test plan gate 21, widened by Canon
 * Compliance Wave 2 review). Per Sensitive History Design Gate §1 #3
 * ("no negotiable condemnation"), once a rupture is recorded it is permanent.
 *
 * Rule: NO row in the catalog — regardless of family — may carry a response
 * option whose `closes_events_runtime` references `srebrenica_falls_1995`
 * or `srebrenica_genocide_1995`, UNLESS the `(event_id, response_id)` tuple
 * is present in {@link SREBRENICA_FORECLOSURE_ALLOWLIST}. The allowlist is
 * empty in B1; future Gate §6 sign-off (B4 `accept_*`, X4 counterfactual A,
 * X5 D/E) populates it with provenance citations.
 */
function validateRuptureForeclosurePolicy(rows: EventDefinition[]): void {
    const violations: string[] = [];
    const sortedRows = [...rows].sort((a, b) => strictCompare(a.id, b.id));
    for (const row of sortedRows) {
        if (!Array.isArray(row.response_options)) continue;
        for (let optionIndex = 0; optionIndex < row.response_options.length; optionIndex++) {
            const option = row.response_options[optionIndex];
            const closes = Array.isArray(option.closes_events_runtime)
                ? [...option.closes_events_runtime].sort(strictCompare)
                : [];
            for (const targetId of closes) {
                if (!RUPTURE_FORECLOSURE_FORBIDDEN_IDS.includes(targetId)) continue;
                const optionId = isNonEmptyString(option.id) ? option.id : String(optionIndex);
                const allowlistKey = `${row.id}#${optionId}`;
                if (SREBRENICA_FORECLOSURE_ALLOWLIST.has(allowlistKey)) continue;
                violations.push(`${row.id}#${optionId}->${targetId}`);
            }
        }
    }
    if (violations.length > 0) {
        violations.sort(strictCompare);
        throw new Error(
            `Rupture-foreclosure prohibition violated (no row may close srebrenica_falls_1995 or srebrenica_genocide_1995 without an explicit Gate §6 allowlist entry): ${violations.join(', ')}`,
        );
    }
}

/**
 * Gate 3 explicit reject pass — forbidden family slugs.
 *
 * Per the Foundational packet `drina_cleansing_decision_1992` ruling and the
 * Stupčanica-95 data-not-comment lesson: canonical exclusions must be
 * enforced at the loader level, not via author comments. Any row whose
 * `family` is listed in {@link FORBIDDEN_FAMILY_SLUGS} fails catalog load.
 */
function validateForbiddenFamilyExclusions(rows: EventDefinition[]): void {
    const violations: string[] = [];
    const sortedRows = [...rows].sort((a, b) => strictCompare(a.id, b.id));
    for (const row of sortedRows) {
        if (typeof row.family !== 'string') continue;
        if (FORBIDDEN_FAMILY_SLUGS.has(row.family)) {
            violations.push(`${row.id}(family=${row.family})`);
        }
    }
    if (violations.length > 0) {
        violations.sort(strictCompare);
        throw new Error(
            `Forbidden family slug(s) in required event catalog (canon exclusion enforced via data, not comments): ${violations.join(', ')}`,
        );
    }
}

/**
 * Unreachable-gate rejection (test plan gate 16 / packet §3.6).
 * Every event with `requires_enabled: true` must be referenced in some
 * `EventDefinition.enables_events` or some
 * `EventResponseOption.enables_events_runtime` in the catalog. Additionally,
 * at least one such opener must itself be reachable via a
 * `historical_default_response_id` ancestor path — implemented as: there
 * exists an opener whose own row is NOT itself `requires_enabled`, OR whose
 * historical-default option (or row-level `enables_events`) opens it.
 *
 * Conservative implementation: trace whether any opener row has no
 * `requires_enabled` of its own (i.e., is calendar/condition-reachable on the
 * historical path) OR has a `historical_default_response_id`. Catches
 * obvious unreachable gates while keeping the loader fast.
 */
function validateUnreachableGates(rows: EventDefinition[]): void {
    const byId = new Map<string, EventDefinition>();
    for (const row of rows) byId.set(row.id, row);
    // Build reverse openers: targetId -> [opener row id].
    const openersByTarget = new Map<string, Set<string>>();
    const sortedRows = [...rows].sort((a, b) => strictCompare(a.id, b.id));
    for (const row of sortedRows) {
        const eventLevel = Array.isArray(row.enables_events) ? row.enables_events : [];
        for (const targetId of eventLevel) {
            if (!openersByTarget.has(targetId)) openersByTarget.set(targetId, new Set());
            openersByTarget.get(targetId)!.add(row.id);
        }
        if (Array.isArray(row.response_options)) {
            for (const option of row.response_options) {
                const optEnables = Array.isArray(option.enables_events_runtime)
                    ? option.enables_events_runtime
                    : [];
                for (const targetId of optEnables) {
                    if (!openersByTarget.has(targetId)) openersByTarget.set(targetId, new Set());
                    openersByTarget.get(targetId)!.add(row.id);
                }
            }
        }
    }
    const unreachable: string[] = [];
    for (const row of sortedRows) {
        if (row.requires_enabled !== true) continue;
        const openers = openersByTarget.get(row.id);
        if (!openers || openers.size === 0) {
            unreachable.push(`${row.id}(no_opener)`);
            continue;
        }
        // At least one opener must be reachable on the historical path:
        //   - opener does NOT itself require_enabled, OR
        //   - opener has a historical_default_response_id, OR
        //   - opener is calendar-triggered (turn_min set, no requires_enabled).
        let reachableOpenerFound = false;
        const openerIds = Array.from(openers).sort(strictCompare);
        for (const openerId of openerIds) {
            const opener = byId.get(openerId);
            if (!opener) continue;
            const openerRequiresEnabled = opener.requires_enabled === true;
            const openerHasHistDefault = isNonEmptyString(opener.historical_default_response_id);
            if (!openerRequiresEnabled || openerHasHistDefault) {
                reachableOpenerFound = true;
                break;
            }
        }
        if (!reachableOpenerFound) {
            unreachable.push(`${row.id}(no_historical_default_path)`);
        }
    }
    if (unreachable.length > 0) {
        unreachable.sort(strictCompare);
        throw new Error(
            `Unreachable requires_enabled event(s) in required event catalog: ${unreachable.join(', ')}`,
        );
    }
}

/**
 * Phase D Packet 44 — Pass A: DimensionId vocabulary check.
 *
 * For every `dimension_shifts[].dimension` (event-level and option-level),
 * assert membership in the typed {@link DIMENSION_IDS} set. An unknown
 * dimension name used to be a DEAD write (the catalog silently lost the
 * authored effect); since §6 E2 `applyDimensionShift()` also throws on it at
 * apply time, so this load-time check names the row before a run can reach it.
 *
 * Common authoring failure mode is to pass an `EffectKind` (e.g.
 * `'patron_support'`, formerly `'patron_pressure'`, or `'alliance_change'`) into a dimension slot. The error
 * message names the offending row/option/dimension and suggests authoring via
 * `effects[].kind` instead.
 */
function validateDimensionShiftVocabulary(rows: EventDefinition[]): void {
    const violations: string[] = [];
    const knownList = [...DIMENSION_IDS].sort(strictCompare).join(', ');
    const sortedRows = [...rows].sort((a, b) => strictCompare(a.id, b.id));
    for (const row of sortedRows) {
        // Event-level dimension_shifts.
        const eventLevel = (row as EventDefinition & { dimension_shifts?: unknown }).dimension_shifts;
        if (Array.isArray(eventLevel)) {
            for (let shiftIndex = 0; shiftIndex < eventLevel.length; shiftIndex++) {
                const shift = eventLevel[shiftIndex];
                if (!isObject(shift)) continue;
                const dim = shift.dimension;
                if (typeof dim !== 'string' || dim.length === 0) continue;
                if (!KNOWN_DIMENSION_ID_SET.has(dim)) {
                    violations.push(`${row.id}#event[${shiftIndex}]:${dim}`);
                }
            }
        }
        // Response-option-level dimension_shifts.
        if (!Array.isArray(row.response_options)) continue;
        for (let optionIndex = 0; optionIndex < row.response_options.length; optionIndex++) {
            const option = row.response_options[optionIndex];
            if (!isObject(option)) continue;
            const optShifts = (option as { dimension_shifts?: unknown }).dimension_shifts;
            if (!Array.isArray(optShifts)) continue;
            const optionId = isNonEmptyString((option as { id?: unknown }).id)
                ? (option as { id: string }).id
                : String(optionIndex);
            for (let shiftIndex = 0; shiftIndex < optShifts.length; shiftIndex++) {
                const shift = optShifts[shiftIndex];
                if (!isObject(shift)) continue;
                const dim = shift.dimension;
                if (typeof dim !== 'string' || dim.length === 0) continue;
                if (!KNOWN_DIMENSION_ID_SET.has(dim)) {
                    violations.push(`${row.id}#${optionId}[${shiftIndex}]:${dim}`);
                }
            }
        }
    }
    if (violations.length > 0) {
        violations.sort(strictCompare);
        throw new Error(
            `Unknown DimensionId in dimension_shifts in required event catalog — must be one of [${knownList}]. ` +
            `If you intended an EffectKind, author via effects[].kind instead. Offending entries: ${violations.join(', ')}`,
        );
    }
}

/**
 * Phase D Packet 44 — Pass B: EffectKind vocabulary check.
 *
 * For every `effect.kind` (top-level) and every `effects[].kind` (event-level
 * and option-level), assert membership in {@link KNOWN_EVENT_EFFECT_KIND_SET}.
 *
 * Per-row structural validation (validateKindedObject/validateKindedArray)
 * already enforces this on the row's own `effect`/`effects` paths AND on each
 * response option's `effect`/`effects` paths during `validateEventRow`. This
 * catalog-level pass walks the same surface a second time to provide a single
 * load-time gate: any future authoring pass that bypasses the structural
 * walker (e.g., new top-level kinded field) still gets caught here.
 *
 * The error message names the offending row/option/path so authors can locate
 * the typo immediately.
 */
function validateEffectKindVocabulary(rows: EventDefinition[]): void {
    const violations: string[] = [];
    const sortedRows = [...rows].sort((a, b) => strictCompare(a.id, b.id));
    function checkKind(value: unknown, label: string): void {
        if (!isObject(value)) return;
        const kind = (value as { kind?: unknown }).kind;
        if (typeof kind !== 'string' || kind.length === 0) return;
        if (!KNOWN_EVENT_EFFECT_KIND_SET.has(kind)) {
            violations.push(`${label}:${kind}`);
        }
    }
    function checkKindArray(value: unknown, label: string): void {
        if (!Array.isArray(value)) return;
        for (let i = 0; i < value.length; i++) {
            checkKind(value[i], `${label}[${i}]`);
        }
    }
    for (const row of sortedRows) {
        checkKind((row as EventDefinition & { effect?: unknown }).effect, `${row.id}#event.effect`);
        checkKindArray((row as EventDefinition & { effects?: unknown }).effects, `${row.id}#event.effects`);
        if (!Array.isArray(row.response_options)) continue;
        for (let optionIndex = 0; optionIndex < row.response_options.length; optionIndex++) {
            const option = row.response_options[optionIndex];
            if (!isObject(option)) continue;
            const optionId = isNonEmptyString((option as { id?: unknown }).id)
                ? (option as { id: string }).id
                : String(optionIndex);
            checkKind((option as { effect?: unknown }).effect, `${row.id}#${optionId}.effect`);
            checkKindArray((option as { effects?: unknown }).effects, `${row.id}#${optionId}.effects`);
        }
    }
    if (violations.length > 0) {
        violations.sort(strictCompare);
        throw new Error(
            `Unknown EffectKind in required event catalog (must appear in KNOWN_EVENT_EFFECT_KIND_SET in event_vocabulary.ts): ${violations.join(', ')}`,
        );
    }
}

/**
 * §6 E1 (2026-11-16): `collectEffects` applies an event's `effect` AND every
 * `effects` entry, so an `effect` repeated inside `effects` is applied twice
 * while the card and the UI show it once. 27 shipped rows did this until the E1
 * fix. Reject it at load, for rows and for response options, comparing by
 * key-sorted content (`stableStringify`) so authored key order cannot hide it.
 */
function validateNoRepeatedEffect(rows: EventDefinition[]): void {
    const violations: string[] = [];
    const sortedRows = [...rows].sort((a, b) => strictCompare(a.id, b.id));
    function check(effect: unknown, effects: unknown, label: string): void {
        if (!isObject(effect) || !Array.isArray(effects)) return;
        const primary = stableStringify(effect);
        for (let i = 0; i < effects.length; i++) {
            if (stableStringify(effects[i]) === primary) violations.push(`${label}.effects[${i}]`);
        }
    }
    for (const row of sortedRows) {
        check((row as { effect?: unknown }).effect, (row as { effects?: unknown }).effects, `${row.id}#event`);
        if (!Array.isArray(row.response_options)) continue;
        for (let optionIndex = 0; optionIndex < row.response_options.length; optionIndex++) {
            const option = row.response_options[optionIndex];
            if (!isObject(option)) continue;
            const optionId = isNonEmptyString((option as { id?: unknown }).id)
                ? (option as { id: string }).id
                : String(optionIndex);
            check((option as { effect?: unknown }).effect, (option as { effects?: unknown }).effects, `${row.id}#${optionId}`);
        }
    }
    if (violations.length > 0) {
        violations.sort(strictCompare);
        throw new Error(
            `Event effect repeated in effects[] (the engine applies effect and effects, so it would apply twice): ${violations.join(', ')}`,
        );
    }
}

/** §6 E4: one allowlist entry per positive `patron_support` row, keyed
 *  `<event id>#<option id>` or `<event id>#card`. */
export interface PatronSupportAllowlistEntry {
    faction: string;
    reason: string;
}

/** §6 E4: the data allowlist for positive `patron_support` rows (rule b). */
export const PATRON_SUPPORT_ALLOWLIST: Readonly<Record<string, PatronSupportAllowlistEntry>> =
    patronSupportAllowlist.entries as Record<string, PatronSupportAllowlistEntry>;

function effectList(scope: unknown): unknown[] {
    if (!isObject(scope)) return [];
    const out: unknown[] = [];
    if (isObject(scope.effect)) out.push(scope.effect);
    if (Array.isArray(scope.effects)) out.push(...scope.effects);
    return out;
}

/** Rule (a) markers for `faction` in one scope: humanitarian_impact, a
 *  war_crimes_delta, or a negative international_standing shift. */
function atrocityOrCondemnationMarkers(scope: unknown, faction: string): string[] {
    if (!isObject(scope)) return [];
    const markers: string[] = [];
    for (const effect of effectList(scope)) {
        if (!isObject(effect) || effect.faction !== faction) continue;
        if (effect.kind === 'humanitarian_impact') markers.push('humanitarian_impact');
        if (hasOwn(effect, 'war_crimes_delta')) markers.push('war_crimes_delta');
    }
    if (Array.isArray(scope.dimension_shifts)) {
        for (const shift of scope.dimension_shifts) {
            if (
                isObject(shift)
                && shift.faction === faction
                && shift.dimension === 'international_standing'
                && typeof shift.delta === 'number'
                && shift.delta < 0
            ) {
                markers.push('negative international_standing');
            }
        }
    }
    return markers;
}

/**
 * §6 E4 (2026-11-17): `patron_support` has one semantics, SUPPORT (positive =
 * the patron's material and political backing rises). The 1992-95
 * condemnation, UN, NATO and atrocity cards were authored in the old pressure
 * convention, so each one raised the perpetrator's patron support: a reward for
 * atrocity. Pressure toward peace is the per-turn patron override.
 *
 * - (a) a positive `patron_support` for faction X fails on any row (card, or
 *   option together with its card) where X also has `humanitarian_impact`, a
 *   `war_crimes_delta`, or a negative `international_standing` shift, or where
 *   the row's family is Ring-3 sensitive. The allowlist can NEVER override (a).
 * - (b) every other positive `patron_support` must be on the allowlist.
 * - (c) a zero-delta `patron_support` fails (an effect with no effect).
 * - (d) the old kind name is rejected by the vocabulary check.
 *
 * Exported with an injectable allowlist so tests can prove (a) wins over it.
 */
export function validatePatronSupportRules(
    rows: EventDefinition[],
    allowlist: Readonly<Record<string, PatronSupportAllowlistEntry>> = PATRON_SUPPORT_ALLOWLIST,
): void {
    const ruleA: string[] = [];
    const ruleB: string[] = [];
    const ruleC: string[] = [];
    const sortedRows = [...rows].sort((a, b) => strictCompare(a.id, b.id));
    function check(scopes: unknown[], label: string, ring3: boolean): void {
        for (const effect of effectList(scopes[0])) {
            if (!isObject(effect) || effect.kind !== 'patron_support') continue;
            const faction = String(effect.faction);
            const delta = effect.delta;
            if (delta === 0) {
                ruleC.push(`${label}:${faction}`);
                continue;
            }
            if (typeof delta !== 'number' || delta <= 0) continue;
            const markers = scopes.flatMap((scope) => atrocityOrCondemnationMarkers(scope, faction));
            if (ring3) markers.push('Ring-3 family');
            if (markers.length > 0) {
                const unique = [...new Set(markers)].sort(strictCompare);
                ruleA.push(`${label}:${faction}+${delta} (${unique.join(', ')})`);
                continue;
            }
            const entry = allowlist[label];
            if (!entry || entry.faction !== faction || !isNonEmptyString(entry.reason)) {
                ruleB.push(`${label}:${faction}+${delta}`);
            }
        }
    }
    for (const row of sortedRows) {
        const ring3 = isRing3SensitiveFamily(row.family);
        check([row], `${row.id}#card`, ring3);
        if (!Array.isArray(row.response_options)) continue;
        for (let optionIndex = 0; optionIndex < row.response_options.length; optionIndex++) {
            const option = row.response_options[optionIndex];
            if (!isObject(option)) continue;
            const optionId = isNonEmptyString((option as { id?: unknown }).id)
                ? (option as { id: string }).id
                : String(optionIndex);
            check([option, row], `${row.id}#${optionId}`, ring3);
        }
    }
    const failures: string[] = [];
    if (ruleA.length > 0) {
        failures.push(
            `rule (a): positive patron_support on a row where the same faction has humanitarian_impact, a war_crimes_delta, `
            + `a negative international_standing shift, or a Ring-3 family (the allowlist cannot override this): ${ruleA.sort(strictCompare).join(', ')}`,
        );
    }
    if (ruleB.length > 0) {
        failures.push(
            `rule (b): positive patron_support not on the allowlist (src/sim/events/patron_support_allowlist.json, `
            + `with the faction and a reason): ${ruleB.sort(strictCompare).join(', ')}`,
        );
    }
    if (ruleC.length > 0) {
        failures.push(`rule (c): zero-delta patron_support (remove the entry instead): ${ruleC.sort(strictCompare).join(', ')}`);
    }
    if (failures.length > 0) {
        throw new Error(`Patron support rule violation(s) in required event catalog (§6 E4): ${failures.join('; ')}`);
    }
}

/**
 * §6 E4 round 3 (Q1, 2026-11-17): one carrier per patron change. A scope (the card, or one
 * response option) that carries `patron_support` for faction X carries no `patron_confidence`
 * dimension shift for X. The support writer already moves X's patron_confidence (its base is
 * support_level, recomputed every turn), so a twin shift charged the same patron change
 * twice. Same pattern as {@link validateNoRepeatedEffect}.
 */
export function validateOnePatronCarrier(rows: EventDefinition[]): void {
    const violations: string[] = [];
    const sortedRows = [...rows].sort((a, b) => strictCompare(a.id, b.id));
    function check(scope: unknown, label: string): void {
        if (!isObject(scope)) return;
        const supportFactions = new Set<string>();
        for (const effect of effectList(scope)) {
            if (isObject(effect) && effect.kind === 'patron_support') supportFactions.add(String(effect.faction));
        }
        if (supportFactions.size === 0 || !Array.isArray(scope.dimension_shifts)) return;
        for (const shift of scope.dimension_shifts) {
            if (isObject(shift) && shift.dimension === 'patron_confidence' && supportFactions.has(String(shift.faction))) {
                violations.push(`${label}:${String(shift.faction)}`);
            }
        }
    }
    for (const row of sortedRows) {
        check(row, `${row.id}#card`);
        if (!Array.isArray(row.response_options)) continue;
        for (let optionIndex = 0; optionIndex < row.response_options.length; optionIndex++) {
            const option = row.response_options[optionIndex];
            if (!isObject(option)) continue;
            const optionId = isNonEmptyString((option as { id?: unknown }).id)
                ? (option as { id: string }).id
                : String(optionIndex);
            check(option, `${row.id}#${optionId}`);
        }
    }
    if (violations.length > 0) {
        violations.sort(strictCompare);
        throw new Error(
            'One carrier per patron change (§6 E4): a scope with patron_support for a faction carries no '
            + `patron_confidence dimension shift for that faction: ${violations.join(', ')}`,
        );
    }
}

/** Material carriers that may not share a scope and faction with a `patron_supply_cut`. */
const PATRON_SUPPLY_CUT_MATERIAL_KINDS = new Set(['patron_supply_cut', 'equipment_quality_modifier', 'recruitment_modifier']);

/**
 * Patron-defiance panel (2026-11-17; Systems Manual §7.10.3): `patron_supply_cut` is a defiance
 * answer's one live material carrier. Every use must:
 * - sit on a response option (never a card), and never on the event's historical default, so a
 *   hands-off run never carries one;
 * - name RS or HRHB (RBiH has no coercive patron);
 * - have 0 < multiplier < 1 and an integer duration_turns >= 1;
 * - carry `tag` equal to `<event_id>#<option_id>` (the receipt's id);
 * - share its option with a negative patron move for the same faction (a `patron_confidence`
 *   shift below 0 or a `patron_support` cost), so the cut always follows a defiance;
 * - be the option's only material carrier for that faction (no second `patron_supply_cut`,
 *   `equipment_quality_modifier` or `recruitment_modifier`).
 */
export function validatePatronSupplyCut(rows: EventDefinition[]): void {
    const violations: string[] = [];
    const sortedRows = [...rows].sort((a, b) => strictCompare(a.id, b.id));
    for (const row of sortedRows) {
        for (const effect of effectList(row)) {
            if (isObject(effect) && effect.kind === 'patron_supply_cut') {
                violations.push(`${row.id}#card: patron_supply_cut belongs on a response option, not the card`);
            }
        }
        if (!Array.isArray(row.response_options)) continue;
        for (let optionIndex = 0; optionIndex < row.response_options.length; optionIndex++) {
            const option = row.response_options[optionIndex];
            if (!isObject(option)) continue;
            const optionId = isNonEmptyString((option as { id?: unknown }).id)
                ? (option as { id: string }).id
                : String(optionIndex);
            const label = `${row.id}#${optionId}`;
            const effects = effectList(option).filter(isObject);
            const cuts = effects.filter((effect) => effect.kind === 'patron_supply_cut');
            if (cuts.length === 0) continue;
            const isHistoricalDefault = row.historical_default_response_id === optionId
                || (option as { historical_marker?: unknown }).historical_marker === 'historical_default';
            if (isHistoricalDefault) violations.push(`${label}: patron_supply_cut on the historical default`);
            for (const cut of cuts) {
                const faction = String(cut.faction);
                if (faction !== 'RS' && faction !== 'HRHB') violations.push(`${label}: faction must be RS or HRHB, got ${faction}`);
                const multiplier = cut.multiplier;
                if (typeof multiplier !== 'number' || !Number.isFinite(multiplier) || multiplier <= 0 || multiplier >= 1) {
                    violations.push(`${label}: multiplier must be > 0 and < 1`);
                }
                const duration = cut.duration_turns;
                if (typeof duration !== 'number' || !Number.isInteger(duration) || duration < 1) {
                    violations.push(`${label}: duration_turns must be an integer >= 1`);
                }
                if (cut.tag !== label) violations.push(`${label}: tag must be "${label}"`);
                const shifts = Array.isArray(option.dimension_shifts) ? option.dimension_shifts.filter(isObject) : [];
                const negativePatronMove =
                    shifts.some((shift) => shift.dimension === 'patron_confidence' && String(shift.faction) === faction
                        && typeof shift.delta === 'number' && shift.delta < 0)
                    || effects.some((effect) => effect.kind === 'patron_support' && String(effect.faction) === faction
                        && typeof effect.delta === 'number' && effect.delta < 0);
                if (!negativePatronMove) violations.push(`${label}: no negative patron move for ${faction} on the same option`);
                const carriers = effects.filter((effect) => PATRON_SUPPLY_CUT_MATERIAL_KINDS.has(String(effect.kind))
                    && String(effect.faction) === faction);
                if (carriers.length > 1) violations.push(`${label}: more than one material carrier for ${faction}`);
            }
        }
    }
    if (violations.length > 0) {
        violations.sort(strictCompare);
        throw new Error(`patron_supply_cut rule violation(s) (patron-defiance panel): ${[...new Set(violations)].join('; ')}`);
    }
}

/** §6 E3a2: plans a routed card may answer (the legacy scheduler's plans; Dayton has its own flow). */
const ROUTED_PEACE_PLAN_IDS: ReadonlySet<string> = new Set<string>(
    PEACE_PLANS.filter((plan) => plan.close_week != null).map((plan) => plan.id),
);

function isPlanResponse(value: unknown): value is 'accepted' | 'rejected' {
    return value === 'accepted' || value === 'rejected';
}

/**
 * §6 E3a2 (ruled 2026-11-17): the routed peace-plan cards. A card is routed when any of its
 * response options declares `plan_answer`. Load-time rules (the write-once rule is a runtime
 * check in plan_answer.ts, because RBiH has two Owen-Stoltenberg writers with exclusive gates):
 * - every option of a routed card declares `plan_answer` (a value or null), and the card names
 *   its `responding_faction`; its non-null answers name one plan, a routed plan;
 * - `plan_answer` is `{ plan_id, response, accepted_if? }`; `accepted_if` is the one conditional
 *   form `{ type: 'peace_plan_response', plan_id: <same plan>, faction: <another side>, response }`;
 * - a routed card carries no `international_standing` shift, card or option (the record is the
 *   one carrier of a plan answer's standing; ruling item 5 and the E3 ruling);
 * - one patron carrier per routed answer (ruling item 6): no card-level patron effect, and an
 *   option that can be recorded `rejected` (conditional rows included) carries no
 *   `patron_support` and no `patron_confidence` shift of its own;
 * - a routed card is not an answer-ahead opening event (those log before they apply).
 */
export function validatePlanAnswers(rows: EventDefinition[], openingEventIds: readonly string[] = []): void {
    const violations: string[] = [];
    const sortedRows = [...rows].sort((a, b) => strictCompare(a.id, b.id));
    const patronIn = (scope: unknown): boolean => {
        if (!isObject(scope)) return false;
        if (effectList(scope).some((effect) => isObject(effect) && effect.kind === 'patron_support')) return true;
        return Array.isArray(scope.dimension_shifts)
            && scope.dimension_shifts.some((shift) => isObject(shift) && shift.dimension === 'patron_confidence');
    };
    const standingIn = (scope: unknown): boolean => isObject(scope)
        && Array.isArray(scope.dimension_shifts)
        && scope.dimension_shifts.some((shift) => isObject(shift) && shift.dimension === 'international_standing');
    for (const row of sortedRows) {
        const options = Array.isArray(row.response_options) ? row.response_options : [];
        const declaring = options.filter((option) => isObject(option) && hasOwn(option, 'plan_answer'));
        if (declaring.length === 0) continue;
        if (declaring.length !== options.length) {
            violations.push(`${row.id}: every option of a routed card declares plan_answer (a value or null)`);
        }
        if (!isNonEmptyString(row.responding_faction) || !VALID_EVENT_FACTION_SET.has(row.responding_faction)) {
            violations.push(`${row.id}: a routed card names its responding_faction`);
        }
        if (openingEventIds.includes(row.id)) {
            violations.push(`${row.id}: a routed card cannot be an answer-ahead opening event`);
        }
        if (standingIn(row)) violations.push(`${row.id}#card: international_standing shift on a routed card`);
        if (patronIn(row)) violations.push(`${row.id}#card: card-level patron effect on a routed card`);
        const planIds = new Set<string>();
        for (const option of declaring) {
            const label = `${row.id}#${String((option as { id?: unknown }).id)}`;
            const answer = (option as { plan_answer?: unknown }).plan_answer;
            if (standingIn(option)) violations.push(`${label}: international_standing shift on a routed option`);
            if (answer === null) continue;
            if (!isObject(answer)) {
                violations.push(`${label}: plan_answer must be an object or null`);
                continue;
            }
            const extraKeys = Object.keys(answer).filter((key) => key !== 'plan_id' && key !== 'response' && key !== 'accepted_if');
            if (extraKeys.length > 0) violations.push(`${label}: unknown plan_answer keys ${extraKeys.sort(strictCompare).join(', ')}`);
            if (!isNonEmptyString(answer.plan_id) || !ROUTED_PEACE_PLAN_IDS.has(answer.plan_id)) {
                violations.push(`${label}: plan_answer.plan_id must be a routed plan (${[...ROUTED_PEACE_PLAN_IDS].sort(strictCompare).join(', ')})`);
            } else {
                planIds.add(answer.plan_id);
            }
            if (!isPlanResponse(answer.response)) violations.push(`${label}: plan_answer.response must be 'accepted' or 'rejected'`);
            let canBeRejected = answer.response === 'rejected';
            if (hasOwn(answer, 'accepted_if')) {
                const condition = answer.accepted_if;
                if (
                    !isObject(condition)
                    || condition.type !== 'peace_plan_response'
                    || condition.plan_id !== answer.plan_id
                    || !isNonEmptyString(condition.faction)
                    || !VALID_EVENT_FACTION_SET.has(condition.faction)
                    || condition.faction === row.responding_faction
                    || !isPlanResponse(condition.response)
                ) {
                    violations.push(`${label}: accepted_if must be { type: 'peace_plan_response', plan_id: <same plan>, faction: <another side>, response }`);
                }
                canBeRejected = true;
            }
            if (canBeRejected && patronIn(option)) {
                violations.push(`${label}: an option that can be recorded rejected carries no patron effect (the plan's -5 is the one carrier)`);
            }
        }
        if (planIds.size > 1) violations.push(`${row.id}: a routed card answers one plan (${[...planIds].sort(strictCompare).join(', ')})`);
    }
    if (violations.length > 0) {
        violations.sort(strictCompare);
        throw new Error(`Routed peace-plan card rule violation(s) (§6 E3a2): ${violations.join('; ')}`);
    }
}

/**
 * Load a single required event JSON file. Required catalog files fail closed:
 * missing, malformed, or non-array JSON is a loader error.
 */
function loadRequiredEventFile(eventsDir: string, filename: string): EventDefinition[] {
    const filepath = resolve(eventsDir, filename);
    if (!existsSync(filepath)) {
        throw new Error(`Required event file missing: ${filename}`);
    }

    const content = readFileSync(filepath, 'utf8');
    let parsed: unknown;
    try {
        parsed = JSON.parse(content);
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        throw new Error(`Failed to parse required event file ${filename}: ${message}`);
    }

    if (!Array.isArray(parsed)) {
        throw new Error(`Required event file ${filename} must contain a JSON array`);
    }

    validateEventRows(parsed, filename);

    return parsed as EventDefinition[];
}

/**
 * Load all historical event definitions from scenario JSON files.
 * Filters events: only includes events with trigger.turn_min >= scenarioStartWeek.
 * Returns events sorted by turn_min for deterministic evaluation order.
 *
 * @param scenarioStartWeek - The scenario's start week (0 = April 6, 1992). Events before this are excluded.
 */
export function loadEventDefinitionsFromDir(scenarioStartWeek: number, eventsDir: string): EventDefinition[] {
    const loaded: EventDefinition[] = [];

    for (const filename of EVENT_FILES) {
        const events = loadRequiredEventFile(eventsDir, filename);
        loaded.push(...events);
    }
    // O2 (audit 14): resolve engine-flag rows before any catalog pass. With no flag ON this is
    // the loaded catalog minus the flagged rows, in the same order.
    const allEvents = resolveEngineFlagRows(loaded);
    validateUniqueEventIds(allEvents);
    validateEventReferences(allEvents);
    validateImpossiblePrerequisiteWindows(allEvents);
    // ─── Phase D Packet 44 vocabulary passes. ──────────────────────────────
    // Run vocabulary checks before family/structural causality passes so a
    // typo on `dimension_shifts[].dimension` or `effects[].kind` fails with
    // a precise message rather than cascading into downstream "DEAD write"
    // bug-class symptoms at runtime.
    validateDimensionShiftVocabulary(allEvents);
    validateEffectKindVocabulary(allEvents);
    validateNoRepeatedEffect(allEvents);
    validatePatronSupportRules(allEvents);
    validateOnePatronCarrier(allEvents);
    validatePatronSupplyCut(allEvents);
    validatePlanAnswers(allEvents, ANSWER_AHEAD_EVENT_IDS);
    // ─── Phase B Sub-slice B1 catalog-level passes. ────────────────────────
    validateCrossFactionOptionIds(allEvents);
    validateAllianceEffectParties(allEvents);
    validateWarCrimeAuthorship(allEvents);
    validateRing3EnablingRejection(allEvents);
    validateRuptureForeclosurePolicy(allEvents);
    validateForbiddenFamilyExclusions(allEvents);
    validateUnreachableGates(allEvents);

    // Filter: only events at or after the scenario start week
    const filtered = allEvents.filter(ev => {
        const turnMin = ev.trigger.turn_min;
        // Events without turn_min always pass the filter
        if (turnMin == null) return true;
        return turnMin >= scenarioStartWeek;
    });

    // Sort by turn_min (ascending) for deterministic order. Events without turn_min sort last.
    filtered.sort((a, b) => {
        const aMin = a.trigger.turn_min ?? Number.MAX_SAFE_INTEGER;
        const bMin = b.trigger.turn_min ?? Number.MAX_SAFE_INTEGER;
        if (aMin !== bMin) return aMin - bMin;
        // Stable secondary sort by id
        return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    });

    return filtered;
}

export function loadEventDefinitions(scenarioStartWeek: number): EventDefinition[] {
    return loadEventDefinitionsFromDir(scenarioStartWeek, EVENTS_DIR);
}
