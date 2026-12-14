/**
 * HOLD-OP-PERSISTENT-OPSEC (defect fix, built default OFF per §205.4; default ON since §684).
 *
 * Defect. Engine OPSEC conceals an operation being prepared (Systems Manual §14.2a, System 8a;
 * Rulebook §16.3). A catalog hold is not one (Systems Manual §6.5; HOLD-FREES-COMMANDER §266-267
 * already rules that it is not the corps' live major operation). Every catalog hold is built by
 * `buildCorpsOperation` as an ordinary `sector_attack` in phase 'planning' and stands in planning
 * until its stand-down, so its task group carries the engine OPSEC mark for the whole hold:
 * defender x1.08 and ambush friction in combat, halved enemy intel build-up, halved own positive
 * cohesion drift, with no operation being prepared behind it.
 *
 * Fix, behind `AWWV_HOLD_NO_OPSEC`: a catalog hold never carries the engine OPSEC mark.
 * - Fix B path (`AWWV_OPSEC_FROM_OPS` ON): `isOperationOpsecMarked` returns false for a hold.
 * - Legacy path (Fix B OFF): sector_offensive.ts skips, for a hold, the planning-tick push of the
 *   op's group onto `military.opsec_sectors` and the launch-demotion re-add. Removals unchanged.
 * Player marks (electron-main.cjs `stage-opsec-toggle`) are untouched in both paths.
 * OFF: nothing here is consulted beyond the env read; every path is byte-identical to the pre-fix
 * engine. No GameState field, no RNG, no wall-clock.
 *
 * A hold is a hold only in the catalog (pre_planned_operations.ts): `min_attack_outcome ===
 * 'decisive_victory'` plus `stand_down_from` set (see the `outside_authored_queue` docstring).
 * The set covers holds inside and outside the authored queue; `getOutsideQueueHoldNames()`
 * (hold_frees_commander.ts) is keyed on the queue flag instead and would miss the in-queue holds.
 * A live operation is matched to its plan the way the engine does it everywhere
 * (`isPrePlannedOperationPastStandDown`, `injectQueuedOperation`): `is_pre_planned === true`,
 * the hosting corps id equals the plan's `corps`, and the op's `name` equals the plan's `name`.
 *
 * Default ON since §684 (built default OFF per §205.4). Env values (read per call; not saved in
 * state):
 * - unset, '', '1', 'true', 'on', 'yes' or any other value => ON;
 * - '0', 'false', 'off' or 'no' (case and whitespace ignored) => OFF (pre-fix, byte-identical).
 *
 * READS: the pre-planned catalog (static data). WRITES: nothing.
 */
import type { CorpsOperation } from '../../state/game_state.js';
import { strictCompare } from '../../state/validateGameState.js';
import { _ALL_PRE_PLANNED, type PrePlannedOp } from './pre_planned_operations.js';

let _override: boolean | null = null;

const OFF_VALUES = new Set(['0', 'false', 'off', 'no']);

/** Parse an env value (default ON): only '0' / 'false' / 'off' / 'no' (case and whitespace ignored) are OFF. */
export function parseHoldNoOpsecEnv(raw: string | undefined): boolean {
    if (raw === undefined) return true;
    return !OFF_VALUES.has(raw.trim().toLowerCase());
}

export function isHoldNoOpsecEnabled(): boolean {
    if (_override !== null) return _override;
    const raw = typeof process === 'undefined' ? undefined : process.env.AWWV_HOLD_NO_OPSEC;
    return parseHoldNoOpsecEnv(raw);
}

/** Test-only: force the flag on/off; `null` falls back to the env. */
export function setHoldNoOpsecOverride(value: boolean | null): void {
    _override = value;
}

/** The catalog predicate for a hold: decisive-victory threshold plus a stand-down turn. */
export function isCatalogHoldDef(def: Pick<PrePlannedOp, 'min_attack_outcome' | 'stand_down_from'>): boolean {
    return def.min_attack_outcome === 'decisive_victory' && def.stand_down_from != null;
}

export interface CatalogHoldPlan {
    readonly corps: string;
    readonly name: string;
}

function holdKey(corpsId: string, name: string): string {
    return `${corpsId}\u0000${name}`;
}

let catalogHoldPlans: readonly CatalogHoldPlan[] | null = null;
let catalogHoldKeys: ReadonlySet<string> | null = null;

/** Every catalog hold as (corps, name), sorted by corps then name with strictCompare (built on first use). */
export function listCatalogHoldPlans(): readonly CatalogHoldPlan[] {
    if (catalogHoldPlans === null) {
        catalogHoldPlans = Object.freeze(
            _ALL_PRE_PLANNED
                .filter(isCatalogHoldDef)
                .map((def): CatalogHoldPlan => Object.freeze({ corps: def.corps, name: def.name }))
                .sort((a, b) => strictCompare(a.corps, b.corps) || strictCompare(a.name, b.name)),
        );
    }
    return catalogHoldPlans;
}

function getCatalogHoldKeys(): ReadonlySet<string> {
    if (catalogHoldKeys === null) {
        catalogHoldKeys = new Set(listCatalogHoldPlans().map((plan) => holdKey(plan.corps, plan.name)));
    }
    return catalogHoldKeys;
}

/** True when the live operation hosted by `corpsId` is a catalog hold. Catalog lookup only. */
export function isCatalogHoldOperation(
    corpsId: string,
    op: Pick<CorpsOperation, 'name' | 'is_pre_planned'>,
): boolean {
    if (op.is_pre_planned !== true) return false;
    return getCatalogHoldKeys().has(holdKey(corpsId, op.name));
}

/**
 * True when the flag is ON and the operation is a catalog hold: the engine then gives it no OPSEC
 * mark. With the flag OFF this returns false without reading the catalog.
 */
export function holdSkipsEngineOpsec(
    corpsId: string,
    op: Pick<CorpsOperation, 'name' | 'is_pre_planned'>,
): boolean {
    return isHoldNoOpsecEnabled() && isCatalogHoldOperation(corpsId, op);
}
