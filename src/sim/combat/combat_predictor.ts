import {getPostWashingtonJointPressureMultiplier} from '../early_war/washington_agreement.js';
import {computeAttackForcePower} from './attack_force_power.js';
import { getAttackIntelConfidence } from './attack_intel_context.js';
import { collectAverageDefenseRoster, collectSectorDefenseBrigades } from './sector_defense_roster.js';
/**
 * OSID-native combat outcome predictor — read-only.
 *
 * Shares the power/outcome formulas of attack_resolution_osid.ts but does NOT mutate state.
 * Used by bot brigade AIs to decide whether an attack is worth committing to.
 *
 * MASS DOCTRINE (rulings §75; Systems Manual "Attack gate: the mass doctrine"): for a bot
 * it does NOT mirror the battle's fire comparison. Bot callers pass `'by_mass'`, so the
 * go or no-go compares men, ground, supply and posture with the operation's
 * `min_attack_outcome` and leaves the attacker's firepower deficit out. The launch
 * estimate (`estimateForceRatio`) and the battle price it. Relief comes when
 * `operation_storm_triggered` sets the deficit to 1. The deficit is returned as
 * `firepower_deficit_mult` either way, so a trace reads both numbers.
 *
 * FOG OF WAR: The predictor intentionally underestimates enemy strength.
 * Commanders don't know exact enemy power before engaging. After a failed
 * attack (tracked via last_retreat_from), the fog lifts for that target.
 *
 * Actual combat resolution in attack_resolution_osid.ts uses REAL values.
 * The predictor's optimistic bias means some attacks will fail, and brigades
 * learn through the retreat mechanic.
 *
 * Deterministic: no randomness, no timestamps.
 * Canon: BOT_AI_DESIGN_SPEC.md §3.1.
 */

import type {
    CorpsFrontSector,
    FactionId,
    FormationId,
    FormationState,
    GameState
} from '../../state/game_state.js';
import { getPoliticalControllerOSID } from '../../state/settlement_control.js';
import type { SupplyStateByOsidReport } from '../../state/supply_state_derivation.js';
import { strictCompare } from '../../state/validateGameState.js';
import type { OperationalToCanonicalReverseMap, OsidPopulationMap } from '../../data/operational_data.js';
import type { TerrainScalarsData } from '../../map/terrain_scalars.js';
import { getSeasonalModifiers } from './seasonal_effects.js';
import {
    buildOsidAdjacency,
    munFromOsid,
    type Osid
} from './osid_adjacency.js';
import { getTacticalAdjacentOsids } from './tactical_adjacency.js';
import {
    type OsidEthnicComposition,
    getCoEthnicShare,
    getEthnicDefenseBonus,
} from './ethnic_defense.js';
import { botOrdersPerfTime } from './_perf_profile_bot_orders.js';

// ── Shared combat math ──────────────────────────────────────────────────
import {
    type CombatOutcome,
    getMoraleResistFloor,
    BASE_ATTACKER_LOSS_RATE,
    BASE_DEFENDER_LOSS_RATE,
    MILITIA_DEFENSE_RATIO,
    computeMilitiaDefensePower,
    STACKING_DEFENDER_SUPPORT,
    MAX_ENTRENCHMENT,
    OUTCOME_ATTACKER_MOD,
    OUTCOME_DEFENDER_MOD,
    COHESION_ATTACKER,
    COHESION_DEFENDER,
    getArtillerySuppression,
    getIntelExecutionFrictionMultipliers,
    classifyOutcome,
    computeDefenderPower,
    type OfficerCombatLookup,
    buildTerrainMultByOsid,
    getBombardmentCasualtyMult,
    rankDefendersByPower,
    getPowerRatioCasualtyMult,
    MIN_DEFENSE_FLOOR_FRACTION,
    applyMinimumSectorDefenseFloor,
    MAX_EDGES_PER_BRIGADE,
    REACTIVE_DEFENSE_RATIO,
    DEFENDER_CASUALTY_ENGAGEMENT_CAP,
    bfsDistanceFriendly,
    getReactiveDistanceWeight,
    selectWeightedPrimaryDefender,
    HOME_DEFENSE_REACTIVE_BONUS,
    SECTOR_STANCE_REACTIVE_BONUS,
    getAttackerFirepowerDeficitMult,
} from './combat_math.js';
import { applyCellMilitiaFloor } from './hollow_defender_floor.js';
import { findSectorForEnemyOsid, findSubSegmentForOsid } from './corps_front_sectors.js';
import { getEnclaveGarrisonPower } from './enclave_resilience.js';
import { getSectorPairIntelConfidence } from './sector_intel.js';
import { buildLocalFrontDensityModifierByFormationIdForSector } from './local_front_defense.js';

// Backward-compat re-export
export type PredictedOutcome = CombatOutcome;
export type { CombatOutcome };

// ═══════════════════════════════════════════════════════════════════════════
// Predictor-only constants
// ═══════════════════════════════════════════════════════════════════════════

/**
 * Intel-scaled fog of war.
 * fogMult = FOG_BASE + FOG_INTEL_SCALE * confidence
 *   confidence 0.0 (blind):  0.70 — overconfident, bad predictions
 *   confidence 0.5 (moderate): 0.825 — roughly previous default behavior
 *   confidence 1.0 (fresh):   0.95 — near-perfect picture
 */
const FOG_BASE = 0.70;
const FOG_INTEL_SCALE = 0.25;
/** After retreat, local intel is always good — cap applies. */
const FOG_AFTER_RETREAT_CAP = 0.95;

/** Same uncertainty for organized defenders and enemy dynamic garrison estimates. */
function defenderEstimateFog(state: GameState, attackerOsid: string, sectorId: string | undefined, learned: boolean): number {
    const confidence = sectorId ? getSectorPairIntelConfidence(state, attackerOsid, sectorId) : 0;
    const fog = FOG_BASE + FOG_INTEL_SCALE * confidence;
    return learned ? Math.max(fog, FOG_AFTER_RETREAT_CAP) : fog;
}


/** Predicted outcome → numeric score for bot target scoring. */
export const OUTCOME_SCORE: Record<CombatOutcome, number> = {
    decisive_victory: 100,
    victory: 80,
    costly_victory: 40,
    stalemate: 18,
    repulsed: -50,
    catastrophic: -200
};

function predictorPerfTime<T>(profilePrefix: string | undefined, labelSuffix: string, fn: () => T): T {
    return profilePrefix ? botOrdersPerfTime(`${profilePrefix}${labelSuffix}`, fn) : fn();
}

type RankedDefenderPowers = {
    primary: FormationState;
    totalPower: number;
    powerByFormationId: Map<string, number>;
};

function rankDefendersByPowerWithEntries(
    defenders: FormationState[],
    sector: CorpsFrontSector | null | undefined,
    state: GameState,
    targetOsid: Osid,
    terrainMultByOsid: Record<string, number>,
    artSuppression: number,
    supplyStateByOsid: SupplyStateByOsidReport | null | undefined,
    ethnicBonusFn: (d: FormationState) => number,
    profilePrefix?: string,
    officerLookup?: OfficerCombatLookup,
): RankedDefenderPowers {
    const defenderPowerProfilePrefix = profilePrefix ? `${profilePrefix}.rankDefendersByPower.computeDefenderPower` : undefined;
    const defenderPowerProfileTime = defenderPowerProfilePrefix
        ? <T>(labelSuffix: string, fn: () => T): T => predictorPerfTime(defenderPowerProfilePrefix, labelSuffix, fn)
        : undefined;
    const frontDensityModifierByFormationId = defenders.length > 1 && sector
        ? predictorPerfTime(
            profilePrefix,
            '.rankDefendersByPower.frontDensityIndex',
            () => buildLocalFrontDensityModifierByFormationIdForSector(sector),
        )
        : undefined;
    const scored = predictorPerfTime(
        profilePrefix,
        '.rankDefendersByPower.computeDefenderPower',
        () => defenders.map((formation) => ({
            formation,
            power: computeDefenderPower(
                state,
                formation,
                targetOsid,
                terrainMultByOsid,
                artSuppression,
                supplyStateByOsid,
                ethnicBonusFn(formation),
                defenderPowerProfileTime,
                frontDensityModifierByFormationId,
                officerLookup,
            ),
        })),
    );
    return predictorPerfTime(profilePrefix, '.rankDefendersByPower.sortAndTotal', () => {
        // CODE4: same id tie-break as combat_math.ts rankDefendersByPower.
        const sorted = [...scored].sort((a, b) => (b.power - a.power) || strictCompare(a.formation.id, b.formation.id));
        const totalPower = sorted[0]!.power + sorted.slice(1).reduce(
            (sum, entry) => sum + entry.power * STACKING_DEFENDER_SUPPORT,
            0,
        );
        const powerByFormationId = new Map(scored.map(({ formation, power }) => [formation.id, power]));
        return { primary: sorted[0]!.formation, totalPower, powerByFormationId };
    });
}

function collectDefenderFormationsAtTarget(
    state: GameState,
    targetOsid: Osid,
    attackerFaction: FactionId,
    profilePrefix?: string,
): FormationState[] {
    return predictorPerfTime(profilePrefix, '.defenderFormationScan', () =>
        (Object.values(state.military.formations ?? {}) as FormationState[])
            .filter(f => f.status === 'active' && f.location_osid === targetOsid && f.faction !== attackerFaction)
            .sort((a, b) => strictCompare(a.id, b.id))
    );
}

// ═══════════════════════════════════════════════════════════════════════════
// Types
// ═══════════════════════════════════════════════════════════════════════════

export interface CombatPrediction {
    attacker_power: number;
    defender_power: number;
    power_ratio: number;
    predicted_outcome: CombatOutcome;
    expected_attacker_casualties: number;
    expected_defender_casualties: number;
    attacker_casualty_percent: number;
    defender_casualty_percent: number;
    net_cohesion_attacker: number;
    net_cohesion_defender: number;
    defender_entrenchment: number;
    defender_terrain_mult: number;
    is_counter_attack_opportunity: boolean;
    overextension_risk: number;
    /** Number of neighbors of the target that would be friendly after capture (1 = salient tip, 0 = would be surrounded). Used to avoid cut-off risk. */
    friendly_neighbors_after_capture: number;
    defender_has_brigade: boolean;
    /** True only when an organized defender can physically or reactively contribute at this target. */
    defender_has_reachable_brigade: boolean;
    defender_disrupted: boolean;
    defender_cohesion: number;
    /** The attacker's firepower deficit on the resolver's roster (1 = none). Applied to
     *  `attacker_power` only in a `'priced'` forecast (MASS-DOCTRINE, §75). */
    firepower_deficit_mult: number;
    /** Phase B: sub-segment responsible for defending this OSID (undefined if no sub-segment found). */
    defending_sub_segment_id?: string;
}

// ═══════════════════════════════════════════════════════════════════════════
// Terrain cache (public API for consumers)
// ═══════════════════════════════════════════════════════════════════════════

/**
 * Build defender terrain multiplier cache. Call once per turn.
 * Delegates to shared buildTerrainMultByOsid.
 */
export function buildTerrainCache(
    reverseMap: OperationalToCanonicalReverseMap,
    terrainData?: TerrainScalarsData | null
): Record<string, number> {
    return buildTerrainMultByOsid(reverseMap, terrainData);
}

// ═══════════════════════════════════════════════════════════════════════════
// Public API
// ═══════════════════════════════════════════════════════════════════════════

/**
 * How a forecast treats the attacker's firepower deficit (MASS-DOCTRINE, rulings §75;
 * `fable_consults/14_forecast_gap.md`; Systems Manual "Attack gate: the mass doctrine").
 *
 * - `'by_mass'`: the bot's go or no-go. Men, ground, supply and posture are compared, with
 *   no fire comparison; the deficit is read and returned but not applied. This is the
 *   ARBiH mass and attrition doctrine: low-odds attacks are launched on purpose and are
 *   thrown back by the fire the battle prices. Every bot caller passes it.
 * - `'priced'`: the deficit is applied on the resolver's roster (the sector defenders, else
 *   the primary defender), as `attack_resolution_osid.ts` does in the battle.
 *
 * There is no default, so no caller inherits a pricing by accident.
 */
export type AttackFirePricing = 'by_mass' | 'priced';

/**
 * Predict combat outcome for an attacker brigade vs a target OSID.
 *
 * Uses the same formulas as attack_resolution_osid.ts but with FOG OF WAR:
 * defender power is discounted because commanders don't know exact enemy strength.
 * With `firePricing = 'by_mass'` the attacker's firepower deficit is NOT applied
 * (the doctrine above); it is returned as `firepower_deficit_mult` either way.
 *
 * @param firePricing — whether the attacker's firepower deficit is applied (see {@link AttackFirePricing})
 * @param attackerPosture — override posture to use for attack power ('attack' or 'assault')
 * @param additionalAttackers — other brigades joining the attack (coordination penalty applies)
 */
export function predictCombatOutcome(
    firePricing: AttackFirePricing,
    state: GameState,
    attackerId: FormationId,
    targetOsid: Osid,
    adjacency: Map<Osid, Osid[]>,
    reverseMap: OperationalToCanonicalReverseMap,
    terrainMultByOsid: Record<string, number>,
    attackerPosture?: string,
    additionalAttackers?: FormationId[],
    supplyStateByOsid?: SupplyStateByOsidReport | null,
    osidPopulationMap?: OsidPopulationMap | null,
    slopeByOsid?: Record<string, number> | null,
    ethnicComposition?: OsidEthnicComposition | null,
    profilePrefix?: string,
    officerLookup?: OfficerCombatLookup,
): CombatPrediction | null {
    const attacker = state.military.formations?.[attackerId];
    if (!attacker || attacker.status !== 'active') return null;

    const attackerLoc = attacker.location_osid;
    if (!attackerLoc) return null;

    const neighbors = getTacticalAdjacentOsids(state, attackerLoc as Osid, adjacency);
    if (!neighbors.includes(targetOsid)) return null;

    const attackerFaction = attacker.faction;

    const allAttackerIds = [...new Set([attackerId, ...(additionalAttackers ?? [])])].sort(strictCompare);
    const attackerFormations = allAttackerIds
        .map(id => state.military.formations?.[id])
        .filter((f): f is FormationState => f != null && f.status === 'active'
            && !!f.location_osid && getTacticalAdjacentOsids(state, f.location_osid, adjacency).includes(targetOsid));
    if (attackerFormations.length === 0) return null;

    let defenderFormations: FormationState[] | null = null;
    const getDefenderFormations = (): FormationState[] => {
        defenderFormations ??= collectDefenderFormationsAtTarget(
            state,
            targetOsid,
            attackerFaction,
            profilePrefix,
        );
        return defenderFormations;
    };

    const controller = predictorPerfTime(
        profilePrefix,
        '.controller',
        () => getPoliticalControllerOSID(state, targetOsid, reverseMap),
    );
    const isEnemyControlled = controller !== null && controller !== attackerFaction;

    let defenderPower: number;
    let defenderFormation: FormationState | null = null;
    let defenderHasBrigade = false;
    let defenderHasReachableBrigade = false;
    let defenderDisrupted = false;
    let defenderCohesion = 60;
    let sectorDefBrigades: FormationState[] | null = null;
    let sectorDefHops: Map<string, number> | null = null;
    // Positive-contributor membership for the engaged personnel base and
    // primary metadata. Nominal full-roster power remains unchanged.
    let sectorEligibleBrigadeIds: Set<string> | null = null;
    // Phase B: sub-segment responsible for defending this OSID
    let defendingSubSegmentId: string | undefined;
    let defendingSectorId: string | undefined;
    const artSuppression = predictorPerfTime(
        profilePrefix,
        '.artSuppression',
        () => getArtillerySuppression(attackerFormations, attackerFaction, state),
    );

    // Fog of war: did this brigade previously fail at this target?
    const currentTurn = state.meta?.turn ?? 0;
    const retreatInfo = (attacker as { last_retreat_from?: { osid: string; turn: number } }).last_retreat_from;
    const repulseInfo = (attacker as { last_repulsed_from?: { osid: string; turn: number } }).last_repulsed_from;
    const learnedFromTarget =
        (retreatInfo != null && retreatInfo.osid === targetOsid && currentTurn - retreatInfo.turn <= 3) ||
        (repulseInfo != null && repulseInfo.osid === targetOsid && currentTurn - repulseInfo.turn <= 3);

    const ethBonus = (d: FormationState) => getEthnicDefenseBonus(getCoEthnicShare(targetOsid, d.faction, ethnicComposition));

    // ── Distance-weighted sector defense (mirrors resolver) ─────────
    // Physical defenders at OSID fight at full power. Reserves contribute
    // proportional to BFS distance + home-municipality bonus.
    if (isEnemyControlled) {
        const sector = predictorPerfTime(
            profilePrefix,
            '.sectorLookup',
            () => findSectorForEnemyOsid(state, targetOsid, controller),
        );
        // Phase B: identify which sub-segment is responsible for this OSID
        defendingSectorId = sector?.sector_id;
        const defendingSubSeg = sector ? findSubSegmentForOsid(sector, targetOsid) : undefined;
        defendingSubSegmentId = defendingSubSeg?.sub_segment_id;
        const physicalDefenders = getDefenderFormations();
        const sectorBrigades = predictorPerfTime(
            profilePrefix,
            '.sectorBrigades',
            () => collectSectorDefenseBrigades(
                state, sector, targetOsid, controller!, adjacency, physicalDefenders,
            ),
        );
        if (sectorBrigades.length > 0) {
            defenderHasBrigade = true;
            const { primary, totalPower, powerByFormationId } = predictorPerfTime(
                profilePrefix,
                '.rankDefendersByPower',
                () => rankDefendersByPowerWithEntries(sectorBrigades, sector, state, targetOsid, terrainMultByOsid, artSuppression, supplyStateByOsid, ethBonus, profilePrefix, officerLookup),
            );
            // Fable consult 7 bound (mirrors the resolver): seam brigades only add; the cap and floor average the owning roster.
            const averageRoster = collectAverageDefenseRoster(state, sector, targetOsid, controller!, adjacency, physicalDefenders, sectorBrigades);
            const avgBrigadePower = averageRoster
                ? rankDefendersByPowerWithEntries(averageRoster, sector, state, targetOsid, terrainMultByOsid, artSuppression, supplyStateByOsid, ethBonus, profilePrefix, officerLookup).totalPower / averageRoster.length
                : totalPower / sectorBrigades.length;
            const attackerCount = attackerFormations.length;
            const targetMun = munFromOsid(targetOsid);
            const pc = state.political?.political_controllers ?? {};

            // Per-brigade distance-weighted contribution
            const { physicalPower, effectiveReserves, contributingBrigadeCount, eligibleBrigadeIds, weightById, hopsById } = predictorPerfTime(
                profilePrefix,
                '.sectorDefensePower',
                () => {
                    let physicalPower = 0;
                    let effectiveReserves = 0;
                    let contributingBrigadeCount = 0;
                    const eligibleBrigadeIds = new Set<string>();
                    const weightById = new Map<string, number>();
                    const hopsById = new Map<string, number>();
                    for (const b of sectorBrigades) {
                        const locOsid = (b as { location_osid?: string }).location_osid ?? '';
                        const bPower = powerByFormationId.get(b.id) ?? computeDefenderPower(
                            state,
                            b,
                            targetOsid as Osid,
                            terrainMultByOsid,
                            artSuppression,
                            supplyStateByOsid,
                            ethBonus(b),
                        );
                        const homeMun = munFromOsid((b as { home_osid?: string }).home_osid ?? '');
                        const homeBonus = (homeMun && homeMun === targetMun) ? HOME_DEFENSE_REACTIVE_BONUS : 1.0;
                        if (locOsid === targetOsid) {
                            physicalPower += bPower;
                            weightById.set(b.id, bPower * homeBonus);
                            hopsById.set(b.id, 0);
                            if (bPower * homeBonus > 0) {
                                contributingBrigadeCount += 1;
                                eligibleBrigadeIds.add(b.id);
                            }
                        } else {
                            const hops = bfsDistanceFriendly(locOsid, targetOsid, adjacency, pc, controller!);
                            const distWeight = getReactiveDistanceWeight(hops);
                            const contribution = bPower * distWeight * homeBonus;
                            effectiveReserves += contribution;
                            weightById.set(b.id, contribution);
                            hopsById.set(b.id, hops);
                            if (contribution > 0) {
                                contributingBrigadeCount += 1;
                                eligibleBrigadeIds.add(b.id);
                            }
                        }
                    }
                    return { physicalPower, effectiveReserves, contributingBrigadeCount, eligibleBrigadeIds, weightById, hopsById };
                }
            );
            sectorEligibleBrigadeIds = eligibleBrigadeIds;
            defenderHasReachableBrigade = contributingBrigadeCount > 0;
            // N5 (2026-11-16): same primary as resolution — the in-cell brigade with the
            // largest weight, else the largest weighted contributor (ties: fewer hops, id).
            // Aggregate power/caps/floors stay on the nominal roster.
            const eligiblePrimary = contributingBrigadeCount > 0
                ? selectWeightedPrimaryDefender(sectorBrigades, weightById, hopsById)
                : undefined;

            // Apply sector stance reactive bonus (Layer B)
            const stanceReactiveBonus = SECTOR_STANCE_REACTIVE_BONUS[sector?.sector_stance ?? 'defend'];
            const boostedReserves = effectiveReserves * stanceReactiveBonus;

            const avgReactivePower = avgBrigadePower;
            const reactiveResponse = Math.min(
                boostedReserves,
                attackerCount * avgReactivePower * REACTIVE_DEFENSE_RATIO
            );
            const baseDef = physicalPower + reactiveResponse;
            const minFloor = avgReactivePower * MIN_DEFENSE_FLOOR_FRACTION;
            // Intel-scaled fog: look up sector-pair confidence for this attacker vs defender sector
            const fogMult = defenderEstimateFog(state, attackerLoc, sector?.sector_id, learnedFromTarget);
            const localMilitiaDefensePower = computeMilitiaDefensePower(osidPopulationMap?.get(targetOsid));
            const sectorDefenderPower = applyMinimumSectorDefenseFloor(
                baseDef,
                minFloor,
                contributingBrigadeCount,
            );
            // P3 (§543.3, AWWV_HOLLOW_DEFENDER_MILITIA_FLOOR): mirrors the resolver.
            const defenderFloor = applyCellMilitiaFloor(sectorDefenderPower, localMilitiaDefensePower, physicalDefenders.length > 0);
            // A noncontributing roster is the same militia path as no roster.
            // Do not give its militia a brigade-confidence discount.
            defenderPower = contributingBrigadeCount > 0
                ? defenderFloor * fogMult
                : localMilitiaDefensePower;
            // A paper roster with no physically/reactively contributing brigade
            // resolves as militia. Its remote morale, entrenchment and casualty base
            // cannot supply organized-defender metadata to the forecast.
            defenderHasBrigade = contributingBrigadeCount > 0;
            defenderFormation = defenderHasBrigade ? (eligiblePrimary ?? primary) : null;
            sectorDefBrigades = defenderHasBrigade ? sectorBrigades : null;
            sectorDefHops = defenderHasBrigade ? hopsById : null;
            defenderDisrupted = defenderFormation != null && ((defenderFormation.disrupted_turns ?? 0) > 0 || defenderFormation.disrupted === true);
            defenderCohesion = defenderFormation?.cohesion ?? 60;
        } else {
            const fallbackDefenders = getDefenderFormations();
            if (fallbackDefenders.length > 0) {
                // Brigade at OSID but not in any sector (enclave/garrison edge case)
                // No sector → no intel → blind (confidence 0)
                defenderHasBrigade = true;
                defenderHasReachableBrigade = true;
                const { primary, totalPower } = predictorPerfTime(
                    profilePrefix,
                    '.rankDefendersByPower',
                    () => rankDefendersByPower(fallbackDefenders, state, targetOsid, terrainMultByOsid, artSuppression, supplyStateByOsid, ethBonus),
                );
                const noSectorFog = defenderEstimateFog(state, attackerLoc, undefined, learnedFromTarget);
                defenderPower = applyCellMilitiaFloor(totalPower, computeMilitiaDefensePower(osidPopulationMap?.get(targetOsid)), true) * noSectorFog;
                defenderFormation = primary;
                defenderDisrupted = ((defenderFormation as { disrupted_turns?: number }).disrupted_turns ?? 0) > 0 || defenderFormation.disrupted === true;
                defenderCohesion = defenderFormation.cohesion ?? 60;
            } else {
                // Truly undefended: no sector, no brigade — militia ghost only
                defenderPower = computeMilitiaDefensePower(osidPopulationMap?.get(targetOsid));
            }
        }
    } else {
        const fallbackDefenders = getDefenderFormations();
        if (fallbackDefenders.length > 0) {
            // Not enemy-controlled territory but enemy brigade present — no sector intel available
            defenderHasBrigade = true;
            defenderHasReachableBrigade = true;
            const { primary, totalPower } = predictorPerfTime(
                profilePrefix,
                '.rankDefendersByPower',
                () => rankDefendersByPower(fallbackDefenders, state, targetOsid, terrainMultByOsid, artSuppression, supplyStateByOsid, ethBonus),
            );
            const noSectorFog2 = defenderEstimateFog(state, attackerLoc, undefined, learnedFromTarget);
            defenderPower = totalPower * noSectorFog2;
            defenderFormation = primary;
            defenderDisrupted = ((defenderFormation as { disrupted_turns?: number }).disrupted_turns ?? 0) > 0 || defenderFormation.disrupted === true;
            defenderCohesion = defenderFormation.cohesion ?? 60;
        } else {
            return null;
        }
    }

    // Enclave garrison: organized civilian defense (same as resolver)
    const garrisonPower = getEnclaveGarrisonPower(
        state, targetOsid, osidPopulationMap?.get(targetOsid) ?? 0, attackerFaction
    );
    // The owner extended the existing confidence rule to this enemy estimate.
    // Apply it once to the full garrison estimate; actual battle power is unchanged.
    const garrisonFog = isEnemyControlled && garrisonPower > 0
        ? defenderEstimateFog(state, attackerLoc, defendingSectorId, learnedFromTarget)
        : 1;
    defenderPower += garrisonPower * garrisonFog;
    // Coalition geography is public; this is not hidden enemy OPSEC.
    defenderPower *= getPostWashingtonJointPressureMultiplier(state, controller, attackerFaction, targetOsid);

    const targetSlope = slopeByOsid?.[targetOsid] ?? 0;
    const seasonal = getSeasonalModifiers(currentTurn, state.meta?.scenario_start_date, targetSlope);
    const targetTerrainMult = terrainMultByOsid[targetOsid] ?? 1.0;
    // Known own-force execution friction is not enemy fog. Keep the latter's
    // existing discount and do not inspect hidden defender OPSEC here.
    const ownExecutionMult = getIntelExecutionFrictionMultipliers(
        getAttackIntelConfidence(state, attackerFormations[0]?.location_osid ?? attackerLoc, defendingSectorId, targetOsid),
        false,
    ).attackerPowerMult;
    // MASS-DOCTRINE (§75): read on the resolver's roster (attack_resolution_osid.ts, the
    // `getAttackerFirepowerDeficitMult` call before its `computeAttackForcePower`); applied
    // only when the caller asks for a priced forecast.
    const firepowerDeficitMult = getAttackerFirepowerDeficitMult(
        state, attackerFormations,
        sectorDefBrigades ?? (defenderFormation ? [defenderFormation] : []),
        sectorDefBrigades ? sectorDefHops : null,
    );
    const attackerPower = predictorPerfTime(
        profilePrefix,
        '.attackerPower',
        () => computeAttackForcePower(
            state, attackerFormations, targetOsid, adjacency, targetTerrainMult,
            seasonal.attack_mult, supplyStateByOsid,
            attackerPosture ? new Map([[attackerId, attackerPosture]]) : undefined,
            firePricing === 'priced' ? firepowerDeficitMult : 1,
        ) * ownExecutionMult,
    );
    defenderPower *= seasonal.defense_mult;

    const powerRatio = defenderPower <= 0 ? 10 : attackerPower / defenderPower;
    let predicted = classifyOutcome(powerRatio);

    // Morale resistance: downgrade costly_victory to stalemate if defender morale is high.
    // calib2 s10 (§213, OFF-CELL-ABSORPTION consistency): the resolver lets only a defender
    // standing ON the target absorb (attack_morale_absorption.ts ~121), so the forecast reads
    // the same condition. Off-cell, the downgrade refused orders for battles the resolver
    // would flip (Čajniče brigade at Batotići t7-10; the link-up's 280th-283rd at t20).
    const defenderMorale = defenderFormation?.morale ?? 60;
    const defenderFactionId = defenderFormation?.faction as string ?? '';
    if (defenderFormation && defenderFormation.location_osid === targetOsid
        && predicted === 'costly_victory' && defenderMorale >= getMoraleResistFloor(defenderFactionId)) {
        predicted = 'stalemate';
    }

    const {
        personnelAttacker,
        personnelDefender,
        expectedAttCas,
        expectedDefCas,
    } = predictorPerfTime(profilePrefix, '.casualties', () => {
        const personnelAttacker = attackerFormations.reduce((s, a) => s + (a.personnel ?? 0), 0);
        // Only positive contributors form the engaged casualty base. The full
        // roster remains available for nominal power/diagnostics.
        const eligibleIdsForCasualties = sectorEligibleBrigadeIds;
        const engagedDefenders = sectorDefBrigades && eligibleIdsForCasualties
            ? sectorDefBrigades.filter((b) => eligibleIdsForCasualties.has(b.id))
            : sectorDefBrigades;
        const rawPersonnelDefender = engagedDefenders && engagedDefenders.length > 0
            ? engagedDefenders.reduce((s, b) => s + (b.personnel ?? 0), 0)
            : defenderFormation ? (defenderFormation.personnel ?? 0) : 5000 * MILITIA_DEFENSE_RATIO;
        // The resolver applies this engagement cap unconditionally (single
        // defender and militia included); mirror that here.
        const personnelDefender = Math.min(rawPersonnelDefender, personnelAttacker * DEFENDER_CASUALTY_ENGAGEMENT_CAP);
        const bombardmentMult = getBombardmentCasualtyMult(attackerFormations, attackerFaction, state);
        const [attCasMult, defCasMult] = getPowerRatioCasualtyMult(powerRatio);
        const baseAttCas = personnelAttacker * BASE_ATTACKER_LOSS_RATE * (OUTCOME_ATTACKER_MOD[predicted] ?? 1) * attCasMult;
        const baseDefCas = personnelDefender * BASE_DEFENDER_LOSS_RATE * (OUTCOME_DEFENDER_MOD[predicted] ?? 1) * bombardmentMult * defCasMult;
        const expectedAttCas = Math.max(0, Math.round(baseAttCas));
        const expectedDefCas = Math.max(0, Math.round(baseDefCas));
        return { personnelAttacker, personnelDefender, expectedAttCas, expectedDefCas };
    });

    const defEntTurns = defenderFormation
        ? Math.min(MAX_ENTRENCHMENT, (defenderFormation as { entrenchment_turns?: number }).entrenchment_turns ?? 0)
        : 0;

    const isCounterAttack = false;

    const { enemyAdj, friendlyNeighborsAfterCapture } = predictorPerfTime(profilePrefix, '.overextension', () => {
        const targetNeighbors = getTacticalAdjacentOsids(state, targetOsid as Osid, adjacency);
        let enemyAdj = 0;
        for (const n of targetNeighbors) {
            const c = getPoliticalControllerOSID(state, n, reverseMap);
            if (c !== null && c !== attackerFaction) enemyAdj++;
        }
        const friendlyNeighborsAfterCapture = targetNeighbors.length - enemyAdj;
        return { enemyAdj, friendlyNeighborsAfterCapture };
    });

    return {
        attacker_power: attackerPower,
        defender_power: defenderPower,
        power_ratio: powerRatio,
        predicted_outcome: predicted,
        expected_attacker_casualties: expectedAttCas,
        expected_defender_casualties: expectedDefCas,
        attacker_casualty_percent: personnelAttacker > 0 ? expectedAttCas / personnelAttacker : 0,
        defender_casualty_percent: personnelDefender > 0 ? expectedDefCas / personnelDefender : 0,
        net_cohesion_attacker: COHESION_ATTACKER[predicted] ?? 0,
        net_cohesion_defender: COHESION_DEFENDER[predicted] ?? 0,
        defender_entrenchment: defEntTurns,
        defender_terrain_mult: terrainMultByOsid[targetOsid] ?? 1.0,
        is_counter_attack_opportunity: isCounterAttack,
        overextension_risk: enemyAdj,
        friendly_neighbors_after_capture: friendlyNeighborsAfterCapture,
        defender_has_brigade: defenderHasBrigade,
        defender_has_reachable_brigade: defenderHasReachableBrigade,
        defender_disrupted: defenderDisrupted,
        defender_cohesion: defenderCohesion,
        firepower_deficit_mult: firepowerDeficitMult,
        defending_sub_segment_id: defendingSubSegmentId,
    };
}

/**
 * Convenience: predict outcome for every adjacent enemy OSID.
 * Returns array sorted by power_ratio descending (best opportunities first).
 * Every caller is a bot gate, so it forecasts by mass (MASS-DOCTRINE, §75).
 */
export function predictAllAdjacentTargets(
    state: GameState,
    attackerId: FormationId,
    adjacency: Map<Osid, Osid[]>,
    reverseMap: OperationalToCanonicalReverseMap,
    terrainMultByOsid: Record<string, number>,
    attackerPosture?: string,
    supplyStateByOsid?: SupplyStateByOsidReport | null,
    osidPopulationMap?: OsidPopulationMap | null,
    slopeByOsid?: Record<string, number> | null,
    ethnicComposition?: OsidEthnicComposition | null
): Array<{ osid: Osid; prediction: CombatPrediction }> {
    const attacker = state.military.formations?.[attackerId];
    if (!attacker || attacker.status !== 'active') return [];
    const loc = attacker.location_osid;
    if (!loc) return [];
    const factionId = attacker.faction;

    const results: Array<{ osid: Osid; prediction: CombatPrediction }> = [];

    for (const n of getTacticalAdjacentOsids(state, loc as Osid, adjacency)) {
        const controller = getPoliticalControllerOSID(state, n, reverseMap);
        if (controller === null || controller === factionId) continue;
        const pred = predictCombatOutcome('by_mass', state, attackerId, n, adjacency, reverseMap, terrainMultByOsid, attackerPosture, undefined, supplyStateByOsid, osidPopulationMap, slopeByOsid, ethnicComposition);
        if (pred) results.push({ osid: n, prediction: pred });
    }

    results.sort((a, b) => {
        if (b.prediction.power_ratio !== a.prediction.power_ratio) return b.prediction.power_ratio - a.prediction.power_ratio;
        return strictCompare(a.osid, b.osid);
    });

    return results;
}
