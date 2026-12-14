/**
 * Pre-planned operations injected at scenario start (VRS + ARBiH).
 *
 * These opening operations are explicit scenario-shaping data with
 * multi-axis structure: named brigades, JNA phantom support, and
 * historically-accurate objective chains.
 *
 * All operations are player-initiated: they start in 'planning' phase
 * and the player must execute them. Operations with `available_from`
 * are deferred until the specified turn.
 */

import type {
    CorpsCommandState,
    CorpsOperation,
    FactionId,
    FormationId,
    FormationState,
    GameState,
    OperationAxis,
    SettlementId,
} from '../../state/game_state.js';
import { munFromOsid, type Osid } from './osid_adjacency.js';
import { getPoliticalControllerOSID, type PoliticalControllerReadState } from '../../state/settlement_control.js';
import { strictCompare } from '../../state/validateGameState.js';
import { selectStaffControlledFactions } from '../bot/staff_control.js';
import { assignOperationCommander } from './officer_system.js';
import { isEligibleOperationFormation, MIN_ATTACK_PERSONNEL } from '../../state/formation_constants.js';
import { isSectorAssignmentExemptCorpsId } from './corps_front_sectors_constants.js';
import { getFormationCorpsId } from './corps_sector_partition.js';
import {
    canEliteLoanReachCorpsTerritory,
    deployEliteLoan,
    isEliteAvailableForLoan,
} from './army_reserve_system.js';
import {
    validateOpAtInjection,
    collectOpInjectionWarnings,
    hasBlockingOpInjectionWarnings,
} from './operation_validation.js';
import type { OpInjectionWarning } from './operation_validation.js';
import {
    buildCorpsOperation,
    derivePrimarySectorForBrigades,
    hasActiveOperation,
} from './corps_operation_helpers.js';
import {
    ensureHistoricalOperationAuthorizationReview,
    getAcceptedHistoricalOperationAuthorizationTurn,
    historicalOperationAuthorizationAction,
} from './historical_operation_authorization.js';
import { resolveOperationFormation } from './operation_formation_resolver.js';
import { isOutsideQueuePrestageGateSyncEnabled } from './outside_queue_prestage_gate_sync.js';
import { isPrestageStagingHeldEnabled } from './prestage_staging_held.js';
import { isCommanderOutsideQueueReservationEnabled } from './commander_outside_queue_reservation.js';
import { getOperationAuthorizedDestinations } from './brigade_routine_scope.js';
import type { OperationalToCanonicalReverseMap } from '../../data/operational_data.js';
import { isFriendlyFaction } from '../early_war/alliance_update.js';
import { isOperationObjectiveHostile } from './operation_objective_hostility.js';
import { computeMultiAxisPlanningDuration } from './sector_offensive_axis_helpers.js';
import { isEliteAuthoredForHistoricalOperation } from './historical_elite_reservations.js';
import { isCorpsBoundByOct1995Ceasefire, isFactionBoundByOct1995Ceasefire } from './oct1995_ceasefire.js';
import { corpsHoldForbidsNewPlans } from './stance_matter_holds.js';
import {
    emitPreplannedEligibilityRecord,
    isReasonCodeTopicEnabled,
} from './reason_code_debug.js';
// Graz truce imports removed: east Herzegovina truce is handled by sector_offensive
// on operation completion (graz_east_herzegovina_active_turn), not by injection.

// ═══════════════════════════════════════════════════════════════════════════
// Pre-planned operation definitions
// ═══════════════════════════════════════════════════════════════════════════

export interface AxisDef {
    axis_id: string;
    name: string;
    brigades: FormationId[];
    objectives: string[];
    staging_osid?: string;
    minimum_staged_brigades?: number;
    minimum_forward_brigades?: number;
}

export interface PrePlannedOp {
    corps: string;
    faction: FactionId;
    name: string;
    axes: AxisDef[];
    /** Fallback staging for the operation (used when axis doesn't specify one). */
    staging_osid: string;
    /** Minimum turn before this op can be injected (default: 0). */
    available_from?: number;
    /** Turn from which reserved Army-HQ formations begin their concentration march. */
    prestage_from?: number;
    /** Turn on which this dated plan enters its corps queue. */
    enqueue_from?: number;
    /** Override attack threshold — brigades attack even at worse predicted outcomes. */
    min_attack_outcome?: CorpsOperation['min_attack_outcome'];
    /** Planning duration override — gives brigades time to march to staging. */
    planning_duration?: number;
    /** Live-roster floor required to admit and retain the operation. */
    minimum_viable_participants?: number;
    /** Active, attack-capable authored formations required before planning may transition to execution. */
    minimum_assembled_participants?: number;
    execution_attack_power_mult?: number;
    coordinated_advance?: boolean;
    sync_operation_name?: string;
    /** Optional faction-wide Army HQ donor pool for a historically HQ-directed operation. */
    army_hq_op_id?: string;
    /**
     * Turn from which a live operation of this plan stands down: the lifecycle ends it
     * (`manual_termination`) and its roster returns to its corps. Used by a hold whose
     * purpose has a known end, so a borrowed brigade goes home.
     */
    stand_down_from?: number;
    /**
     * A defensive hold that stands outside the corps' authored-op queue (calib2 apr1994, §205.4;
     * registered defect HOLD-OCCUPIES-AUTHORED-SLOT). It never enters `queued_operations`, it is
     * injected on its own date by `injectOutsideAuthoredQueueHolds`, and while live it does not
     * occupy the authored slot, so the corps' queued chain runs beside it. Use it only on a hold
     * (`min_attack_outcome: 'decisive_victory'` plus `stand_down_from`). Opt-in: a plan without
     * it keeps the legacy sequential slot-0 behaviour, so existing trajectories are unchanged.
     */
    outside_authored_queue?: boolean;
    /**
     * FORECAST-IGNORES-EXECUTION-MULT (§258, opt-in): when true, the planning readiness
     * forecast (`axisHasExecutableOpeningAttack`) scales the predicted power ratio by this
     * plan's clamped `execution_attack_power_mult`, so the forecast and the resolution read
     * the same attack. Read from the catalog only, never written to state. Unflagged plans
     * keep today's forecast exactly.
     */
    forecast_uses_execution_mult?: boolean;
}

export interface PrePlannedOperationInjectionOptions {
    /** Limit injection to one faction, used by live desktop player campaigns. */
    faction?: FactionId;
}

const MIN_OPERATION_PARTICIPANTS = 2;

function createPrePlannedAxis(
    brigades: FormationId[],
    objectives: string[],
    stagingOsid?: string,
): OperationAxis {
    const assignedBrigades = [...brigades];
    const mainBrigade = assignedBrigades[0];
    const supportBrigades = assignedBrigades.slice(1).sort(strictCompare);
    return {
        axis_id: 'main',
        name: 'Main Advance',
        assigned_brigades: assignedBrigades,
        ...(mainBrigade && { main_brigade: mainBrigade }),
        ...(supportBrigades.length > 0 && { support_brigades: supportBrigades }),
        objectives,
        current_objective_index: 0,
        status: 'executing',
        failure_count: 0,
        consecutive_failures_on_current: 0,
        momentum: 0,
        attack_attempt_count: 0,
        objective_capture_count: 0,
        movement_only_execution_turns: 0,
        idle_execution_turn_streak: 0,
        ...(stagingOsid && { staging_osid: stagingOsid }),
    };
}

const VRS_PRE_PLANNED: PrePlannedOp[] = [
    {
        corps: 'vrs_east_bosnian',
        faction: 'RS',
        name: 'Operation Koridor',
        staging_osid: 'op:bijeljina:dvorovi_2',
        min_attack_outcome: 'repulsed',
        // planning_duration:9 — brcko_corridor brigades stage at donji_rahic (RS init, adjacent
        // to krepsic). March from dvorovi_2/bukovica_donja to donji_rahic takes ~8 turns via
        // crnjelovo_donje→brezovo_polje_selo_2→potocari_2→brcko(city)→donji_rahic. Op fires
        // after force_staging assembly gate (60%) clears at donji_rahic → brigades adjacent to
        // krepsic at execution time. Previous staging at crnjelovo_donje caused zero_eligible_axis:
        // posavina_flank readiness triggered multi-axis execution before brcko_corridor brigades
        // completed their march past brcko(city) to donji_rahic (the only RS-side approach to krepsic).
        planning_duration: 9,
        axes: [
            {
                axis_id: 'brcko_corridor',
                name: 'Brcko Corridor',
                brigades: [
                    'rs_1st_semberija_light_infantry',
                    'rs_2nd_semberija_light_infantry',
                    'rs_1st_bijeljina_light_infantry_panthers',
                    'jna_17th_corps_tg',
                ],
                objectives: [
                    'op:brcko:krepsic',
                    'op:brcko:skakava_donja',
                ],
                staging_osid: 'op:brcko:donji_rahic',
            },
            {
                axis_id: 'posavina_flank',
                name: 'Posavina Flank',
                brigades: [
                    'rs_3rd_posavina_light_infantry',
                    'rs_1st_posavina_infantry',
                    'rs_2nd_posavina_light_infantry',
                ],
                objectives: [
                    'op:bosanski_samac:samac_2',
                    'op:modrica:modrica',
                    'op:modrica:garevac_2',
                    'op:derventa:derventa_2',
                    'op:bosanski_brod:brod',
                ],
                staging_osid: 'op:bosanski_samac:crkvina_2',
            },
        ],
    },
    {
        corps: 'vrs_east_bosnian',
        faction: 'RS',
        name: 'Operation Majevica',
        staging_osid: 'op:ugljevik:zabrdje_2',
        min_attack_outcome: 'repulsed',
        // calib-oct95ai bundle 1 (rulings §414.4, §230): calibration assumption, not a sourced
        // figure. On the B1′+E1 base the Teočak 255th is no longer bled to 100 men by the t1/t5
        // Zvornik battles (the E1 defect fix), so the 2nd Majevica's t11 attack on Jasikovac reads
        // 0.62 (repulsed) instead of the line's 2.91, and the op ends at its failure cap at t16
        // with neither objective. The multiplier stands for the East Bosnian Corps' artillery
        // massed on the two Trnova villages; the forecast reads the same attack (§258).
        execution_attack_power_mult: 2.25,
        forecast_uses_execution_mult: true,
        // 2026-08-24 coverage lane. jasikovac and srednja_trnova_2 are painted RS at ALL FOUR
        // checkpoints yet were objectives of NO operation, so nothing ever attacked them and they
        // held their turn-0 Bosniak-majority assignment for 188 weeks (32 of the 37 jan1993
        // mismatches are frozen this way — see 20260824_JAN1993_FROZEN_CELL_ANALYSIS.md).
        //
        // Separate op rather than a third Koridor axis on purpose: Koridor's multi-axis readiness
        // gate is documented above as order-sensitive (posavina_flank firing before brcko_corridor
        // finished its march caused zero_eligible_axis), and Brcko is a load-bearing anchor.
        //
        // Chain is adjacency-valid at every link (verified against buildOsidAdjacency):
        //   zabrdje_2 (RS t0) -> jasikovac -> srednja_trnova_2
        // All three Majevica brigades are homed in-sector and uncommitted to any other op.
        //
        // ENCLAVE GUARD: both objectives border op:ugljevik:teocak_krstac_2. Teocak MUST HOLD
        // (canon H1.8). Teocak is deliberately NOT an objective; verify it still holds after any
        // run that includes this op.
        axes: [
            {
                axis_id: 'majevica_trnova',
                name: 'Majevica — Trnova',
                brigades: [
                    'rs_1st_majevica_light_infantry',
                    'rs_2nd_majevica_light_infantry',
                    'rs_3rd_majevica_infantry',
                ],
                objectives: [
                    'op:ugljevik:jasikovac',
                    'op:ugljevik:srednja_trnova_2',
                ],
                staging_osid: 'op:ugljevik:zabrdje_2',
            },
        ],
    },
    {
        corps: 'vrs_drina',
        faction: 'RS',
        name: 'Operation Drina',
        staging_osid: 'op:zvornik:kozluk_2',
        axes: [
            {
                axis_id: 'zvornik_sweep',
                name: 'Zvornik Sweep',
                brigades: [
                    'rs_1st_zvornik',
                    'rs_1st_birac',
                ],
                objectives: [
                    'op:zvornik:zvornik',
                    'op:zvornik:novo_selo',
                    'op:zvornik:krizevici',
                    'op:zvornik:donja_kamenica',
                ],
                staging_osid: 'op:zvornik:kozluk_2',
            },
            {
                axis_id: 'bratunac_vlasenica',
                name: 'Bratunac-Vlasenica',
                brigades: [
                    'rs_1st_bratunac',
                    'rs_1st_vlasenica',
                    'rs_1st_milii',
                ],
                objectives: [
                    'op:bratunac:bratunac_2',
                    'op:bratunac:glogova',
                    'op:vlasenica:vlasenica_2',
                ],
                staging_osid: 'op:bratunac:slapasnica',
            },
            // The `upper_drina_approaches` axis (rs_visegrad_brigade -> Miljeno,
            // Podkozara Donja) was DROPPED by the 2026-12-05 broader bright-line
            // panel (8/8; orchestrator ruling §217; record in the §6 table of
            // SENSITIVE_HISTORY_DESIGN_GATE.md). No source puts the Višegrad
            // Brigade in Čajniče. Miljeno stays only on Operation Foca's
            // `cajnice_south`. The axis returns only with a source and a new panel.
        ],
    },
    {
        corps: 'vrs_drina',
        faction: 'RS',
        name: 'Operation Podrinje Sweep',
        staging_osid: 'op:rogatica:stara_gora',
        min_attack_outcome: 'repulsed',
        axes: [
            {
                axis_id: 'rogatica_sokolac',
                name: 'Rogatica-Sokolac',
                brigades: [
                    'rs_1st_vlasenica',
                    'rs_5th_podrinje',
                    'rs_1st_podrinje',
                ],
                objectives: [
                    'op:rogatica:rogatica_2',
                    'op:rogatica:kovanj',
                    'op:rogatica:kramer_selo_2',
                    'op:sokolac:knezina_2',
                    'op:sokolac:meljine_2',
                    'op:hanpijesak:godjenje_2',
                    'op:hanpijesak:nevacka_3',
                ],
                staging_osid: 'op:rogatica:stara_gora',
            },
            {
                axis_id: 'kalesija_seher',
                name: 'Kalesija Seher',
                brigades: ['rs_1st_zvornik'],
                objectives: ['op:kalesija:seher_2'],
                staging_osid: 'op:zvornik:krizevici',
            },
            {
                axis_id: 'srebrenica_ring',
                name: 'Srebrenica Ring',
                brigades: [
                    'rs_1st_bratunac',
                    'rs_1st_milii',
                    'rs_1st_birac',
                ],
                // BROKEN AXIS — never fires. DO NOT FIX without addressing cascade coupling below.
                // slapasnica NOT adj vranesevici (Sacred Rule 3 violation) → axis produces zero effects.
                // Obadi is deliberately excluded: the January painter keeps it in the RBiH
                // high-water position, while brezovice_2 is already authored RS at initialization.
                // R24 2026-05-25: replaced with valid chain slapasnica→donji_potocari_2→milacevici→srebrenica_2
                //   →ljeskovik_2→sulice_2. Result: Srebrenica correctly RS (+6 OSIDs), BUT reversed the R22
                //   bosansko_grahovo/Sipovo HRHB cascade (−6 large-area HRHB OSIDs). Net: −0.70pp REGRESSION.
                //   REVERTED (commit 82a8e2c9-era context). The two cascades are mutually incompatible at
                //   current sim state. Fix Srebrenica only after decoupling from VRS 2nd Krajina brigade states.
                objectives: [
                    'op:bratunac:vranesevici',
                    'op:bratunac:zapolje_2',
                    'op:srebrenica:mala_daljegosta_2',
                    'op:srebrenica:brezovice_2',
                ],
                staging_osid: 'op:bratunac:slapasnica',
            },
        ],
    },
    {
        corps: 'vrs_drina',
        faction: 'RS',
        name: 'Operation Pracha River',
        staging_osid: 'op:rogatica:stara_gora',
        available_from: 41,
        min_attack_outcome: 'repulsed',
        // The May-June tactical group concentrated enough force to reduce both
        // the Prača corridor and the small Višegrad bridgehead. These remain
        // ordinary attacks; the multiplier represents the authored operational
        // concentration, not a control transfer.
        execution_attack_power_mult: 2.75,
        coordinated_advance: true,
        // The Main Staff's 1st Guards joined TG Višegrad after Cerska and
        // before Lukavac (BB2 printed p.390). Begin its concentration as the
        // Cerska operation ends; a live commitment still owns its movement.
        prestage_from: 56,
        planning_duration: 10,
        axes: [
            {
                axis_id: 'pracha_encirclement',
                name: 'Prača Encirclement',
                brigades: [
                    'rs_1st_zvornik',
                    'rs_5th_podrinje',
                ],
                // BB2 p.390: May–Jun 1993 TG "Višegrad" (Drina Corps), Prača River offensive.
                // Staging stara_gora (RS init) adj brcigovo; brcigovo adj sopotnica;
                // sopotnica adj ustipraca_2.
                // All three objectives painted RBiH Jan 1993. ustipraca_2 terminus: non-chain neighbors RS-painted.
                // slatina_2 excluded — adj gorazde_2, cascade risk (belongs to Op Zvezda 94, Apr 1994).
                // available_from=41: gates past the January 1993 checkpoint;
                // shared Cerska formations defer the assembled assault to May.
                objectives: [
                    'op:rogatica:brcigovo',
                    'op:gorazde:ustipraca_2',
                ],
                staging_osid: 'op:rogatica:stara_gora',
            },
            {
                axis_id: 'sopotnica_pressure',
                name: 'Sopotnica Pressure',
                brigades: ['rs_1st_guards_motorized', 'rs_1st_birac', 'rs_1st_podrinje'],
                objectives: ['op:gorazde:sopotnica', 'op:gorazde:slatina_2'],
                staging_osid: 'op:rogatica:varosiste_2',
            },
            {
                axis_id: 'visegrad_bridgehead',
                name: 'Višegrad Bridgehead',
                brigades: [
                    'rs_visegrad_brigade',
                    'rs_1st_bratunac',
                ],
                // Both cells were still in the ARBiH bridgehead at the January
                // checkpoint and were reduced during the later Prača campaign.
                // Stara Gora directly adjoins Medjedja; Medjedja adjoins Drinsko.
                objectives: [
                    'op:visegrad:medjedja_2',
                    'op:visegrad:drinsko',
                ],
                staging_osid: 'op:rogatica:stara_gora',
                minimum_staged_brigades: 2,
            },
        ],
    },
    {
        // Operation Zvezda 94 — VRS Drina Corps spring 1994 offensive on Goražde safe area.
        // Historically: Drina Corps tactical groups pressed from the east and south, reaching
        // outskirts of Goražde town (BB2 p.289). Fires after Op Pracha River (w41) completes
        // and frees brigades. Planning authority opens at w93 so the columns can
        // assemble before the late-March offensive and the w104 April checkpoint.
        //
        // Staging: the Main Staff group and Drina locals assemble on the
        // northern Rogatica shoulder. Fresh Drina Corps formations provide
        // the mass on the cutoff and western axes while the Army-HQ group
        // drives the principal contraction of the enclave.
        // Objectives: slatina_2 (RBiH-painted, adj gorazde_2 — encirclement approach);
        //             sopotnica (RBiH-painted, adj slatina_2 — pocket tightener; skipped if already RS);
        //             ustipraca_2 (RBiH-painted, adj sopotnica — closes the remaining corridor)
        // gorazde_2 excluded: cascade risk documented in Op Pracha River comment (line 233).
        // Sacred Rule checks: staging adj first objective ✓; no painted-opposite objectives ✓;
        //   1st/5th Podrinje finish Op Pracha River ~w55-60, then ~36w gap before Zvezda 94 opens at w96 ✓.
        //   They end Op Pracha River in the Prača corridor, 2-3 hops from podkozara_donja_2 staging ✓.
        corps: 'vrs_drina',
        faction: 'RS',
        name: 'Operation Zvezda 94',
        staging_osid: 'op:gorazde:podkozara_donja_2',
        available_from: 93,
        prestage_from: 79,
        min_attack_outcome: 'repulsed',
        // Main Staff artillery, engineering, and command concentration. This
        // modifies combat power only; every objective still requires a battle.
        execution_attack_power_mult: 3,
        // calib2 apr1995-c (rulings §230.4a, §258): calibration assumption (owner directive
        // 2026-11-05). With flag C Ustiprača falls early and the 802nd holds Slatina; the
        // forecast without the multiplier finds no executable opening attack and the op ends
        // zero_eligible_axis at t101, so Slatina (painted RS at April 1994) stays RBiH.
        forecast_uses_execution_mult: true,
        // The two Main Staff assault formations are the irreducible attack
        // group. Local Drina Corps formations join when the live front and
        // route state permit, but their absence must not cancel the offensive.
        minimum_viable_participants: 2,
        // calib2 apr1994 b2 (rulings §230.4a, §250): calibration assumption (owner directive
        // 2026-11-05), not a sourced roster. Only the 65th and 5th Podrinje join on this
        // head, so a three-formation assembly bar holds the op in planning to w104; two
        // assembled formations and a five-week preparation open it about w98.
        minimum_assembled_participants: 2,
        // The formations pre-stage before the Drina command slot opens; the
        // preparation budget lets both converging columns assemble.
        planning_duration: 5,
        // UNADOPTED calibrated modeling assumption: the still-open northern
        // shoulder and strong Ustiprača cutoff are reduced by the existing
        // Army-HQ pair before Slatina, while the local Drina brigades turn on
        // the earlier Višegrad bridgehead. This is inference, not an attested
        // exact operation/date or a guaranteed capture. Ordinary authority,
        // readiness, routes, and combat remain binding.
        axes: [
            {
                axis_id: 'gorazde_encirclement',
                name: 'Goražde Encirclement',
                // UNADOPTED model assumption: moving the existing Guards to the
                // northern contraction is not an exact historical attribution
                // and does not guarantee capture. No other term changes.
                brigades: [
                    // Main Staff allocation for scenario balance. BB2 supports
                    // higher-HQ concentration at Zvezda, not these exact unit names.
                    'rs_65th_protection_motorized_regiment',
                    'rs_5th_podrinje',
                    'rs_1st_guards_motorized',
                    // calib2 apr1994 z2 (§230.4a): calibration assumption (owner directive
                    // 2026-11-05), not a sourced roster. The 1st Podrinje (idle at Stara
                    // Gora) adds weight; probe z1 read 0.31 for the 65th + 5th Podrinje.
                    'rs_1st_podrinje',
                    // calib2 apr1994 z3 (rulings §230.4a): calibration assumption (owner directive
                    // 2026-11-05), not a sourced roster. The Višegrad bridgehead axis has no enemy
                    // objective left by t93, so its two brigades were dropped; here they add weight
                    // (z2 read 0.42 against Ustiprača without them).
                    'rs_visegrad_brigade',
                    'rs_1st_bratunac',
                ],
                // The northern shoulder presses south through Sopotnica, clears
                // the still-enemy Brcigovo shoulder and Ustipraca cutoff, then
                // contracts on Slatina. The Army-HQ reserve is not routed around
                // the eastern side of the enclave before the attack begins.
                objectives: [
                    'op:gorazde:sopotnica',   // RBiH-painted; first northern contraction
                    'op:rogatica:brcigovo',   // still enemy after failed Pracha
                    'op:gorazde:ustipraca_2', // strong cut-off position
                    'op:gorazde:slatina_2',   // RBiH-painted; adj gorazde_2 — chokepoint
                    'op:visegrad:medjedja_2', // z3: the former Visegrad Bridgehead objectives,
                    'op:visegrad:drinsko',    // last; RS before t93 on the historical path
                ],
                // The current failed Pracha leaves Brcigovo enemy. This UNADOPTED
                // calibration staging on the existing friendly Rogatica shoulder is
                // modeling inference, not an attested exact stage or date. Ordinary
                // routes, elite-loan/authority, readiness, defensive obligations, and
                // actual combat remain binding.
                // calib2 apr1994 b2 (§250): calibration assumption (owner directive 2026-11-05).
                // Varošište touches Ustiprača only across a 0.039 gap, so it is never a
                // front edge (FRONT_EDGE_MAX_GAP 0.0003) and the staged-brigade gate counted
                // nobody. Sopotnica (RS from the Prača attack, t62) shares a border with both
                // Ustiprača and Slatina.
                staging_osid: 'op:gorazde:sopotnica',
                minimum_staged_brigades: 1,
                minimum_forward_brigades: 1,
            },
            // calib2 apr1994 z3: the Visegrad Bridgehead axis (the 1st Bratunac and the Višegrad
            // brigade from Stara Gora on Međeđa and Drinsko; BB2 p.390 supports reducing the
            // earlier bridgehead, the dated roster and route were a calibrated inference) is
            // merged into the encirclement axis: both objectives are RS before t93, so the axis
            // never formed, and a brigade listed on two live axes would be counted twice.
            // No Foča axis (ruling §79). BB2 p0478-0480 (Annex 49) gives Zvezda's
            // Foča/Čajniče side to the Herzegovina Corps (Lakićević's group), and
            // BB2 p0494/p0496 keep the 1st Birač and 1st Milići on home ground in 1994.
            // A Herzegovina Corps Foča axis is a calibration-pass data check, not authored here.
        ],
    },
    {
        corps: 'vrs_herzegovina',
        faction: 'RS',
        name: 'Operation Visegrad',
        staging_osid: 'op:visegrad:okrugla',
        min_attack_outcome: 'repulsed',
        axes: [
            {
                axis_id: 'visegrad_seizure',
                name: 'Visegrad Seizure',
                brigades: [
                    'rs_visegrad_brigade',
                    'rs_foa_brigade',
                    'rs_ajnie_brigade',
                    'jna_uzice_corps_tg',
                    'jna_visegrad_local_to_tg',
                    'jna_rudo_to_tg',
                ],
                objectives: [
                    'op:visegrad:visegrad_2',
                    'op:visegrad:kamenica_2',
                ],
                staging_osid: 'op:visegrad:okrugla',
            },
        ],
    },
    {
        corps: 'vrs_sarajevo_romanija',
        faction: 'RS',
        name: 'Operation Prsten',
        staging_osid: 'op:ilidza:kasindo',
        axes: [
            {
                axis_id: 'western_sarajevo',
                name: 'Western Sarajevo',
                brigades: [
                    'rs_1st_sarajevo_mechanized',
                    'rs_2nd_sarajevo_light_infantry',
                    'jna_4th_corps_tg',
                ],
                objectives: [
                    'op:ilidza:sarajevo_dio_ilidza_2',
                    'op:ilidza:rakovica_2',
                    // TRIED AND REVERTED 2026-08-12 — do not re-attempt without reading
                    // docs/40_reports/20260811_SARAJEVO_ROMANIJA_DRINA_CORRIDOR_MISMATCH_TRIAGE.md.
                    // Appending 'op:trnovo:kijevo_2' here is historically correct (painted RS in
                    // ALL FOUR snapshots; census Bosniak-majority so init RBiH is right and
                    // untouchable, meaning it must be TAKEN in 1992) and it WORKS locally: at
                    // 43w it fixed kijevo_2 + kolovarice + praca, +3 with ZERO regressions.
                    // At 188w it is a disaster: matched 639 -> 613 (-26), anchors 31 -> 29/31
                    // (op:doboj:boljanic_2 and op:gracanica:petrovo_2 both flip RBiH), and the
                    // damage is 34 regressed / 8 fixed concentrated in NON-ANCHOR WESTERN
                    // KRAJINA — Sipovo 5, Glamoc 5, Bosansko Grahovo 4, Mrkonjic 4, Drvar 3,
                    // Petrovac 3, Sanski Most 2, Bihac 2, Livno 1. A turn-5 Sarajevo-belt
                    // capture propagates 170 turns and ~200 km to break the Mistral/Sana
                    // late-war cascade. Same signature as the EH-3 -39 (life_lessons/
                    // calibration.md:350). The 43w result is a FALSE GREEN for this change class.
                ],
                staging_osid: 'op:ilidza:kasindo',
            },
            {
                axis_id: 'northern_ring',
                name: 'Northern Ring — Vogošća',
                brigades: [
                    'rs_3rd_sarajevo_infantry',
                    'rs_4th_sarajevo_light_infantry',
                    'jna_rajlovac_barracks_tg',
                    'jna_vogosca_to_tg',
                ],
                objectives: [
                    'op:vogosca:svrake',
                    // hotonj removed: paint=RBiH, Sacred Rule 4 violation.
                ],
                staging_osid: 'op:vogosca:vogosca_3',
            },
            {
                axis_id: 'ilijas_ring',
                name: 'Ilijas Ring',
                brigades: [
                    'jna_ilijas_to_tg',
                    'jna_ilijas_garrison_det',
                    'jna_ilijas_north_to_tg',
                ],
                objectives: [
                    'op:ilijas:medojevici',
                    'op:ilijas:dragoradi',
                    // krivajevici removed: painted=RBiH (Sacred Rule 4) and not adjacent to sirovine
                    'op:ilijas:sirovine',
                ],
                staging_osid: 'op:ilijas:podlugovi',
            },
        ],
    },
    {
        // Autumn 1992 SRK counterstroke closes the Kijevo shoulder after the
        // ARBiH summer corridor offensive. It is separate from opening Prsten
        // so the corridor fighting can occur before the approach is reclosed.
        corps: 'vrs_sarajevo_romanija',
        faction: 'RS',
        name: 'Operation Kijevo',
        staging_osid: 'op:trnovo:gornja_presjenica',
        available_from: 24,
        min_attack_outcome: 'repulsed',
        axes: [
            {
                axis_id: 'kijevo_shoulder',
                name: 'Kijevo Shoulder',
                brigades: [
                    'rs_1st_romanija_infantry',
                    'rs_2nd_sarajevo_light_infantry',
                ],
                objectives: ['op:trnovo:kijevo_2'],
                staging_osid: 'op:trnovo:gornja_presjenica',
            },
            {
                // Prača is the direct eastern approach from the 4th Sarajevo Brigade's
                // home at Bulozi. Keeping it on its own axis prevents the Kijevo column
                // from teleporting across the SRK frontage; both seizures remain combat.
                axis_id: 'praca_approach',
                name: 'Prača Approach',
                brigades: ['rs_4th_sarajevo_light_infantry'],
                objectives: ['op:pale:praca'],
                staging_osid: 'op:pale:bulozi',
            },
            {
                axis_id: 'ilijas_krivajevici',
                name: 'Ilijaš Krivajevići',
                brigades: ['rs_ilijas_brigade'],
                objectives: ['op:ilijas:krivajevici'],
                staging_osid: 'op:ilijas:medojevici',
            },
        ],
    },
    {
        // Lukavac 93 northern assault: Sarajevo–Romanija formations advance from
        // Gornja Presjenica through Kijevo/Delijaš and the eastern corridor. The
        // separate Herzegovina Corps TG Kalinovik attacks Trnovo from Golubići.
        // The execution-time objective strip uses LIVE political control, not
        // painted snapshots; Kijevo remains an enemy first objective in this run.
        // Operational_contact_graph.json confirms Mazlina ↔ Podgrab adjacency.
        corps: 'vrs_sarajevo_romanija',
        faction: 'RS',
        name: 'Operation Lukavac 93',
        sync_operation_name: 'sync_lukavac_93',
        staging_osid: 'op:trnovo:gornja_presjenica',
        // available_from: 69 — historical Lukavac 93 = August 1993 (~w69). Earlier firing
        // would capture trnovo/delijas before Jan 1993, breaking the 40w calibration target.
        available_from: 69,
        prestage_from: 62,
        min_attack_outcome: 'repulsed',
        // 3 hops from rs_igman_brigade's home (hadzici:misevici_2) to the staging OSID.
        // Same reasoning as Operation Foca's planning_duration:6 -- the default anti-paralysis
        // window fires before a marching brigade arrives and produces zero_eligible_axis.
        planning_duration: 6,
        minimum_viable_participants: 3,
        minimum_assembled_participants: 3,
        execution_attack_power_mult: 3,
        axes: [
            {
                axis_id: 'trnovo_corridor',
                name: 'Trnovo–Goražde Corridor',
                // The authored Trnovo Brigade can form much later than the August
                // 1993 launch; the standing SRK brigades supply the viable assault.
                brigades: [
                    'rs_65th_protection_motorized_regiment',
                    'rs_1st_sarajevo_mechanized',
                    'rs_2nd_sarajevo_light_infantry',
                    'rs_igman_brigade',
                    'rs_trnovo_brigade',
                ],
                objectives: [
                    'op:trnovo:kijevo_2',
                    'op:trnovo:delijas',
                    'op:foca:mazlina',
                    'op:foca:donje_zesce',
                    'op:pale:podgrab',
                ],
                staging_osid: 'op:trnovo:gornja_presjenica',
            },
            {
                axis_id: 'trnovo_town',
                name: 'Trnovo Town',
                // calib-oct95af §398.2: calibration assumption. The 2nd Romanija is not among the
                // Lukavac 93 forces (BB2 pp.391-392) and was never deployed around Sarajevo
                // (BB2 p.352); it serves the Drina Corps (formation_lifecycle_events.json). The
                // axis is kept with the 1st Romanija, already staged at Gornja Presjenica.
                brigades: [
                    'rs_1st_romanija_infantry',
                ],
                objectives: [
                    'op:trnovo:trnovo',     // RBiH-painted, persistent RBiH mismatch
                ],
                staging_osid: 'op:trnovo:gornja_presjenica',
            },
        ],
    },
    {
        // JNA Herzegovina Takeover — the JNA 4th Military District (13th Bileća and
        // 2nd Titograd Corps, BB1 printed p.154; displayed as "JNA 4th Military
        // District (Herzegovina)") directs early seizure of Bosniak areas in eastern
        // Herzegovina, April 1992. (BB1 p.480's 37th Corps HQ at Nevesinje is 1991.)
        // Uses synthetic 'jna_herzegovina_command' corps to run PARALLEL with vrs_herzegovina
        // ops (Visegrad, Foca). Brigades are "on loan" from vrs_herzegovina — the op system
        // doesn't require corps_id match. Paramilitaries + JNA garrison provide manpower.
        // No equipment inflation — all JNA phantoms are no_equipment_handoff.
        corps: 'jna_herzegovina_command',
        faction: 'RS',
        name: 'Operation Herzegovina',
        staging_osid: 'op:nevesinje:krekovi_2',
        min_attack_outcome: 'repulsed',
        axes: [
            {
                // Mostar heights — JNA/Bosnian Serb forces occupied the high ground
                // east and north of Mostar; the Croats captured Mt. Hum to the south on
                // 23 May 1992 (BB1 printed p.156; the repo KB carries that folio at PDF
                // page 192, `BB1_p0192.json`). JNA phantom only — VRS brigades follow
                // their own corps' op (vrs_herzegovina → Op Višegrad). Historical
                // control of the objectives below is under review; see
                // docs/40_reports/20260917_VRANJEVICI_MOSTAR_JANUARY_DIAGNOSIS.md.
                axis_id: 'mostar_heights',
                name: 'Mostar Heights',
                brigades: [
                    'jna_nevesinje_garrison',
                    // calib2 s9: the East Mostar garrison, alive on the eastern heights (BB1 p.156).
                    'jna_mostar_east_garrison',
                ],
                objectives: [
                    'op:mostar:vranjevici_2',
                    'op:mostar:kruzanj_2',
                ],
                staging_osid: 'op:nevesinje:sopilja',
            },
            {
                // Southern Konjic — local Serb TO takes Glavatičevo/Ljuta salient
                // (BB2 p.514: VRS held this area throughout). JNA phantom only.
                axis_id: 'konjic_south',
                name: 'Konjic South',
                brigades: [
                    'jna_konjic_south_tg',
                ],
                objectives: [
                    'op:konjic:glavaticevo_2',
                    'op:konjic:ljuta',
                ],
                staging_osid: 'op:konjic:bijela_2',
            },
        ],
    },
    {
        // Operation Foča — VRS Herzegovina Corps pushes north from Foča into the Goražde
        // enclave corridor and from Kalinovik into Trnovo. Fires after Op Višegrad completes (~w12).
        // Historically VRS held the Foča-Kalinovik axis and pressed the Goražde pocket (BB1 p.193,
        // BB2 p.514).
        //
        // Foča town and several approach OSIDs begin RS from census-derived control, while five
        // large municipality cells begin RBiH and must be taken through combat. BB1 p.187 dates
        // the capture of Foča and the subsequent municipal mop-up to April 1992. Two converging
        // axes model that takeover: the Foča brigade clears the northern valley while the Bileća
        // brigade advances from its reachable southern staging area through Tjentište.
        //
        // foca_valley fix: foca_3 → prevrac (RS waypoint, foca_3-adjacent). The original
        //   gorazde:kolovarice + gorazde:ustipraca_2 objectives are painted RBiH and caused RS
        //   over-capture (DRINA regression -2.8pp in n1243). Objectives removed; op now secures
        //   the Foča-Goražde approach line without penetrating the enclave. VRS historically pressed
        //   the Goražde enclave from the west (BB2 p.289) but did not capture these OSIDs by Jan 1993.
        //
        // kalinovik fix: kalinovik_2 → vlaholje (RS waypoint) → varos_2 (RS waypoint) →
        //   kalinovik:golubici_2 (painted RS, sim=RBiH) → kalinovik:sela_2 (painted RS, sim=RBiH).
        //   Original trnovo:delijas + trnovo:kijevo_2 targets are painted RBiH and caused SARAJEVO
        //   regression (-4.9pp in n1243). Replaced with RS-painted kalinovik OSIDs currently held
        //   by RBiH — legitimate targets that fix the regression without over-capturing.
        corps: 'vrs_herzegovina',
        faction: 'RS',
        name: 'Operation Foca',
        staging_osid: 'op:foca:foca_3',
        prestage_from: 0,
        // planning_duration:6 — kalinovik axis brigades take 5 elapsed turns to reach vlaholje
        // (adjacent to golubici_2). Default aggressiveness anti-paralysis fires at elapsed=5 (t10=w09),
        // 1 turn before brigades arrive → zero_eligible_axis. Extending to 6 shifts anti-paralysis
        // to elapsed=6 (t11=w10) when kalinovik_brigade is already at vlaholje. n93 regression.
        planning_duration: 6,
        // §216 (calib2 s12, after the Čajniče §6 panel): like the other ops of its group, the axes
        // attack at forecasts down to `repulsed` instead of the costly-victory default, so one
        // stalled attack no longer ends the Čajniče axis. Attack threshold only: no change to
        // combat power, defence estimates or resolution.
        min_attack_outcome: 'repulsed',
        axes: [
            {
                axis_id: 'foca_valley',
                name: 'Foca Valley',
                brigades: ['rs_foa_brigade'],
                // The local brigade clears the northern valley from Foča through Patkovina and
                // RS-held Prevrac to Ustikolina. Held waypoints are stripped at execution.
                // patkovina 89.2 km²; painted RS; sim=RBiH — legitimate target.
                // ustipraca_2 removed (painted RBiH, caused DRINA over-capture in n1243).
                // VRS historically pressed the Goražde enclave from the west (BB2 p.289).
                objectives: [
                    'op:foca:patkovina',            // RBiH-held; painted RS — R22 insertion, foca_3-adjacent
                    'op:foca:prevrac',              // RS waypoint; stripped at execution
                    'op:foca:ustikolina',           // census RBiH; painted RS — northern branch from Prevrac
                    'op:gorazde:kolovarice',         // RBiH-held; painted RS — legitimate enclave approach target
                ],
                staging_osid: 'op:foca:foca_3',
            },
            {
                axis_id: 'foca_south',
                name: 'Foča Southern Mop-Up',
                brigades: ['rs_bilea_brigade'],
                // Bileća cannot reach foca_3 through RS territory during the six-turn planning
                // window, so assigning it to foca_valley made the authored participant illusory.
                // It can reach RS-held Izgori in three edges. From there Tjentište is adjacent,
                // and the remaining objectives clear the southern municipality toward RS-held Brod.
                // BB1 p.187: after Foča fell in April, Serb forces mopped up the municipality.
                objectives: [
                    'op:foca:tjentiste_2',
                    'op:foca:miljevina_2',
                    'op:foca:izbisno',
                    'op:foca:kosman',
                ],
                staging_osid: 'op:gacko:izgori',
            },
            {
                // §6 RECORD (SENSITIVE_HISTORY_DESIGN_GATE.md §6, Čajniče panel 2026-12-05, ruling
                // §216): a calibrated model, not attested at hamlet level. ICTY Krajišnik TJ ¶619/¶621:
                // in early May 1992 local Čajniče Serb forces, with paramilitaries, occupied the
                // municipality's Muslim villages by force; ¶1014 places the Čajniče Brigade on this
                // front. The brigade stands in for the local armed forces only; no source names these
                // hamlets. Batotići, Miljeno and Todorovići are Bosniak-majority: each capture must
                // book takeover displacement to RS. Brusna and Todorovići are NOT planned to fall by
                // a sweep; only ordinary combat, or the unchanged pocket sweep firing on its own.
                axis_id: 'cajnice_south',
                name: 'Čajniče Southern Approach',
                brigades: ['rs_ajnie_brigade'],
                objectives: [
                    'op:cajnice:batotici',
                    'op:cajnice:miljeno_2',
                    // calib2 p3: calibration assumption (owner directive 2026-11-05), not a
                    // sourced roster (ruling §230). Todorovići is an axis objective after
                    // Miljeno (its only RBiH neighbour): ordinary combat, not left to a sweep.
                    'op:cajnice:todorovici',
                    'op:foca:brusna_2',
                    'op:gorazde:kolovarice',
                ],
                staging_osid: 'op:cajnice:cajnice_2',
            },
            {
                axis_id: 'kalinovik',
                name: 'Kalinovik',
                brigades: [
                    'rs_gacko_brigade',
                    'rs_kalinovik_brigade',
                    'jna_kalinovik_to_tg',
                ],
                // kalinovik_2 → vlaholje (RS waypoint) → golubici_2 → sela_2 → glavaticevo_2.
                // R20 2026-05-25: removed varos_2 — varos_2 adj golubici_2 = FALSE (broken link).
                // vlaholje adj golubici_2 = TRUE (verified in operational_contact_graph.json).
                // varos_2 is already RS-controlled (stripped anyway); its removal has no
                // effect on varos_2 control but unblocks brigade advance to golubici_2.
                // Original trnovo:delijas + trnovo:kijevo_2 removed — both painted RBiH and
                // caused SARAJEVO regression when RS captured them (n1243).
                objectives: [
                    'op:kalinovik:vlaholje',         // RS waypoint (kalinovik_2-adjacent); stripped
                    'op:kalinovik:golubici_2',       // painted RS, currently RBiH — correct target
                    'op:kalinovik:sela_2',           // painted RS, currently RBiH — follow-on
                    // Calibrated sequence, not an attested order/date: after Sela the same
                    // ordinary force follows on via owned Sitnik toward Glavatičevo on this
                    // axis. Model inference; history uncertain. No Ljuta objective.
                    'op:konjic:glavaticevo_2',
                ],
                staging_osid: 'op:kalinovik:kalinovik_2',
            },
        ],
    },
    {
        // BB2 printed p.391: the 1st Guards led TG Kalinovik from the south,
        // with Gacko and Foča covering the flanks. SRK attacked from the north.
        // This is a separate corps operation so the sector owner can retain its
        // own brigades through final operation-truth reconciliation.
        corps: 'vrs_herzegovina',
        faction: 'RS',
        name: 'Lukavac 93 — TG Kalinovik',
        sync_operation_name: 'sync_lukavac_93',
        staging_osid: 'op:kalinovik:golubici_2',
        available_from: 69,
        prestage_from: 58,
        enqueue_from: 58,
        planning_duration: 10,
        minimum_viable_participants: 3,
        minimum_assembled_participants: 3,
        execution_attack_power_mult: 3,
        min_attack_outcome: 'repulsed',
        axes: [{
            axis_id: 'kalinovik_trnovo',
            name: 'Kalinovik–Trnovo Southern Thrust',
            brigades: [
                'rs_1st_guards_motorized',
                'rs_bilea_brigade',
                'rs_kalinovik_brigade',
                'rs_gacko_brigade',
                'rs_foa_brigade',
            ],
            objectives: ['op:trnovo:trnovo', 'op:trnovo:tosici'],
            staging_osid: 'op:kalinovik:golubici_2',
            minimum_staged_brigades: 3,
        }],
    },
    {
        // Bosanska Krupa was surrounded on 22 April 1992 and local Serb
        // territorials, supported by a battalion of the JNA 6th Partisan
        // Brigade, occupied most of the town by 23 April (BB1 p.185). The
        // operational aggregate represents the town and its eastern-bank
        // approaches; Jezerski and Otoka remain outside this operation because
        // the Bosniak-held hills and suburbs survived the initial takeover.
        //
        // The 11th Krupa Light Infantry handles the town. The 1st Drvar Light
        // Infantry is already at Trubar, adjacent to the isolated Orašac OSID,
        // and handles that objective on a separate axis within the same corps op.
        corps: 'vrs_2nd_krajina',
        faction: 'RS',
        name: 'Bosanska Krupa Takeover',
        staging_osid: 'op:bosanska_krupa:ivanjska_2',
        available_from: 0,
        min_attack_outcome: 'repulsed',
        // Calibration stage 1 row 2 (§184.4): the town fell to the Grmec TO with at least one
        // battalion of the JNA 6th Partisan Brigade (no formation in the model) and a mortar
        // barrage on 22 Apr 1992 (BB1 printed p.149 / KB p.185; Brdjanin TJ paras 103, 608).
        // Signed at 1.1 by operations-expert and the historian; a higher value needs a new signature.
        execution_attack_power_mult: 1.1,
        planning_duration: 2,
        minimum_viable_participants: 1,
        axes: [
            {
                axis_id: 'krupa_town',
                name: 'Bosanska Krupa',
                brigades: ['rs_11th_krupa_light_infantry'],
                objectives: ['op:bosanska_krupa:veliki_badic'],
                staging_osid: 'op:bosanska_krupa:ivanjska_2',
            },
            {
                axis_id: 'orasac',
                name: 'Orašac',
                brigades: ['rs_1st_drvar_light_infantry'],
                objectives: ['op:bihac:orasac_2'],
                staging_osid: 'op:bihac:trubar',
            },
        ],
    },
    {
        corps: 'vrs_1st_krajina',
        faction: 'RS',
        name: 'Operation Prijedor',
        staging_osid: 'op:prijedor:prijedor_2',
        axes: [
            {
                axis_id: 'prijedor_clean',
                name: 'Prijedor Clean',
                brigades: [
                    'rs_43rd_prijedor_motorized',
                    'rs_5th_kozara_light_infantry',
                    'rs_1st_armored',
                    'jna_2nd_md_tg',
                ],
                objectives: [
                    'op:prijedor:ljubija_2',
                    'op:prijedor:kozarac_2',
                    'op:prijedor:kamicani',
                    'op:prijedor:raljas',
                ],
                staging_osid: 'op:prijedor:prijedor_2',
            },
            {
                axis_id: 'sanski_most',
                name: 'Sanski Most',
                brigades: [
                    'rs_6th_sanske_infantry',
                    'rs_16th_krajina_motorized',
                ],
                objectives: [
                    'op:sanski_most:stari_majdan',
                    'op:sanski_most:sanski_most_2',
                    'op:sanski_most:ilidza_2',
                ],
                staging_osid: 'op:sanski_most:stari_majdan',
            },
            {
                axis_id: 'kljuc',
                name: 'Kljuc',
                brigades: [
                    'rs_11th_dubica_infantry',
                    'rs_1st_gradika_light_infantry',
                ],
                objectives: [
                    'op:kljuc:kljuc_2',
                    'op:kljuc:hadzici',
                    'op:kljuc:krasulje_2',
                ],
                staging_osid: 'op:kljuc:kljuc_2',
            },
        ],
    },
    {
        // Operation Corridor 92 — VRS's most important 1992 campaign (BB1 p.177).
        // 1KK under General Talić launched 24 June after preliminary ops cleared Doboj-Derventa.
        // Historically: Modriča fell 28 June, Derventa 4-5 July, Odžak 12 July.
        // "Most of the VRS's battle-tested former JNA units" committed here (BB1 p.183).
        // 50,000+ troops engaged across 1KK + EBK (BB1 p.181).
        // Brigades from Op Prijedor redeployed here after Prijedor mopping up.
        corps: 'vrs_1st_krajina',
        faction: 'RS',
        name: 'Operation Corridor',
        staging_osid: 'op:modrica:skugric_gornji_2',
        min_attack_outcome: 'repulsed',
        planning_duration: 8, // Seven-hop staging budget for the dispersed east-axis brigades
        axes: [
            {
                axis_id: 'corridor_east',
                name: 'Corridor East',
                brigades: [
                    'rs_16th_krajina_motorized',     // redeployed from Op Prijedor (Sanski Most axis) — historically at Derventa
                    'rs_1st_trebava_infantry',       // homed at Modriča — local knowledge, natural staging
                    'rs_1st_krnjin_light_infantry',  // local — home: Doboj area
                    // calib2 p3: rs_3rd_ozren_light_infantry removed. Calibration assumption (owner
                    // directive 2026-11-05), not a sourced roster (ruling §230). Its HQ is in Doboj,
                    // but its home ground is the Maglaj face of the Ozren, Donja Bočinja (ruling D on
                    // #774). After Corridor it parked at Doboj and left that cell empty to a late
                    // ARBiH 3rd Corps attack. It now stays on its home ground.
                    'rs_1st_prnjavor_light_infantry', // retained on the main east axis while 27th Derventa clears its home pocket
                ],
                objectives: [
                    'op:modrica:modrica',
                    'op:modrica:garevac_2',
                    'op:derventa:derventa_2',
                    'op:derventa:misinci_2',
                    'op:bosanski_brod:novo_selo_2',
                    'op:bosanski_brod:brod',
                ],
                staging_osid: 'op:modrica:skugric_gornji_2',
            },
            {
                // The 27th Derventa Motorized clears the residual pocket from
                // its own home ground while the main effort keeps moving east.
                axis_id: 'derventa_pocket',
                name: 'Derventa Pocket',
                brigades: ['rs_27th_derventa_motorized'],
                objectives: ['op:derventa:zivinice'],
                staging_osid: 'op:derventa:cerani_2',
            },
            {
                // Southern prong toward Odžak — historically fell 12 July (BB1 p.182)
                axis_id: 'corridor_south',
                name: 'Corridor South',
                brigades: [
                    'rs_1st_doboj_light_infantry',
                ],
                objectives: [
                    'op:odzak:donja_dubica',
                    'op:odzak:potocani_2',
                    'op:bosanski_samac:novo_selo_2',
                ],
                staging_osid: 'op:doboj:stanari_2',
            },
        ],
    },
    {
        corps: 'vrs_1st_krajina',
        faction: 'RS',
        name: 'Operation Jajce',
        staging_osid: 'op:mrkonjic_grad:bjelajce_2',
        min_attack_outcome: 'repulsed',
        // calib-oct95ai bundle 1 (rulings §414.4, §230): calibration assumption, not a sourced
        // figure. On the B1′+E1 base the Vitezovi keep their men (E1), the t22 Barevo attack reads
        // 1.96 (victory, no capture) instead of 2.09 decisive, and the Šipovo axis stalls at
        // Jezero at t27 one turn before its Kruščica step (t26 on the line). The multiplier stands
        // for the 1st Krajina Corps' artillery support of Vrbas 92 (BB2 pp.330-333 describe the
        // advance; the figure itself is a calibration value); the forecast reads it too (§258).
        execution_attack_power_mult: 1.3,
        forecast_uses_execution_mult: true,
        axes: [
            {
                axis_id: 'vrbas_west',
                name: 'Vrbas West',
                // calib2 p1: Tactical Group 2 on the western/northern axes. TG-2 roster sourced
                // (BB2 printed pp.330, 333: the reinforced 17th Ključ LIB, 2,000-2,500 men, the
                // main advance on the western and northern axes; p.331: on 27 Oct it reached the
                // Jajce 2 dam, ~5 km north). Settlement-level capture of Lupnica unsourced (the
                // cell straddles that northern axis; no source names it).
                brigades: [
                    'rs_11th_mrkonji_light_infantry',
                    'rs_22nd_krajina_infantry',
                    'rs_17th_klju_light_infantry',
                ],
                objectives: [
                    'op:jajce:divicani_2',
                    'op:jajce:barevo_2',
                    'op:jajce:jajce_3',
                    'op:jajce:lupnica',
                ],
                staging_osid: 'op:mrkonjic_grad:bjelajce_2',
            },
            {
                axis_id: 'vrbas_south',
                name: 'Vrbas South',
                brigades: [
                    'rs_1st_sipovo_light_infantry',
                ],
                objectives: [
                    // calib2 p3: calibration assumption (owner directive 2026-11-05), not a
                    // sourced roster (ruling §230). Volari and Jezero, the RBiH-held pocket
                    // between Šipovo and Jajce (militia only), are cleared first by the local
                    // Šipovo brigade; before, only a late 1KK bot operation took them.
                    'op:sipovo:volari_2',
                    'op:jajce:jezero_2',
                    'op:jajce:kruscica',
                    'op:jajce:vinac_2',
                ],
                staging_osid: 'op:sipovo:brdjani',
            },
        ],
    },
    {
        // Operation Donji Vakuf — 1KK secures the Vrbas valley south of Jajce.
        //
        // OPEN HISTORICAL DEFECT — the town's capture date is wrong, and no sound fix exists yet.
        // `op:donji_vakuf:donji_vakuf_2` carries the town of Donji Vakuf and is captured here at
        // t35 (7 December 1992). The town was in fact Serb-held from 17 April 1992: the Serb SJB
        // was set up that day and "took control of the entire town the same day" (ICTY Stanišić &
        // Župljanin TJ Vol I §238; Krajišnik TJ §438, both resting on the SJB Srbobran report to
        // the Banja Luka CSB of 4 October 1993). Balkan Battlegrounds independently has Vrbas 92's
        // southern axis running "from the direction of Serb-held Donji Vakuf (Srbobran)" with "the
        // 19th at Donji Vakuf" guarding its flank (BB2 printed p.330) — the town was this corps'
        // OWN springboard for Jajce, not a prize taken afterwards. The engine therefore has the
        // VRS conquer its own rear area five months late.
        //
        // The 2026-09-17 attempt to repair this with three event `control_change` rows was
        // WITHDRAWN: authoring a territorial result through an ownership writer is prohibited by
        // the owner rule recorded in docs/40_reports/CALIBRATION_MASTER.md. The objective is
        // restored to its pre-experiment configuration so the comparison baseline holds. That
        // restoration does NOT endorse the December chronology — the defect stays OPEN until a
        // replacement is found on the military-capability side: an early, contingent, ordinary
        // action path by forces that can actually reach the town in April–June 1992. The research
        // and the rejected experiment are preserved in
        // docs/40_reports/20260917_PRUSAC_DONJI_VAKUF_JANUARY_DIAGNOSIS.md.
        //
        // The 1KK/30th Division halted on 18 November 1992 after erasing the Karaula
        // salient — "Here the VRS halted, apparently content with its gains" (BB2 p.332).
        // Nothing here should grow into a wider post-Jajce conquest sweep.
        //
        // ROSTER. The 19th and 31st were organic to Donji Vakuf — HQ Srbobran (Donji Vakuf)
        // in the June 1992–October 1995 order of battle at BB2 printed p.277-279, and the
        // 19th is placed there in 1992 by BB2 p.330. (The previous citation, "BB1 p.498",
        // is a scan index whose printed folio is 461: Appendix G, "Skeleton Bosnian Serb
        // Army Order of Battle, JULY 1995" — a 1995 table standing in for a 1992
        // deployment. Do not date 1992 rosters from it.) The 16th Krajina Motorized is a
        // Banja Luka formation (same table) and supplies the heavy follow-through after its
        // preceding Corridor commitment; that is engine availability, not a sourced 1992
        // posting for this sector.
        //
        // Reserve the authored group while Jajce is still resolving so the distant
        // 16th can complete its measured eight-hop concentration before this queued
        // slot opens; control still changes only through the ordinary battle resolver.
        // Seven turns cover the 31st's measured six-hop displacement plus the mandatory
        // planning turn, preserving the authored march-budget semantics.
        //
        // Fires after Op Jajce completes (queued 4th in 1KK chain).
        // Staging pribeljci_2: Sipovo municipality (RS initial + RS painted), adjacent to
        // torlakovac_2 — first objective in the sweep. grdovo (Jajce) would also be
        // adjacent but starts HRHB; pribeljci_2 is always RS and safe.
        //
        // Objectives: the main sweep follows the town breakthrough directly into Korenići,
        // preserving the heavy spearhead's ordinary town–Korenići combat edge. Jemanlići
        // is contact-adjacent to Korenići (verified in operational_contact_graph.json),
        // so the sweep continues to it as the final objective. Prusac is NOT authored
        // as an objective: the 2026-09-29 CALIBRATION_MASTER hypothesis tests whether
        // removing the authored Prusac capture eliminates the four simulated RS mismatches
        // while preserving ordinary combat eligibility. The axis path is a simulation
        // hypothesis, not a claim of sourced historical route.
        // Torlakovac (3 June 1992) and Korenići (21 May 1992) carry the same date defect as the town
        // (Stanišić TJ §242); they too are listed here only until a sound replacement exists.
        // Removed from triggered Op Jajce (vrs_2nd_krajina) — 1KK handles DV.
        corps: 'vrs_1st_krajina',
        faction: 'RS',
        name: 'Operation Donji Vakuf',
        staging_osid: 'op:sipovo:pribeljci_2',
        prestage_from: 21,
        min_attack_outcome: 'repulsed',
        execution_attack_power_mult: 1.65,
        planning_duration: 7,
        axes: [
            {
                axis_id: 'donji_vakuf_sweep',
                name: 'Donji Vakuf Sweep',
                // calib2 p1: the 22nd Krajina moved to the Vlašić Pocket axis (below).
                brigades: [
                    'rs_5th_kozara_light_infantry' as FormationId,
                    'rs_16th_krajina_motorized' as FormationId,
                ],
                // pribeljci_2 (RS) is adjacent to torlakovac_2 — valid staging → first obj chain.
                // torlakovac_2 → babin_potok_2 → oborci_2 → donji_vakuf_2 → korenici → jemanlici.
                // Prusac is intentionally absent (2026-09-29 CALIBRATION_MASTER hypothesis).
                objectives: [
                    'op:donji_vakuf:torlakovac_2',
                    'op:donji_vakuf:babin_potok_2',
                    'op:donji_vakuf:oborci_2',
                    'op:donji_vakuf:donji_vakuf_2',
                    'op:donji_vakuf:korenici',
                    'op:donji_vakuf:jemanlici',
                ],
                staging_osid: 'op:sipovo:pribeljci_2',
            },
            {
                // Gornje Krčevine is a separate Vlašić-side pocket, not graph-adjacent
                // to the Vrbas/Korenići chain. The local 1KK brigades already probe it
                // from RS-held Varošluk; authoring it as a full operation axis allows a
                // decisive result to transfer control and invoke the ordinary emergency
                // retreat path for its isolated defender.
                axis_id: 'vlasic_pocket',
                name: 'Vlašić Pocket',
                // calib2 p1: the 22nd Krajina (ex-122nd Partisan, Skender Vakuf) joins this axis.
                // In the Jajce campaign (July-November 1992) it had "2 battalions facing Travnik"
                // (BB2 printed p.333, VRS OOB table); Gornje Krčevine is the Travnik-side pocket.
                // Before, it stood idle on the Donji Vakuf Sweep at Barevo. Roster sourced at
                // area level; the settlement-level capture is not.
                brigades: [
                    'rs_1st_banja_luka_light_infantry' as FormationId,
                    'rs_43rd_prijedor_motorized' as FormationId,
                    'rs_22nd_krajina_infantry' as FormationId,
                ],
                objectives: ['op:travnik:gornje_krcevine'],
                staging_osid: 'op:travnik:varosluk',
                // Supply-corrected coordination experiment: wait for both already-assigned brigades.
                minimum_forward_brigades: 2,
            },
            {
                // Calibration assumption (jan1993 712): the 3rd Banja Luka, which already
                // fights at Donji Koričani at t23, clears the HRHB-held village from
                // Kruševo Brdo. Painted RS at all four checkpoints; wartime control is
                // not established by a source (see the Vlašić note in the central-Bosnia
                // opportunity catalog).
                axis_id: 'skender_vakuf_koricani',
                name: 'Skender Vakuf Koričani',
                brigades: ['rs_3rd_banja_luka_light_infantry' as FormationId],
                objectives: ['op:skender_vakuf:donji_koricani'],
                staging_osid: 'op:kotor_varos:krusevo_brdo_i',
            },
        ],
    },
    {
        corps: 'vrs_1st_krajina',
        faction: 'RS',
        name: 'Operation Bosanski Novi',
        staging_osid: 'op:bosanski_novi:novi_grad_3',
        axes: [
            {
                axis_id: 'novi_grad',
                name: 'Novi Grad',
                brigades: [
                    'rs_1st_novigrad_infantry',
                    'rs_1st_banja_luka_light_infantry',
                ],
                objectives: [
                    'op:bosanski_novi:novi_grad_3',
                    'op:bosanski_novi:blagaj_japra',
                    'op:bosanski_novi:suhaca_4',
                ],
                staging_osid: 'op:bosanski_novi:bosanski_novi_2',
            },
        ],
    },
    {
        // UNADOPTED owner-authorized model of local reserve concentration and
        // contingent ordinary counterpressure, not an attested operation or date.
        // No free-surplus claim: donor-front/Jan39/health preservation remains
        // to be measured.
        corps: 'vrs_east_bosnian',
        faction: 'RS',
        name: 'Brcko Corridor Counterpressure (Model)',
        staging_osid: 'op:brcko:donji_rahic',
        enqueue_from: 82,
        prestage_from: 82,
        available_from: 91,
        planning_duration: 2,
        minimum_viable_participants: 1,
        minimum_assembled_participants: 1,
        axes: [
            {
                axis_id: 'brcko_local_counterpressure',
                name: 'Local Brcko Counterpressure',
                brigades: ['rs_2nd_posavina_light_infantry'],
                objectives: ['op:brcko:potocari_2'],
                staging_osid: 'op:brcko:donji_rahic',
            },
        ],
    },
    {
        // calib2 apr1994 b3 (rulings §230.4a, §245): calibration assumption (owner directive
        // 2026-11-05), not a sourced roster. Brka (painted RS) stays RBiH from t0 and no
        // operation names it. The 2nd Semberija, on the adjacent Donji Rahić, attacks it
        // before April 1994. Ordinary combat; no control write.
        corps: 'vrs_east_bosnian',
        faction: 'RS',
        name: 'Brka Attack (Model)',
        staging_osid: 'op:brcko:donji_rahic',
        // §619 re-close A94 bundle 3 (engine audit 17c): outside the authored queue, dated by its
        // own enqueue_from 84. In the queue it formed only at t92; with the contact-graph fix
        // Brka stands empty t82-86, and the 211th and 225th (back from Operacija Zamah) are on
        // it from t87-88, where morale absorbs the RS costly victories (h/i188_RC2).
        // available_from 85 is unchanged (§455 t0 reservation).
        outside_authored_queue: true,
        stand_down_from: 98,
        enqueue_from: 84,
        // calib-oct95ar B1 (rulings §433.3): calibration assumption, not sourced. On the Jan93 line
        // the 2nd Semberija stands at Lopare Koraj 4, not on Donji Rahić, and the 1-hop staging
        // reach (planning_duration − 1) failed every build t92-188 (staging_unreachable). The
        // dated prestage marches it to Donji Rahić, as the 1995 Brka Attack's prestage does.
        prestage_from: 84,
        available_from: 85,
        planning_duration: 2,
        min_attack_outcome: 'repulsed',
        // calib2 apr1994 (rulings §230.4a): calibration assumption, not sourced. The 2nd Semberija
        // alone was repulsed at 0.50-0.65 by the 215th (b3); authored execution quality 1.8.
        execution_attack_power_mult: 2.8,
        // calib2 apr1994 §258 (FORECAST-IGNORES-EXECUTION-MULT): the readiness forecast reads
        // the same 2.8 the resolution fights at; without it the forecast stayed under the
        // repulsed bar (0.33-0.49) and the op went to recovery with 0 battles.
        forecast_uses_execution_mult: true,
        minimum_viable_participants: 1,
        minimum_assembled_participants: 1,
        axes: [
            {
                axis_id: 'donji_rahic_brka',
                name: 'Donji Rahić–Brka',
                // part 74 bundle 3 (§603): calibration assumption, not sourced. The 1st Semberija, idle on
                // Donji Rahić t80-110, joins. The 2nd Semberija alone fell to 0.81 / 0.73 / 0.61 under the
                // joined E3 ceasefire flip (§601).
                brigades: ['rs_2nd_semberija_light_infantry', 'rs_1st_semberija_light_infantry'],
                objectives: ['op:brcko:brka_2'],
                staging_osid: 'op:brcko:donji_rahic',
            },
        ],
    },
    {
        // calib2 oct1995 item 3 (rulings §230; orchestrator order 2026-12-06): calibration
        // assumption (owner directive 2026-11-05), not a sourced roster. Brka is painted RS at
        // October 1995 and RBiH at April 1995; the Brka Counterattack (Model) retakes it t137 (t162
        // improvising) and no RS operation names it after. The 2nd Semberija, on the adjacent
        // Donji Rahić all 1995, attacks it again once the 213th has left for Iskra 2, with the
        // 1994 Brka Attack's authored execution quality. Outside the queue and dated by
        // enqueue_from with no available_from, so its roster is not reserved before t170. Ordinary
        // combat; no control write. Injected at runtime.
        corps: 'vrs_east_bosnian',
        faction: 'RS',
        name: 'Brka Attack 1995 (Model)',
        staging_osid: 'op:brcko:donji_rahic',
        outside_authored_queue: true,
        enqueue_from: 170,
        prestage_from: 170,
        stand_down_from: 184,
        min_attack_outcome: 'repulsed',
        planning_duration: 2,
        execution_attack_power_mult: 2.8,
        forecast_uses_execution_mult: true,
        minimum_viable_participants: 1,
        minimum_assembled_participants: 1,
        axes: [
            {
                axis_id: 'donji_rahic_brka_1995',
                name: 'Donji Rahić–Brka',
                brigades: ['rs_2nd_semberija_light_infantry'],
                objectives: ['op:brcko:brka_2'],
                staging_osid: 'op:brcko:donji_rahic',
            },
        ],
    },
    {
        // calib-oct95l K1 (§230): calibration assumption (owner directive 2026-11-05), not a sourced roster. Bosanska Krupa Ivanjska is empty and
        // Veliki Badić rests on the 11th Krupa alone (737) when the 5th Corps' Operacija Kiša
        // takes both at t60-61, while the 3rd Petrovac (2000) and 17th Ključ stand idle at
        // Gornja Suvaja. They stand on Ivanjska from t56 and stand down at t160, after
        // April 1995 and before Operation Sana. Ordinary operation: no control write.
        corps: 'vrs_2nd_krajina',
        faction: 'RS',
        name: 'Krupa Line Hold (Model)',
        staging_osid: 'op:bosanska_krupa:ivanjska_2',
        outside_authored_queue: true,
        prestage_from: 54,
        available_from: 56,
        planning_duration: 104, // a hold stands in planning until its stand-down
        min_attack_outcome: 'decisive_victory',
        minimum_viable_participants: 1,
        minimum_assembled_participants: 1,
        stand_down_from: 160,
        axes: [
            {
                axis_id: 'krupa_ivanjska_hold',
                name: 'Krupa Ivanjska',
                brigades: ['rs_3rd_petrovac_light_infantry', 'rs_17th_klju_light_infantry'],
                objectives: ['op:bosanska_krupa:otoka_2'],
                staging_osid: 'op:bosanska_krupa:ivanjska_2',
            },
        ],
    },
    {
        // calib-oct95l GA (§230): calibration assumption (owner directive 2026-11-05), not a sourced roster. Kalesija Gojčin and Šeher (painted
        // RS) have no RS brigade standing on them when the 2nd Corps' Operacija Odbrana takes
        // them at t59-60; the Gojčin and Kalesija Line Holds stage on Gojčin and cannot form
        // once it falls. The 3rd Semberija (idle at Ugljevik Donja Trnova) and the 2nd Majevica
        // stand on them from t46 to t77, when the Gojčin Line Hold takes over. Ordinary
        // operation: no control write.
        // §455: dated by `available_from: 47`, so `getReservedPrePlannedBrigadeIds` reserves the
        // 3rd Semberija from t0 (out of emergent ops and task groups until t47). That t0
        // reservation is part of the calibrated base (Jan93/Apr94 closed with it); do not re-date.
        corps: 'vrs_east_bosnian',
        faction: 'RS',
        name: 'Gojčin–Šeher Hold 1993 (Model)',
        staging_osid: 'op:kalesija:gojcin_2',
        outside_authored_queue: true,
        prestage_from: 46,
        available_from: 47,
        planning_duration: 30, // a hold stands in planning until its stand-down
        min_attack_outcome: 'decisive_victory',
        minimum_viable_participants: 1,
        minimum_assembled_participants: 1,
        // §619 re-close A94 bundle 2 (engine audit 17c): stands down at 72, was 77, so the 3rd
        // Semberija reaches Lopare Jablanica before the 2nd Corps' Operacija Zamah (t79-81, after
        // the contact-graph fix). Gojčin keeps the 1st Milići (Kalesija Line Hold, t64-92).
        stand_down_from: 72,
        axes: [
            {
                axis_id: 'gojcin_hold_1993',
                name: 'Gojčin 1993',
                brigades: ['rs_3rd_semberija_light_infantry'],
                objectives: ['op:tuzla:husino_2'],
                staging_osid: 'op:kalesija:gojcin_2',
            },
            {
                axis_id: 'seher_hold_1993',
                name: 'Šeher 1993',
                brigades: ['rs_2nd_majevica_light_infantry'],
                objectives: ['op:tuzla:husino_2'],
                staging_osid: 'op:kalesija:seher_2',
            },
        ],
    },
    {
        // calib-oct95at L1 (rulings §440.3, §442): calibration assumption (owner directive
        // 2026-11-05), not a sourced roster. Novo Sarajevo Lukavica (painted RS) loses its brigade
        // at t62, when the 2nd Sarajevo LI goes to Gornja Presjenica and then Lukavac 93 (§337,
        // untouched). Only the static Rečica formation is left, and Operacija Ždral takes it at
        // t71 (decisive, 4.04). The 4th Sarajevo LI, idle at Pale Praća from t64 to t80, stands
        // on Lukavica from t66 and stands down at t80. It attacks only on a decisive forecast.
        // Ordinary operation: no control write.
        corps: 'vrs_sarajevo_romanija',
        faction: 'RS',
        name: 'Lukavica Line Hold 1993 (Model)',
        staging_osid: 'op:novo_sarajevo:lukavica',
        outside_authored_queue: true,
        prestage_from: 64,
        available_from: 66,
        planning_duration: 14, // a hold stands in planning until its stand-down
        min_attack_outcome: 'decisive_victory',
        minimum_viable_participants: 1,
        minimum_assembled_participants: 1,
        stand_down_from: 80,
        axes: [
            {
                axis_id: 'lukavica_hold_1993',
                name: 'Lukavica 1993',
                brigades: ['rs_4th_sarajevo_light_infantry'],
                // as the Lukavica Barracks Hold: the Sarajevo urban guard cell, where a decisive
                // capture is not plausible
                objectives: ['op:novo_sarajevo:sarajevo_dio_novo_sarajevo'],
                staging_osid: 'op:novo_sarajevo:lukavica',
            },
        ],
    },
    {
        // calib-oct95az R (rulings §457, §458): calibration assumption (owner directive
        // 2026-11-05), not a sourced roster. Ilidža Rudnik (painted RS at April and October 1995)
        // has no RS brigade on it from t110: the 2nd Sarajevo LI covers it from Mišević while in
        // SRK probes, and Zamah 2 (the 146th from Rajčići) takes it at t118 (1.30 h / 1.24 i).
        // The 3rd Sarajevo (F_RS_0001) is the task group 2 front anchor at Rečica and is not
        // free. The 4th Sarajevo LI, idle at Pale Podgrab from t84 to t189 in both modes (in no
        // op), stands on Rudnik from t106; the 1st Sarajevo Mech stays on Podgrab. It attacks
        // only on a decisive forecast. The objective, Rajčići, borders Rudnik (§449.3). Outside
        // the queue and dated by enqueue_from/prestage_from with no available_from, so nothing
        // is reserved before t106 (§453). Ordinary operation: no control write.
        corps: 'vrs_sarajevo_romanija',
        faction: 'RS',
        name: 'Rudnik Line Hold 1994 (Model)',
        staging_osid: 'op:ilidza:rudnik_2',
        outside_authored_queue: true,
        prestage_from: 106,
        enqueue_from: 157, // lane 1w W4 (§687): was 112; on L-A i the hold takes Rajčići at t115 (4.16); with no live hold before t157 the 4th Sarajevo stays on Rudnik (prestage 106) and does not attack Rajčići before A95
        planning_duration: 77, // a hold stands in planning until its stand-down
        min_attack_outcome: 'decisive_victory',
        minimum_viable_participants: 1,
        minimum_assembled_participants: 1,
        stand_down_from: 189,
        axes: [
            {
                axis_id: 'rudnik_hold_1994',
                name: 'Rudnik 1994',
                brigades: ['rs_4th_sarajevo_light_infantry'],
                objectives: ['op:visoko:rajcici_2'],
                staging_osid: 'op:ilidza:rudnik_2',
            },
        ],
    },
    {
        // calib-oct95au G1 (rulings §440.3, §445.4, §446.3): calibration assumption (owner directive
        // 2026-11-05), not a sourced roster. D1 (§433.3) with stand_down 68 instead of 103.
        // Travnik Gluha Bukovica (painted RBiH) has no RBiH brigade on it when Operacija Obala
        // takes it at t66: every nearby 3rd Corps brigade is in the Central Bosnia
        // Counteroffensive (execution t65, recovery t66). The 306th Mountain (runtime id
        // arbih_706th_muslim_mountain, home Travnik), idle at Maglaj Liješnica, stands on it from
        // t58 and stands down at t68, so it is not held through t70 (§435).
        // It attacks only on a decisive forecast. Ordinary operation: no control write.
        corps: 'arbih_3rd_corps',
        faction: 'RBiH',
        name: 'Gluha Bukovica Hold 1993 (Model)',
        staging_osid: 'op:travnik:gluha_bukovica',
        outside_authored_queue: true,
        prestage_from: 56,
        available_from: 58,
        planning_duration: 10, // a hold stands in planning until its stand-down
        min_attack_outcome: 'decisive_victory',
        minimum_viable_participants: 1,
        minimum_assembled_participants: 1,
        stand_down_from: 68,
        axes: [
            {
                axis_id: 'gluha_bukovica_hold_1993',
                name: 'Gluha Bukovica 1993',
                brigades: ['arbih_706th_muslim_mountain'],
                objectives: ['op:teslic:blatnica_2'],
                staging_osid: 'op:travnik:gluha_bukovica',
            },
        ],
    },
    {
        // calib-oct95br part 69 (lever, §230): calibration assumption (owner directive 2026-11-05),
        // not a sourced roster. On tip 28ab802dd the 1st Krajina's Operacija Istok (planned t60)
        // takes Gluha Bukovica at t65 (2.13) from the 306th alone. The 372nd, idle on Maglaj town
        // from t40 to t91 and in no operation roster after 1992, stands beside it from about t60
        // to t104. Dated by enqueue_from with no available_from, so nothing is reserved before it
        // injects. It attacks only on a decisive forecast. Ordinary operation: no control write.
        corps: 'arbih_3rd_corps',
        faction: 'RBiH',
        name: 'Gluha Bukovica Second Hold 1993 (Model)',
        staging_osid: 'op:travnik:gluha_bukovica',
        outside_authored_queue: true,
        enqueue_from: 54,
        prestage_from: 54,
        planning_duration: 50, // a hold stands in planning until its stand-down
        min_attack_outcome: 'decisive_victory',
        minimum_viable_participants: 1,
        minimum_assembled_participants: 1,
        stand_down_from: 104,
        axes: [
            {
                axis_id: 'gluha_bukovica_second_hold_1993',
                name: 'Gluha Bukovica 1993 (2)',
                brigades: ['arbih_372nd_vitezka_mountain'],
                objectives: ['op:teslic:blatnica_2'],
                staging_osid: 'op:travnik:gluha_bukovica',
            },
        ],
    },
    {
        // o95-levers-1y M1 (§691 Maglaj posting; §230 op data, calibration assumption, not a
        // sourced roster). The 7th Muslim was on Vlašić to early September 1994, then led the
        // 3rd Corps attacks south of Teslić on 3 October and 8-17 November 1994; it never fought
        // on the Maglaj-Bočinja front in 1994 (historian seat, BB1 pp.236-237, BB2 p.480, Delić TJ
        // ¶388). On W4b it stood idle at Serići t104-124 and the 3rd Corps commander put it in
        // Operacija Jelen 2 at t125 (Donja Bočinja t128). This hold posts it to Gluha Bukovica, on
        // Vlašić's north-east slope south of Teslić, the same hold class as the Gluha Bukovica
        // holds of 1993. Reserved from prestage_from 120, live from 127, with no available_from, so
        // nothing is reserved before t120 (§453, §455). The objective, Kotor Varoš Maslovare, has
        // only RS neighbours, so the hold cannot launch. Ordinary operation: no control write.
        corps: 'arbih_3rd_corps',
        faction: 'RBiH',
        name: 'Vlašić Line Hold 1994 (Model)',
        staging_osid: 'op:travnik:gluha_bukovica',
        outside_authored_queue: true,
        enqueue_from: 127,
        prestage_from: 120,
        planning_duration: 10, // a hold stands in planning until its stand-down (127 + 10 = 137)
        min_attack_outcome: 'decisive_victory',
        minimum_viable_participants: 1,
        minimum_assembled_participants: 1,
        stand_down_from: 137,
        axes: [
            {
                axis_id: 'vlasic_line_hold_1994',
                name: 'Gluha Bukovica 1994',
                brigades: ['arbih_7th_vitezka_muslim_liberation'],
                objectives: ['op:kotor_varos:maslovare_2'],
                staging_osid: 'op:travnik:gluha_bukovica',
            },
        ],
    },
    {
        // calib-oct95br part 69 (lever, §230): calibration assumption (owner directive 2026-11-05),
        // not a sourced roster. With the Gluha Bukovica second hold, the 4th Corps' Operacija
        // Naprijed (t75) goes to Kreševo town instead of Posušje Sutina and takes it at t76 (1.51)
        // from the Ban Jelačić brigade's reserve. The Kreševo brigade, idle at Kiseljak Azapovići
        // from t4 and in no operation roster, stands on Kreševo town in its home municipality
        // from about t68 to t106. Dated by enqueue_from with no available_from. It attacks only
        // on a decisive forecast. Ordinary operation: no control write.
        corps: 'hvo_central_bosnia',
        faction: 'HRHB',
        name: 'Kreševo Line Hold 1993 (Model)',
        staging_osid: 'op:kresevo:kresevo_2',
        outside_authored_queue: true,
        enqueue_from: 66,
        prestage_from: 66,
        planning_duration: 40, // a hold stands in planning until its stand-down
        min_attack_outcome: 'decisive_victory',
        minimum_viable_participants: 1,
        minimum_assembled_participants: 1,
        stand_down_from: 106,
        axes: [
            {
                axis_id: 'kresevo_hold_1993',
                name: 'Kreševo 1993',
                brigades: ['hrhb_kreevo_brigade'],
                objectives: ['op:kresevo:mratinici'],
                staging_osid: 'op:kresevo:kresevo_2',
            },
        ],
    },
    {
        // calib-oct95bs part 70 (lever, §230): calibration assumption (owner directive 2026-11-05),
        // not a sourced roster. The Kreševo brigade alone holds Kreševo town t74-77 and falls at
        // t78 (2.16, 445th+448th, Operacija Naprijed). The Ban Jelačić brigade, idle at Kiseljak
        // Brnjači from t4 and in no operation roster, stands beside it in a separate hold from
        // about t68 to t106. Dated by enqueue_from with no available_from. It attacks only on a
        // decisive forecast. Ordinary operation: no control write.
        // Engine audit 17c (§596, DATA): re-staged from Kreševo town (op:kresevo:kresevo_2) to
        // Kiseljak Brnjači, where the brigade stood t41-65. Staged on Kreševo it left Kiseljak town
        // (kiseljak_2, gromiljak_2, brnjaci_2) with no garrison, and once the E1 lock was gone the
        // live war let the 1st Corps take all three from militia at t94-98. The HVO held the
        // Kiseljak pocket to Washington (Kordić TJ ¶756, ¶759); Ban Jelačić was its brigade.
        corps: 'hvo_central_bosnia',
        faction: 'HRHB',
        name: 'Kiseljak Line Hold 1993 (Model)',
        staging_osid: 'op:kiseljak:brnjaci_2',
        outside_authored_queue: true,
        enqueue_from: 66,
        prestage_from: 66,
        planning_duration: 40, // a hold stands in planning until its stand-down
        min_attack_outcome: 'decisive_victory',
        minimum_viable_participants: 1,
        minimum_assembled_participants: 1,
        stand_down_from: 106,
        axes: [
            {
                axis_id: 'kiseljak_hold_1993',
                name: 'Kiseljak 1993',
                brigades: ['hrhb_ban_jelai_brigade'],
                // part 74 (§599): the objective must border the staging cell (§449.3). Kreševo
                // Mratinići borders Kreševo town, not Brnjači; Kiseljak Draževići is RBiH-held
                // (painted J93 and A94) and borders Brnjači.
                objectives: ['op:kiseljak:drazevici'],
                staging_osid: 'op:kiseljak:brnjaci_2',
            },
        ],
    },
    {
        // calib-oct95br part 69 / calib-oct95bs part 70 (lever, §230): calibration assumption
        // (owner directive 2026-11-05), not a sourced roster. Posušje Sutina (painted HRHB) has no
        // HVO brigade on it once the 4th Corps takes Jablanica Doljani (t69): its probes find it
        // empty, and with Kreševo and Briješnica held, Operacija Naprijed takes it against reserve
        // militia. The Posušje brigade, idle at Stolac Rotimlja from t15 and in no operation
        // roster, stands on Sutina in its home municipality from about t71 to t106: it leaves
        // after Doljani falls (t68, late July 1993), so it never defends Doljani. Dated by
        // enqueue_from with no available_from. It attacks only on a decisive forecast. Ordinary
        // operation: no control write. The objective, Mostar Gornja Drežnica, is RBiH-held and
        // borders Sutina (§449.3); part 69 named Jablanica Doljani, which is still HRHB at t56,
        // so the hold was skipped at injection (all_objectives_owned).
        corps: 'hvo_southeast_herzegovina',
        faction: 'HRHB',
        name: 'Sutina Line Hold 1993 (Model)',
        staging_osid: 'op:posusje:sutina_2',
        outside_authored_queue: true,
        enqueue_from: 69,
        prestage_from: 69,
        planning_duration: 37, // a hold stands in planning until its stand-down
        min_attack_outcome: 'decisive_victory',
        minimum_viable_participants: 1,
        minimum_assembled_participants: 1,
        stand_down_from: 106,
        axes: [
            {
                axis_id: 'sutina_hold_1993',
                name: 'Sutina 1993',
                brigades: ['hvo_posusje_brigade'],
                objectives: ['op:mostar:gornja_dreznica'],
                staging_osid: 'op:posusje:sutina_2',
            },
        ],
    },
    {
        // calib-oct95bw part 74 (lever, §230; rulings §597): calibration assumption (owner directive
        // 2026-11-05), not a sourced roster. Široki Brijeg Lise (HRHB to Washington) has no HVO
        // brigade on it: its own Mario Hrkač Čikota brigade leaves for Mostar Hodbina at t11 and
        // stays there, so once the 4th Corps stages on Gornja Drežnica (E1/E3 line, t79) Lise reads
        // as the weakest cell and Operacija Naprijed takes it at t80 against the Posušje brigade's
        // reserve. The Čikota brigade stands on Lise, its home cell, from about t71 to t106; Hodbina
        // keeps the Herceg Stjepan brigade. Dated with the Sutina hold, by enqueue_from with no
        // available_from. It attacks only on a decisive forecast. Ordinary operation: no control
        // write. The objective, Mostar Gornja Drežnica, is RBiH-held and borders Lise (§449.3).
        corps: 'hvo_southeast_herzegovina',
        faction: 'HRHB',
        name: 'Lise Line Hold 1993 (Model)',
        staging_osid: 'op:listica:lise',
        outside_authored_queue: true,
        enqueue_from: 69,
        prestage_from: 69,
        planning_duration: 37, // a hold stands in planning until its stand-down
        min_attack_outcome: 'decisive_victory',
        minimum_viable_participants: 1,
        minimum_assembled_participants: 1,
        stand_down_from: 106,
        axes: [
            {
                axis_id: 'lise_hold_1993',
                name: 'Lise 1993',
                brigades: ['hrhb_mario_hrka_ikota_brigade'],
                objectives: ['op:mostar:gornja_dreznica'],
                staging_osid: 'op:listica:lise',
            },
        ],
    },
    {
        // calib-oct95bt part 71 (lever, §230; rulings §586 HIST-DOLJANI-T75): calibration
        // assumption (owner directive 2026-11-05), not a sourced roster. With the Posušje brigade on
        // Sutina only from t71, Duvno Kongora has no HVO brigade on it and Operacija Naprijed takes
        // it at t77. The Kralj Petar Krešimir IV brigade, idle at Livno from t0 and in no operation
        // roster before 1995, stands on Kongora in the next municipality from about t71 to t106.
        // Dated by enqueue_from with no available_from. It attacks only on a decisive forecast.
        // Ordinary operation: no control write. The objective, Jablanica Doljani, borders Kongora
        // (§449.3) and is RBiH-held once the 4th Corps takes it (t68); before that the hold skips.
        corps: 'hvo_tomislavgrad',
        faction: 'HRHB',
        name: 'Kongora Line Hold 1993 (Model)',
        staging_osid: 'op:duvno:kongora',
        outside_authored_queue: true,
        enqueue_from: 69,
        prestage_from: 69,
        planning_duration: 37, // a hold stands in planning until its stand-down
        min_attack_outcome: 'decisive_victory',
        minimum_viable_participants: 1,
        minimum_assembled_participants: 1,
        stand_down_from: 106,
        axes: [
            {
                axis_id: 'kongora_hold_1993',
                name: 'Kongora 1993',
                brigades: ['hrhb_kralj_petar_kreimir_iv_brigade'],
                objectives: ['op:jablanica:doljani_2'],
                staging_osid: 'op:duvno:kongora',
            },
        ],
    },
    {
        // calib-oct95bu part 72 (lever, §230): calibration assumption (owner directive
        // 2026-11-05), not a sourced roster. Ilijaš Srednje (painted RS at April 1995) has no RS
        // brigade on it: it is covered from Dragoradi/Krivajevići by the 1st Romanija and 3rd
        // Sarajevo, and the Srednje Attack (Model) takes it at t139 (147th, 1.77 against the 1st
        // Romanija) while both are in an SRK planner operation. The 65th Protection Regiment,
        // idle at Han Pijesak Godjenje t90-114 and then at Centar Sarajevo Radava t119-188 in no
        // operation in either mode, stands on Srednje from about t113 to t160. Dated by
        // enqueue_from/prestage_from with no available_from, so nothing is reserved before t113
        // (§453). It attacks only on a decisive forecast. The objective, Breza Podgora, borders
        // Srednje (§449.3) and is RBiH-held. Hosted on the SRK (the Main Staff regiment is loaned
        // at injection, as in Lukavac 93); outside the queue it takes no SRK operation slot
        // (HOLD-FREES-COMMANDER). Ordinary operation: no control write.
        corps: 'vrs_sarajevo_romanija',
        faction: 'RS',
        name: 'Srednje Line Hold 1995 (Model)',
        staging_osid: 'op:ilijas:srednje',
        outside_authored_queue: true,
        enqueue_from: 113,
        prestage_from: 113,
        planning_duration: 47, // a hold stands in planning until its stand-down
        min_attack_outcome: 'decisive_victory',
        minimum_viable_participants: 1,
        minimum_assembled_participants: 1,
        stand_down_from: 160,
        axes: [
            {
                axis_id: 'srednje_hold_1995',
                name: 'Srednje 1995',
                brigades: ['rs_65th_protection_motorized_regiment'],
                objectives: ['op:breza:podgora'],
                staging_osid: 'op:ilijas:srednje',
            },
        ],
    },
    {
        // calib-oct95bv part 73 (lever, §230): calibration assumption (owner directive
        // 2026-11-05), not a sourced roster. Kalesija Seher (painted RS at April 1995) is held by
        // the 2nd Majevica (800) alone; the 2nd Corps' Operacija Prevoj 2 takes it at t116-118
        // (1.56, 1.59, then 4.88). The 1st Birač (2000), idle at Šekovići Kastijelj t100-125 in no
        // operation in either mode, stands on Seher from about t110 to t160, as it stood on
        // Gojčin in the Gojčin Line Hold (Model). Dated by enqueue_from/prestage_from with no
        // available_from, so nothing is reserved before t108 (§453). It attacks only on a
        // decisive forecast. The objective, Kalesija Selo, borders Seher (§449.3) and is
        // RBiH-held. Outside the queue it takes no Drina Corps operation slot
        // (HOLD-FREES-COMMANDER). Ordinary operation: no control write.
        corps: 'vrs_drina',
        faction: 'RS',
        name: 'Seher Line Hold 1995 (Model)',
        staging_osid: 'op:kalesija:seher_2',
        outside_authored_queue: true,
        enqueue_from: 108,
        prestage_from: 108,
        planning_duration: 52, // a hold stands in planning until its stand-down
        min_attack_outcome: 'decisive_victory',
        minimum_viable_participants: 1,
        minimum_assembled_participants: 1,
        stand_down_from: 160,
        axes: [
            {
                axis_id: 'seher_hold_1995',
                name: 'Seher 1995',
                brigades: ['rs_1st_birac'],
                objectives: ['op:kalesija:kalesija_selo'],
                staging_osid: 'op:kalesija:seher_2',
            },
        ],
    },
    {
        // calib-oct95au M1′ (rulings §445.7, §447): calibration assumption (owner directive
        // 2026-11-05), not a sourced roster. Doboj Matuzići (painted RBiH) is held by the 374th
        // from Novi Miljanovci alone when the 1st Krajina's Operacija Sjever takes it at t77
        // (victory, 1.81). M1 (the 2nd Tuzla from Seona) never injected: Seona has no RBiH path
        // to Matuzići until RBiH takes Vareš Gornja Borovica from HRHB at t82 (staging_unreachable,
        // a trajectory condition). The 373rd Slavna Mountain, idle on the adjacent Tešanj Lepenica
        // from t56 and in no operation roster, stands on Matuzići from t70 and stands down at t104.
        // It attacks only on a decisive forecast. Ordinary operation: no control write.
        // calib-oct95bi H373 (§348, §449.3): the objective was Grapska Gornja, which does not
        // border Matuzići; its only RBiH neighbour is Doboj-east Klokotnica. In planning the
        // attack evaluator marches a participant to a friendly neighbour of its objective, so
        // once RBiH took Vareš Gornja Borovica (t82) the 373rd was column-marched from Matuzići
        // round Ozren to Klokotnica (ordered t83, arrived t90) and Matuzići stood empty. Boljanić
        // borders Matuzići (and Grapska), so the hold now keeps its brigade on its line.
        corps: 'arbih_3rd_corps',
        faction: 'RBiH',
        name: 'Matuzići Line Hold 1993 (Model)',
        staging_osid: 'op:doboj:matuzici_2',
        outside_authored_queue: true,
        prestage_from: 66,
        available_from: 70,
        planning_duration: 34, // a hold stands in planning until its stand-down
        min_attack_outcome: 'decisive_victory',
        minimum_viable_participants: 1,
        minimum_assembled_participants: 1,
        stand_down_from: 104,
        axes: [
            {
                axis_id: 'matuzici_hold_1993',
                name: 'Matuzići 1993',
                brigades: ['arbih_373rd_slavna_mountain'],
                objectives: ['op:doboj:boljanic_2'],
                staging_osid: 'op:doboj:matuzici_2',
            },
        ],
    },
    {
        // calib-oct95p J (§230, §351): calibration assumption (owner directive 2026-11-05), not a sourced roster. With the
        // Gojčin–Šeher Hold the 2nd Corps keeps its northern brigades on the Lopare/Brčko front,
        // and Lopare Jablanica, a salient cell no RS brigade stands on, falls empty (Rijeka t103 at
        // 14.08; Prevoj 3 t168 at 14.94). The 3rd Semberija, idle at Zvornik Križevići from t80,
        // stands on Jablanica from t82 to t170, when it hands over to the Lopare Line Hold's
        // Gojčin axis as authored. The objective, Tuzla Husino, lies behind ARBiH-held ground, so
        // the hold never attacks. Ordinary operation: no control write.
        // §455: dated by `available_from: 82`, so `getReservedPrePlannedBrigadeIds` reserves the
        // 3rd Semberija from t0 (out of emergent ops and task groups until t82). That t0
        // reservation is part of the calibrated base (Jan93/Apr94 closed with it); do not re-date.
        corps: 'vrs_east_bosnian',
        faction: 'RS',
        name: 'Jablanica Line Hold (Model)',
        staging_osid: 'op:lopare:jablanica_2',
        outside_authored_queue: true,
        // §619 re-close A94 (engine audit 17c): prestaged from 76, was 80. With the contact-graph
        // fix the 2nd Corps forms Operacija Zamah at t79 and the 211th takes the empty cell at t81
        // (h/i188_CG2); the 3rd Semberija, released by the Gojčin–Šeher Hold at t76, routed via
        // Zvornik Križevići and reached Jablanica only at t84. available_from stays 82 (§455).
        // Bundle 2: prestaged from 72 (76 still let the march, five turns, end after t81), with
        // the Gojčin–Šeher Hold standing down at 72 to free it.
        // calib2 lane o95-levers-1w L-A (§686, §230 op data, calibration assumption; not a sourced
        // roster): with the four fixes ON (Fix B) the 2nd Corps' t60 campaign lists Jablanica 2,
        // empty until the 3rd Semberija comes, and Operacija Most takes it at t63 against militia.
        // The 3rd Majevica, idle at Priboj 2 from t18 and on Jablanica at the war's start, stands
        // on it from about t54 (prestage 52); the 3rd Semberija still comes once the Gojčin–Šeher
        // Hold releases it at 72. Prestage gate only; available_from stays 82 (§455).
        prestage_from: 52,
        available_from: 82,
        planning_duration: 88, // a hold stands in planning until its stand-down
        min_attack_outcome: 'decisive_victory',
        minimum_viable_participants: 1,
        minimum_assembled_participants: 1,
        stand_down_from: 170,
        axes: [
            {
                axis_id: 'jablanica_hold',
                name: 'Lopare Jablanica',
                brigades: ['rs_3rd_majevica_infantry', 'rs_3rd_semberija_light_infantry'],
                objectives: ['op:tuzla:husino_2'],
                staging_osid: 'op:lopare:jablanica_2',
            },
        ],
    },
    {
        // §619 re-close A94 (engine audit 17c): calibration assumption (§230), not a sourced roster.
        // With the contact-graph fix the 2nd Corps forms Operacija Snijeg 2 (h, t99) / Sjena 2 (i,
        // t97): the 210th, 211th, 212th and 215th come down from Gradačac and take Modriča Škugrić
        // Gornji (painted RS at Apr 1994 and Apr 1995) from the 1st Vujak, alone on it, at t99-102.
        // The 1st Posavina, stacked with the 2nd Posavina on Šamac Domaljevac, stands beside the
        // 1st Vujak from t92 to the April 1995 checkpoint. The objective, Srebrenik, is three hops
        // behind ARBiH-held Gradačac, so the hold never attacks. Outside the authored queue, dated
        // by enqueue_from with no available_from (§453). Ordinary operation: no control write.
        corps: 'vrs_east_bosnian',
        faction: 'RS',
        name: 'Škugrić Line Hold 1994 (Model)',
        staging_osid: 'op:modrica:skugric_gornji_2',
        outside_authored_queue: true,
        enqueue_from: 92,
        prestage_from: 92,
        planning_duration: 65, // a hold stands in planning until its stand-down
        min_attack_outcome: 'decisive_victory',
        minimum_viable_participants: 1,
        minimum_assembled_participants: 1,
        stand_down_from: 157,
        axes: [
            {
                axis_id: 'skugric_hold_1994',
                name: 'Modriča Škugrić',
                brigades: ['rs_1st_posavina_infantry'],
                objectives: ['op:srebrenik:srebrenik_2'],
                staging_osid: 'op:modrica:skugric_gornji_2',
            },
        ],
    },
    {
        // calib2 apr1994 i2 (rulings §230.4a, §251.3, §205.4): calibration assumption (owner
        // directive 2026-11-05), not a sourced roster. Ilidža Sarajevo-dio (painted RS) falls to
        // the ARBiH's Operacija Most at t71 (Put at t68 when the reserve forms). The Ilidža
        // brigade and the late Ilidža reserve brigade stand on the cell from t61 through that
        // window and stand down at t80. Outside the authored queue, so Lukavac 93 runs beside
        // it; it attacks Novi Grad Sarajevo-dio only on a decisive forecast. Ordinary operation:
        // no control write.
        corps: 'vrs_sarajevo_romanija',
        faction: 'RS',
        name: 'Ilidža Line Hold (Model)',
        staging_osid: 'op:ilidza:sarajevo_dio_ilidza_2',
        outside_authored_queue: true,
        // i4: from t62, so the SRK commander's own t61 op (Operacija Krov) forms first; at t61 the
        // hold took the corps' one op slot and Krov never ran (i2b).
        available_from: 62,
        // calib2 apr1994 y (rulings §230.4a): calibration assumption (owner directive 2026-11-05),
        // not a sourced date. With Sarajevo-dio held, the SRK's 4th Sarajevo stays at Ilijaš
        // Podlugovi beside the 3rd at Srednje instead of moving to Kasindo, and the commander's
        // t100 Operacija Usjek takes the empty Breza Podgora. The hold stands through April 1994;
        // as a live operation it fills the SRK's one commander slot (getMaxOperationSlots).
        planning_duration: 43, // a hold stands in planning: execution with no decisive axis ends it (i2: t68)
        min_attack_outcome: 'decisive_victory',
        minimum_viable_participants: 1,
        minimum_assembled_participants: 1,
        stand_down_from: 105,
        axes: [
            {
                axis_id: 'ilidza_sarajevo_dio_hold',
                name: 'Ilidža Sarajevo-dio',
                brigades: ['rs_ilidza_brigade', 'rs_ilidza_reserve_brigade'],
                objectives: ['op:novi_grad_sarajevo:sarajevo_dio_novi_grad_sarajevo'],
                staging_osid: 'op:ilidza:sarajevo_dio_ilidza_2',
            },
        ],
    },
    {
        // calib-oct95s I1 (§230): calibration assumption (owner directive 2026-11-05), not a
        // sourced roster. Without this hold, Ilijaš Dragoradi and Krivajevići (painted RS) fall to
        // the 2nd Corps' Nada at t73-74: the 1st Romanija leaves Dragoradi at t65 for the Trnovo
        // Greben, and the 3rd Sarajevo goes from a Pale probe to Lukavica, so Krivajevići is empty
        // t60-73. The hold stands in planning t61-105. The 1st Romanija is its one participant and
        // stands on Dragoradi throughout; it attacks Olovo (RBiH at every checkpoint) only on a
        // decisive forecast. The 3rd Sarajevo is not in the operation: the hold's dated prestage
        // brings it to Krivajevići at t63 and holds it there to t105, except t66-77, when the
        // Trnovo Greben commits it (it plans on Krivajevići to t68, fights at Podgrab/Gornje Pale
        // t69-73, passes Lukavica t74 and Gornje Pale t75-77, and is back on Krivajevići from t78).
        // Krivajevići is not attacked while it is away. Measured in both modes (calib-oct95t,
        // §364.1). Ordinary operation: no control write.
        corps: 'vrs_sarajevo_romanija',
        faction: 'RS',
        name: 'Ilijaš Line Hold 1993 (Model)',
        staging_osid: 'op:ilijas:dragoradi',
        outside_authored_queue: true,
        prestage_from: 60,
        available_from: 61,
        planning_duration: 44, // a hold stands in planning until its stand-down
        min_attack_outcome: 'decisive_victory',
        minimum_viable_participants: 1,
        minimum_assembled_participants: 1,
        stand_down_from: 105,
        axes: [
            {
                axis_id: 'ilijas_dragoradi_hold_1993',
                name: 'Dragoradi 1993',
                brigades: ['rs_1st_romanija_infantry'],
                objectives: ['op:olovo:olovo_2'],
                staging_osid: 'op:ilijas:dragoradi',
            },
            {
                axis_id: 'ilijas_krivajevici_hold_1993',
                name: 'Krivajevići 1993',
                brigades: ['rs_3rd_sarajevo_infantry'],
                objectives: ['op:vares:ravne'],
                staging_osid: 'op:ilijas:krivajevici',
            },
        ],
    },
    {
        // calib-oct95am H1 (rulings §425.5 A, §230): calibration assumption (owner directive
        // 2026-11-05), not a sourced roster. Binježevo (painted RBiH for January 1993) stands for
        // the ARBiH Hrasnica–Butmir–Igman zone (BB1 printed p.185 [PDF 222]). Its full-strength
        // defender, the 102nd, leaves at t11 for the Trnovo Eastern Counterattack (Model), and the
        // SRK's 1st Sarajevo Mechanized takes the cell at t15 from the 104th at 100 men. The 182nd
        // (500 men at Luke, two hops away, in no operation t5-t40) is otherwise sent to Foča
        // Mazlina by a t6 sector reassignment; this hold prestages it onto Binježevo from t4 and
        // stands in planning t8-45. It attacks Ilidža Sarajevo-dio (RS from t1; painted RS) only on
        // a decisive forecast. Outside the authored queue: with HOLD_FREES_COMMANDER it uses no
        // 1st Corps operation slot. Ordinary operation: no control write.
        corps: 'arbih_1st_corps',
        faction: 'RBiH',
        name: 'Binježevo Line Hold 1992 (Model)',
        staging_osid: 'op:hadzici:binjezevo',
        outside_authored_queue: true,
        prestage_from: 4,
        available_from: 8,
        planning_duration: 37, // a hold stands in planning until its stand-down
        min_attack_outcome: 'decisive_victory',
        minimum_viable_participants: 1,
        minimum_assembled_participants: 1,
        stand_down_from: 45,
        axes: [
            {
                axis_id: 'hadzici_binjezevo_hold_1992',
                name: 'Binježevo 1992',
                brigades: ['arbih_182nd_vitezka_light'],
                objectives: ['op:ilidza:sarajevo_dio_ilidza_2'],
                staging_osid: 'op:hadzici:binjezevo',
            },
        ],
    },
    {
        // calib-oct95ao L (rulings §428.2, §230): calibration assumption (owner directive
        // 2026-11-05), not a sourced roster. Lukavica (painted RS for January 1993) never has an
        // on-cell RS defender t20-40, so any costly victory flips it (§211a); on J3+E2 it is held
        // only by the t27 probe-target draw (part 40's read, §428.1). The SRK's 2nd Sarajevo Light
        // Infantry (~1,880 men, in no operation t22-46 on J3+E2) is prestaged onto the cell from
        // t29 and stands in planning t30-46. It attacks Novo Sarajevo Sarajevo-dio (RBiH, ~5,800
        // men on the cell; a Sarajevo urban guard cell, the only adjacent RBiH cell where a
        // decisive capture is not plausible: Delijaš is empty from t33) only on a decisive
        // forecast. Outside the authored queue: with HOLD_FREES_COMMANDER it uses no SRK operation
        // slot (the Ilidža Line Hold's i4 note predates that flag). Ordinary operation: no control
        // write.
        corps: 'vrs_sarajevo_romanija',
        faction: 'RS',
        name: 'Lukavica Barracks Hold (Model)',
        staging_osid: 'op:novo_sarajevo:lukavica',
        outside_authored_queue: true,
        prestage_from: 29,
        available_from: 30,
        planning_duration: 16, // a hold stands in planning until its stand-down
        min_attack_outcome: 'decisive_victory',
        minimum_viable_participants: 1,
        minimum_assembled_participants: 1,
        stand_down_from: 46,
        axes: [
            {
                axis_id: 'novo_sarajevo_lukavica_hold_1992',
                name: 'Lukavica 1992',
                brigades: ['rs_2nd_sarajevo_light_infantry'],
                objectives: ['op:novo_sarajevo:sarajevo_dio_novo_sarajevo'],
                staging_osid: 'op:novo_sarajevo:lukavica',
            },
        ],
    },
    // calib2 oct1995 (ruling §290.1): the Ilidža Line Hold 1995 (Model) is dropped; on 260327d0b
    // Plamičak 2 still took Ilidža Sarajevo-dio (t177) and the hold bought no cell.
    {
        // calib2 oct1995 item 2 (rulings §230; orchestrator order 2026-12-06): calibration
        // assumption (owner directive 2026-11-05), not a sourced roster. Mostar Vranjevići,
        // Nevesinje Hrušta and Kalinovik Sela (painted RS at every checkpoint) fall to the
        // ARBiH's Operacija Odluka 2 (t164) and Krug 2 (t169-170) against the worn Nevesinje
        // and Kalinovik brigades (cohesion about 20). The Trebinje brigade, idle at Trebinje
        // Ivanica all war, moves up from t148 (five to six hops) and stands on Hrušta, which
        // borders all three cells, to the October 1995 checkpoint; it attacks only on a decisive
        // forecast. Outside the authored queue; as a live operation it fills the Herzegovina
        // Corps' one commander slot. Ordinary operation: no control write.
        corps: 'vrs_herzegovina',
        faction: 'RS',
        name: 'Nevesinje Line Hold (Model)',
        staging_osid: 'op:nevesinje:hrusta_2',
        outside_authored_queue: true,
        prestage_from: 148,
        // Dated by enqueue_from with no available_from, so getReservedPrePlannedBrigadeIds does not
        // hold the roster out of task-group donor selection from t0 (I2: play moved from t73).
        enqueue_from: 160,
        planning_duration: 29, // a hold stands in planning until its stand-down
        min_attack_outcome: 'decisive_victory',
        minimum_viable_participants: 1,
        minimum_assembled_participants: 1,
        stand_down_from: 189,
        axes: [
            {
                axis_id: 'nevesinje_hrusta_hold',
                name: 'Hrušta',
                brigades: ['rs_trebinje_brigade'],
                objectives: ['op:konjic:bijela_2'],
                staging_osid: 'op:nevesinje:hrusta_2',
            },
        ],
    },
    {
        // calib2 oct1995 B (rulings §291 B; successor brief 2026-12-06): calibration assumption
        // (owner directive 2026-11-05), not a sourced roster. Kalinovik Sela (painted RS at every
        // checkpoint) falls to the ARBiH's Krug 2 (history t168-170, improvising t165-167) against
        // the worn Kalinovik brigade (about 950 men, cohesion 21-27). The Gacko brigade, idle at
        // Pale Podgrab and never in an operation t130-188, moves up from t152 and stands on Sela
        // to the October 1995 checkpoint; it attacks Ljuta only on a decisive forecast. Outside
        // the authored queue (an outside-queue hold uses no corps slot). Dated by enqueue_from
        // with no available_from (I2 trap). Ordinary operation: no control write.
        corps: 'vrs_herzegovina',
        faction: 'RS',
        name: 'Kalinovik Sela Line Hold (Model)',
        staging_osid: 'op:kalinovik:sela_2',
        outside_authored_queue: true,
        prestage_from: 152,
        enqueue_from: 160,
        planning_duration: 29, // a hold stands in planning until its stand-down
        min_attack_outcome: 'decisive_victory',
        minimum_viable_participants: 1,
        minimum_assembled_participants: 1,
        stand_down_from: 189,
        axes: [
            {
                axis_id: 'kalinovik_sela_hold',
                name: 'Sela',
                brigades: ['rs_gacko_brigade'],
                objectives: ['op:konjic:ljuta'],
                staging_osid: 'op:kalinovik:sela_2',
            },
        ],
    },
    {
        // calib2 oct1995 B (rulings §291 B; successor brief 2026-12-06): calibration assumption
        // (owner directive 2026-11-05), not a sourced roster. Mostar Vranjevići (painted RS at
        // every checkpoint) falls to the ARBiH's Odluka 2 (history t164) and Šahin 2 (improvising
        // t142) with no RS brigade on the cell. The Čajniče brigade, idle on the Goražde ring,
        // moves up from t128 and stands on Vranjevići to the October 1995 checkpoint; it attacks
        // Blagaj only on a decisive forecast. Outside the authored queue (an outside-queue hold
        // uses no corps slot). Dated by enqueue_from with no available_from (I2 trap). Ordinary
        // operation: no control write.
        corps: 'vrs_herzegovina',
        faction: 'RS',
        name: 'Vranjevići Line Hold (Model)',
        staging_osid: 'op:mostar:vranjevici_2',
        outside_authored_queue: true,
        prestage_from: 128,
        enqueue_from: 135,
        planning_duration: 54, // a hold stands in planning until its stand-down
        min_attack_outcome: 'decisive_victory',
        minimum_viable_participants: 1,
        minimum_assembled_participants: 1,
        stand_down_from: 189,
        axes: [
            {
                axis_id: 'mostar_vranjevici_hold',
                name: 'Vranjevići',
                brigades: ['rs_ajnie_brigade'],
                objectives: ['op:mostar:blagaj_2'],
                staging_osid: 'op:mostar:vranjevici_2',
            },
        ],
    },
    {
        // calib2 apr1994 g1 (rulings §230.4a, §248): calibration assumption (owner directive
        // 2026-11-05), not a sourced roster. Gojčin (painted RS) falls to the ARBiH's
        // Operacija Pravda at t86 at odds 1.20. The 1st Birac, idle at Zvornik Križevići,
        // stands on Gojčin through that window; it attacks only on a decisive forecast. Ordinary
        // operation: no control write.
        // calib2 oct1995 (rulings §287.2): calibration assumption (owner directive 2026-11-05),
        // not a sourced roster. The plan queues behind Zvezda 94 (t93-96) and injects at t96 in
        // both modes, so its stand-down is t96, its real injection turn (was t92: the prestage
        // held the 1st Birač on Gojčin t92-95 past the stand-down, and the live op ended at t98).
        corps: 'vrs_drina',
        faction: 'RS',
        name: 'Gojčin Line Hold (Model)',
        staging_osid: 'op:kalesija:gojcin_2',
        enqueue_from: 76,
        prestage_from: 76,
        available_from: 79,
        planning_duration: 2,
        min_attack_outcome: 'decisive_victory',
        minimum_viable_participants: 1,
        minimum_assembled_participants: 1,
        stand_down_from: 96,
        axes: [
            {
                axis_id: 'gojcin_hold',
                name: 'Gojčin',
                brigades: ['rs_1st_birac'],
                objectives: ['op:kalesija:kalesija_selo'],
                staging_osid: 'op:kalesija:gojcin_2',
            },
        ],
    },
    {
        // calib-oct95at E2′ (rulings §443, §444): calibration assumption (owner directive
        // 2026-11-05), not a sourced roster. Konjic Bijela (painted RS) has no brigade on it at
        // t73-75: the Nevesinje and Foča brigades go to Operacija Zaslon, and the 4th Corps'
        // Operacija Odluka takes it at t75 (decisive, 4.91) against the 2nd Herzegovina LI's
        // reserve contribution alone. The Čajniče brigade, in no operation t60-110 and moved by
        // the distributor towards Konjic anyway (Patkovina t70, Sitnik t82), stands on Bijela
        // from t66 until the Konjic Line Hold's Kalinovik brigade takes over at t90. It attacks
        // only on a decisive forecast. Ordinary operation: no control write.
        corps: 'vrs_herzegovina',
        faction: 'RS',
        name: 'Bijela Line Hold 1993 (Model)',
        staging_osid: 'op:konjic:bijela_2',
        outside_authored_queue: true,
        prestage_from: 62,
        available_from: 66,
        // calib-oct95br part 69 (lever, §230): on tip 28ab802dd (h) the Čajniče brigade leaves
        // Bijela at its t90 stand-down for Glavatičevo (t92), and the Kalinovik brigade alone
        // loses Bijela to the Bijela Raid at t104. It now stands until t106 (as it already does
        // in i and on the closed Apr94 line). Stand-down only; the t0 reservation is unchanged.
        planning_duration: 40, // a hold stands in planning until its stand-down
        min_attack_outcome: 'decisive_victory',
        minimum_viable_participants: 1,
        minimum_assembled_participants: 1,
        stand_down_from: 106,
        axes: [
            {
                axis_id: 'bijela_hold_1993',
                name: 'Bijela 1993',
                brigades: ['rs_ajnie_brigade'],
                objectives: ['op:konjic:dzepi_2'],
                staging_osid: 'op:konjic:bijela_2',
            },
        ],
    },
    {
        // calib2 apr1994 (rulings §230.4a): calibration assumption (owner directive 2026-11-05),
        // not a sourced roster. Konjic Bijela, Glavatičevo and Mostar Kružanj (painted RS) rest
        // on the Nevesinje brigade alone, and the ARBiH 4th Corps takes them in late-1994 runs
        // (Val t95, Slap t102-103). The Kalinovik brigade, idle at Pale Podgrab after Lukavac 93,
        // goes back south and stands on Bijela; it attacks only on a decisive forecast.
        // Ordinary operation: no control write.
        corps: 'vrs_herzegovina',
        faction: 'RS',
        name: 'Konjic Line Hold (Model)',
        staging_osid: 'op:konjic:bijela_2',
        enqueue_from: 84,
        prestage_from: 84,
        available_from: 90,
        // calib-oct95ar E1 (rulings §433.3, §348): calibration assumption, not sourced. With 2 the
        // hold ended t95 (opening_readiness:zero_eligible_axis) and Kalinovik left Bijela free, so
        // the Bijela Raid's first costly result flipped it. It now stands in planning until its
        // stand-down, as its text says (stand_down 104 − available 90).
        planning_duration: 14, // a hold stands in planning until its stand-down
        min_attack_outcome: 'decisive_victory',
        minimum_viable_participants: 1,
        minimum_assembled_participants: 1,
        stand_down_from: 104,
        axes: [
            {
                axis_id: 'konjic_bijela_hold',
                name: 'Konjic Bijela',
                brigades: ['rs_kalinovik_brigade'],
                objectives: ['op:konjic:dzepi_2'],
                staging_osid: 'op:konjic:bijela_2',
            },
        ],
    },
    {
        // calib2 apr1994 i4 (rulings §230.4a, §205.4): calibration assumption (owner directive
        // 2026-11-05), not a sourced roster. With Ilidža Sarajevo-dio held, the ARBiH 2nd Corps'
        // Operacija Klas (t73-t75) turns onto Gojčin and Šeher. The 1st Milići, idle at Zvornik
        // Križevići from t57 to t82, stands on Gojčin from t66 until the 1st Birac's Gojčin hold
        // takes over; it attacks only on a decisive forecast and stands down at t92. Outside the
        // Drina authored queue, so Zvezda 94 and the Gojčin hold queue as before. Ordinary
        // operation: no control write.
        corps: 'vrs_drina',
        faction: 'RS',
        name: 'Kalesija Line Hold (Model)',
        staging_osid: 'op:kalesija:gojcin_2',
        outside_authored_queue: true,
        prestage_from: 64, // i5: straight onto Gojčin (at t66 it stopped on Šeher)
        available_from: 66,
        planning_duration: 26, // a hold stands in planning until its stand-down
        min_attack_outcome: 'decisive_victory',
        minimum_viable_participants: 1,
        minimum_assembled_participants: 1,
        stand_down_from: 92,
        axes: [
            {
                axis_id: 'kalesija_hold',
                name: 'Gojčin (Kalesija)',
                brigades: ['rs_1st_milii'],
                objectives: ['op:kalesija:kalesija_selo'],
                staging_osid: 'op:kalesija:gojcin_2',
            },
        ],
    },
    {
        // calib-oct95ba GH (rulings §463): calibration assumption (owner directive 2026-11-05),
        // not a sourced roster. Kalesija Gojčin (painted RS at April 1995) is held by the 1st
        // Birac alone; once the Brka Counterattack no longer draws the 120th, the 2nd Corps'
        // Operacija Kalem 2 takes it at t137-138. The 1st Milići, idle on Šekovići Kastijelj
        // (next to Gojčin) from t100 until the Šekovići Line Hold at t158, stands on Gojčin
        // again as it did in 1993. It attacks only on a decisive forecast and stands down at
        // t141. Operation lifecycles pause from t143 to t160, and a stand-down or recovery
        // inside that window ends only at t161, which would keep the 1st Milići from the
        // Šekovići Line Hold at t158-159 (§337); standing down at t141 ends its one-turn
        // recovery at t142, before the pause. Outside the Drina authored queue; dated by
        // enqueue_from/prestage_from with no available_from, so nothing is reserved before
        // t132 (§453). Ordinary operation: no control write.
        // calib-oct95bl KL (part 64, §497 step 2; §230 op data, calibration assumption): enqueue and
        // prestage 130 (were 134/132). In h an emergent Drina plan (Operacija Grom, planning t131, no
        // execution) took the 1st Milići from Kastijelj to Bratunac at t131; the hold injected at t136
        // and the brigade reached only Šeher by t139, so Kalem 2 met the 1st Birac without it on
        // Gojčin (t138 pr 1.94 in h, 1.22 in i where it stood there). Injected at t130 the hold
        // commits the brigade before t131. Stand-down 141 and the roster are unchanged; still no
        // available_from, so nothing is reserved before t130 (§453).
        corps: 'vrs_drina',
        faction: 'RS',
        name: 'Kalesija Line Hold 1995 (Model)',
        staging_osid: 'op:kalesija:gojcin_2',
        outside_authored_queue: true,
        // §619 re-close A95 (engine audit 17c): enqueue and prestage 122 (were 130), §453 dating.
        // With the contact-graph fix the Seher Line Hold 1995 takes the 1st Birač off Gojčin
        // (t109) and Operacija Naprijed 2 takes the empty cell at t125-127 (h188_RC3); the 1st
        // Milići, idle at Šekovići Kastijelj, came only at t130. Roster and stand-down unchanged.
        // Lane o95-levers-1x ops seat (§689, a2; comment only): this hold never goes live. The
        // Seher Line Hold 1995 (vrs_drina, same objective kalesija_selo) is live from t109, so
        // omitObjectivesClaimedByActiveOperations strips this hold's only axis and injection exits
        // all_axes_claimed every turn of its window. The entry acts only through its prestage (the
        // 1st Milići is ordered toward Gojčin from t122); the stand-down and the commander-
        // reservation window do nothing. Re-dating enqueue_from is not neutral (it opens a
        // reservation window).
        enqueue_from: 122,
        prestage_from: 122,
        planning_duration: 19, // a hold stands in planning until its stand-down (122 + 19 = 141)
        min_attack_outcome: 'decisive_victory',
        minimum_viable_participants: 1,
        minimum_assembled_participants: 1,
        stand_down_from: 141,
        axes: [
            {
                axis_id: 'kalesija_hold_1995',
                name: 'Gojčin (Kalesija) 1995',
                brigades: ['rs_1st_milii'],
                objectives: ['op:kalesija:kalesija_selo'],
                staging_osid: 'op:kalesija:gojcin_2',
            },
        ],
    },
    {
        // calib-oct95bj G1 (part 62, §492.3; §230 op data, calibration assumption (owner directive
        // 2026-11-05), not a sourced roster). On 617056d5b + OQ-PRESTAGE-GATE-SYNC the 2nd Corps'
        // Operacija Kalem 2 (planning from t136) takes Kalesija Gojčin at t138 from the 1st Birac
        // (h: the 1st Milići is in Operacija Grom from t131; i: it stands beside the 1st Birac and
        // Kalem 2 still wins at pr 2.56) and Olovo Slivnje at t142. The 2nd Majevica, idle on
        // the next cell, Kalesija Šeher, from t78 with no operation to t188, steps onto Gojčin
        // once Kalem 2 has chosen its objectives (prestage and enqueue t136, one hop) and stands
        // with the 1st Birac. Šeher keeps its t136 occupant through Kalem 2's choice. It attacks
        // only on a decisive forecast and stands down at t141 (COHA). Dated by enqueue_from/
        // prestage_from with no available_from, so nothing is reserved before t136 (§453). The
        // objective, Kalesija Selo, borders Gojčin (§449.3). Ordinary operation: no control write.
        corps: 'vrs_east_bosnian',
        faction: 'RS',
        name: 'Gojčin Stack Hold 1995 (Model)',
        staging_osid: 'op:kalesija:gojcin_2',
        outside_authored_queue: true,
        enqueue_from: 136,
        prestage_from: 136,
        planning_duration: 5, // a hold stands in planning until its stand-down
        min_attack_outcome: 'decisive_victory',
        minimum_viable_participants: 1,
        minimum_assembled_participants: 1,
        stand_down_from: 141,
        axes: [
            {
                axis_id: 'gojcin_stack_1995',
                name: 'Gojčin stack 1995',
                brigades: ['rs_2nd_majevica_light_infantry'],
                objectives: ['op:kalesija:kalesija_selo'],
                staging_osid: 'op:kalesija:gojcin_2',
            },
        ],
    },
    {
        // o95-levers-1y G2 E2 (§230 op data, calibration assumption, not a sourced roster).
        // Historically the Kalesija-Gojčin line was the 1st Birač's (Osmaci battalion; BB2 p.475; HLC
        // Andrić dossier pp.11-12), with the 1st Milići south of it. In the model the Birač holds
        // Šeher and the Milići Gojčin (E1). The 2nd Romanija (Olovo-Kladanj and Žepa in history)
        // stands in for the Birač's second battalion (lane 1z historian seat,
        // o95_levers_1z_seat_historian_e2.md). The 2nd Corps' target ranking
        // does not weigh defence, so Gojčin (five RBiH approaches) is attacked first after COHA; in
        // i188_YG1 Temelj 2 took it at t161 (1.88) from Drina reserves alone. The 2nd Romanija
        // (F_RS_0002), idle at Sokolac Šaševci all late war, stands on Gojčin from t150 to the
        // end. A Drina brigade, so the Drina sector reserves still defend the cell (an East
        // Bosnian holder swapped the sector in W6). Dated by enqueue_from = prestage_from with no
        // available_from, so nothing is reserved before t150 (§453). The objective, Tuzla Husino,
        // is not adjacent, so the hold cannot launch. Ordinary operation: no control write.
        corps: 'vrs_drina',
        faction: 'RS',
        name: 'Gojčin Romanija Hold 1995 (Model)',
        staging_osid: 'op:kalesija:gojcin_2',
        outside_authored_queue: true,
        enqueue_from: 150,
        prestage_from: 150,
        planning_duration: 38, // a hold stands in planning until its stand-down (150 + 38 = 188)
        min_attack_outcome: 'decisive_victory',
        minimum_viable_participants: 1,
        minimum_assembled_participants: 1,
        stand_down_from: 188,
        axes: [
            {
                axis_id: 'gojcin_romanija_hold_1995',
                name: 'Gojčin 1995 (2nd Romanija)',
                brigades: ['F_RS_0002'],
                objectives: ['op:tuzla:husino_2'],
                staging_osid: 'op:kalesija:gojcin_2',
            },
        ],
    },
    {
        // calib2 apr1995-e (rulings §264 lever 1, §271): calibration assumption (owner directive
        // 2026-11-05), not a sourced roster. With flags A and C the ARBiH 2nd Corps forms Operacija
        // Val 2 beside Uragan 95 at t180 and takes Lopare Selo at t182 (6.51: 116th, 1st Cerska,
        // 1st Kamenica, 1st Olovo), a late capture in the eastern municipalities (gate G1); no RS
        // brigade stood on the cell. The 1st Semberija (stationary at Lopare Koraj from t160, two
        // hops) stands on Lopare Selo and the 3rd Semberija (stationary at Ugljevik Donja Trnova,
        // three hops) on Kalesija Gojčin, the other §264 cell, from t170 to the end. The
        // objective, Tuzla Husino, is three hops from Lopare Selo and four from Gojčin behind
        // ARBiH-held ground, so the hold never attacks. Outside the East Bosnian authored queue
        // and dated by enqueue_from with no available_from, so nothing is reserved before it
        // injects. Ordinary operation: no control write.
        // §613 L-a (engine audit 17c): dated 160, was 170. From t161 2nd Corps operations hit Lopare
        // Selo while only the 1st Majevica stood on it (Ponos 2 / Odbrana 2 took it t164-166). No
        // ARBiH Majevica gain in Sep-Oct 1995: BB1 ch.92 pp.384-389 (Ozren, Donji Vakuf, Krajina);
        // BB1 p.464 (3rd Majevica Bde HQ Lopare); BB2 p.472 (Majevica lines barely moved).
        corps: 'vrs_east_bosnian',
        faction: 'RS',
        name: 'Lopare Line Hold (Model)',
        staging_osid: 'op:lopare:lopare_selo_2',
        outside_authored_queue: true,
        enqueue_from: 160,
        prestage_from: 160,
        planning_duration: 30, // a hold stands in planning until its stand-down
        min_attack_outcome: 'decisive_victory',
        minimum_viable_participants: 1,
        minimum_assembled_participants: 1,
        stand_down_from: 188,
        axes: [
            {
                axis_id: 'lopare_selo_hold',
                name: 'Lopare Selo',
                brigades: ['rs_1st_semberija_light_infantry'],
                objectives: ['op:tuzla:husino_2'],
                staging_osid: 'op:lopare:lopare_selo_2',
            },
            {
                // §615 L-c (engine audit 17c): was the Gojčin axis (op:kalesija:gojcin_2). Moving the
                // 3rd Semberija to Gojčin at t176 emptied Lopare Jablanica, its only holder since the
                // Jablanica Line Hold (t80-170); Biser 2 took the empty cell at t178 (h188_EA17cL613).
                // It now stays on Jablanica to the end. No spare RS brigade exists for a third cell:
                // the 2nd and 3rd Majevica face Teočak Krstac, the Panthers the Brčko front.
                axis_id: 'jablanica_hold',
                name: 'Lopare Jablanica',
                brigades: ['rs_3rd_semberija_light_infantry'],
                objectives: ['op:tuzla:husino_2'],
                staging_osid: 'op:lopare:jablanica_2',
            },
        ],
    },
    {
        // calib2 apr1995-e (rulings §264 lever 1, §272): calibration assumption (owner directive
        // 2026-11-05), not a sourced roster. The eastern hold family's Drina half. On the emergent
        // arm the ARBiH 2nd Corps forms Operacija Lavina 3 right after the ceasefire (t162) and
        // takes Šekovići at t166 (2.09 vs the 1st Birač) and Vlasenica Grabovica at t169 (2.16 vs
        // the 1st Vlasenica), late captures in the eastern municipalities (gate G1). On the
        // historical arm Šekovići has no brigade all war and Grabovica none from t45 to t179. The
        // 1st Podrinje (stationary at Rogatica from t145 on both arms) stands on Šekovići and the
        // 5th Podrinje (stationary at Goražde Podkozara Donja or Vlasenica Pomol) on Grabovica,
        // from t158 to the end. The objective, Živinice Bašigovci, is three hops from both cells
        // behind ARBiH-held ground, so the hold never attacks. Outside the Drina authored queue and
        // dated by enqueue_from with no available_from, so nothing is reserved before it injects.
        // Ordinary operation: no control write.
        // calib2 oct1995 (d) (rulings §274.4, §278): calibration assumption (owner directive
        // 2026-11-05), not a sourced roster. The Šekovići axis takes the 1st Milići instead of the
        // 1st Podrinje, which stays on the Žepa front (SEKOVICI-HOLD-TAKES-ZEPA-BRIGADE). The 1st
        // Birač was measured first and broke G1 in both modes (Gojčin empty; worn at Šekovići).
        corps: 'vrs_drina',
        faction: 'RS',
        name: 'Šekovići Line Hold (Model)',
        staging_osid: 'op:sekovici:sekovici_2',
        outside_authored_queue: true,
        enqueue_from: 158,
        prestage_from: 158,
        planning_duration: 30, // a hold stands in planning until its stand-down
        min_attack_outcome: 'decisive_victory',
        minimum_viable_participants: 1,
        minimum_assembled_participants: 1,
        stand_down_from: 188,
        axes: [
            {
                axis_id: 'sekovici_hold',
                name: 'Šekovići',
                brigades: ['rs_1st_milii'],
                objectives: ['op:zivinice:basigovci_2'],
                // o95-levers-1y G2 E1 (§230 op data): was op:sekovici:sekovici_2. The 1st Milići held
                // Gojčin to t157; staged at Šekovići it left Gojčin empty at t159-160 and Operacija
                // Temelj 2 took it at t161 (i188_YG1). Šekovići is not a front cell while Gojčin is RS.
                staging_osid: 'op:kalesija:gojcin_2',
            },
            {
                axis_id: 'grabovica_hold',
                name: 'Grabovica',
                brigades: ['rs_5th_podrinje'],
                objectives: ['op:zivinice:basigovci_2'],
                staging_osid: 'op:vlasenica:grabovica',
            },
        ],
    },
    {
        // calib2 lane o95-levers-1v (§685, §230 op data, calibration assumption; not a sourced
        // roster): in h, with the Ozren Line Hold prestaged at t98, a 2nd Corps operation takes
        // Brčko Skakava Donja (painted RS at April 1995) at t136 against the 2nd Semberija's
        // reserve alone; no brigade stands on the cell from t110 to t135. The 1st Vujak, idle at
        // Modriča Škugrić Gornji from t100 and in no catalog roster after 1992, stands on it from
        // t127. It attacks only on a decisive forecast. Outside the authored queue; dated by
        // enqueue_from/prestage_from with no available_from, so nothing is reserved before t127
        // (§453). Ordinary operation: no control write.
        corps: 'vrs_1st_krajina',
        faction: 'RS',
        name: 'Skakava Donja Hold 1995 (Model)',
        staging_osid: 'op:brcko:skakava_donja',
        outside_authored_queue: true,
        enqueue_from: 127,
        prestage_from: 127,
        planning_duration: 30, // a hold stands in planning until its stand-down
        min_attack_outcome: 'decisive_victory',
        minimum_viable_participants: 1,
        minimum_assembled_participants: 1,
        stand_down_from: 189,
        axes: [
            {
                axis_id: 'skakava_donja_hold',
                name: 'Skakava Donja',
                brigades: ['rs_1st_vujak_light_infantry'],
                objectives: ['op:gradacac:mionica'],
                staging_osid: 'op:brcko:skakava_donja',
            },
        ],
    },
    {
        // calib2 apr1995-d (rulings §230.4a, §270.4): calibration assumption (owner directive
        // 2026-11-05), not a sourced roster. With flag C the 1KK forms Operacija Obala at t66
        // with the four Donji Vakuf front brigades and takes Bugojno Kula (painted RBiH at
        // April 1994) at t71 from the local defence. The 1KK holds the Donji Vakuf line instead:
        // the brigades stand on Jemanlići, Komar and Pribrača to the April 1994 checkpoint.
        // Injected at t63, when the Šipovo, Novigrad and 2nd Banja Luka brigades are all
        // stationary on Jemanlići (they shuttle Korenići-Jemanlići, and a brigade in transit is
        // refused at injection). The objective, Bugojno Rovna, is three hops from every staging
        // cell behind ARBiH-held ground, so the hold never attacks (Gračanica, two hops, was
        // taken at t75 once Kula fell). Dated by enqueue_from with no available_from, so no
        // brigade is reserved before the hold injects. Ordinary operation: no control write.
        corps: 'vrs_1st_krajina',
        faction: 'RS',
        name: 'Donji Vakuf Line Hold (Model)',
        staging_osid: 'op:donji_vakuf:jemanlici',
        outside_authored_queue: true,
        enqueue_from: 63,
        prestage_from: 63,
        planning_duration: 42, // a hold stands in planning until its stand-down
        min_attack_outcome: 'decisive_victory',
        minimum_viable_participants: 1,
        minimum_assembled_participants: 1,
        stand_down_from: 105,
        axes: [
            {
                axis_id: 'dv_jemanlici_hold',
                name: 'Jemanlići',
                brigades: ['rs_1st_sipovo_light_infantry', 'rs_1st_novigrad_infantry', 'rs_2nd_banja_luka_light_infantry'],
                objectives: ['op:bugojno:rovna'],
                staging_osid: 'op:donji_vakuf:jemanlici',
            },
            {
                axis_id: 'dv_komar_hold',
                name: 'Komar',
                brigades: ['rs_12th_kotorsko_light_infantry'],
                objectives: ['op:bugojno:rovna'],
                staging_osid: 'op:donji_vakuf:komar_2',
            },
            {
                axis_id: 'dv_pribraca_hold',
                name: 'Pribrača',
                brigades: ['rs_16th_krajina_motorized'],
                objectives: ['op:bugojno:rovna'],
                staging_osid: 'op:donji_vakuf:pribraca_2',
            },
        ],
    },
    {
        // o95-levers-1n A95 re-close (§230 op data, calibration assumption, not a sourced roster).
        // The 22nd Krajina holds the Jemanlići line through spring 1995. Once the Donji Vakuf Line
        // Hold stands down at t105 it leaves Jemanlići for Korenići at t106, and the 7th Corps'
        // Operacija Most 2 takes the empty cell at t107. It stands on Jemanlići from t98, so the
        // hold keeps it in place. Dated by enqueue_from = prestage_from with no available_from, so
        // nothing is reserved before it injects (§453). The objective, Bugojno Rovna, is the Donji
        // Vakuf Line Hold's and stays RBiH-held, so the hold never attacks. Decisive-only. Ordinary
        // operation: no control write.
        corps: 'vrs_1st_krajina',
        faction: 'RS',
        name: 'Jemanlići Line Hold 1994 (Model)',
        staging_osid: 'op:donji_vakuf:jemanlici',
        outside_authored_queue: true,
        enqueue_from: 105,
        prestage_from: 105,
        planning_duration: 52, // a hold stands in planning until its stand-down (105 + 52 = 157)
        min_attack_outcome: 'decisive_victory',
        minimum_viable_participants: 1,
        minimum_assembled_participants: 1,
        stand_down_from: 157,
        axes: [
            {
                axis_id: 'jemanlici_hold_1994',
                name: 'Jemanlići (22nd Krajina)',
                brigades: ['rs_22nd_krajina_infantry'],
                objectives: ['op:bugojno:rovna'],
                staging_osid: 'op:donji_vakuf:jemanlici',
            },
        ],
    },
    {
        // calib2 apr1995 (rulings §230.4a): calibration assumption (owner directive 2026-11-05),
        // not a sourced roster. The Ozren cells (painted RS at April 1995) rest on worn Ozren
        // brigades, and the 1st Gradiška leaves Petrovo for Operacija Bunar at t110; the ARBiH
        // takes Petrovo, Briješnica, both Bočinjas and Maglaj Jablanica at t113-124. Brigades idle
        // at Teslić and Doboj stand on those cells through April 1995 and attack only on a
        // decisive forecast. Ordinary operation: no control write.
        corps: 'vrs_1st_krajina',
        faction: 'RS',
        name: 'Ozren Line Hold (Model)',
        staging_osid: 'op:gracanica:petrovo_2',
        outside_authored_queue: true,
        // calib2 apr1995-c (§270.4): calibration assumption (owner directive 2026-11-05). From 103
        // the Bočinja and Briješnica brigades arrive before injection; at 105 they were still in
        // transit at t107, so both axes were dropped. Each axis objective is two hops from its
        // staging cell, so the hold never attacks (A+C took Mišurići at t120 and ended).
        prestage_from: 98, // lane 1u O1 alone (§165 isolation): from 103
        available_from: 107,
        planning_duration: 49, // a hold stands in planning until its stand-down
        min_attack_outcome: 'decisive_victory',
        minimum_viable_participants: 1,
        minimum_assembled_participants: 1,
        stand_down_from: 157,
        axes: [
            {
                axis_id: 'ozren_petrovo_hold',
                name: 'Petrovo',
                brigades: ['rs_2nd_armored'],
                objectives: ['op:gracanica:malesici'],
                staging_osid: 'op:gracanica:petrovo_2',
            },
            {
                axis_id: 'ozren_bocinja_hold',
                name: 'Donja Bočinja',
                brigades: ['rs_3rd_banja_luka_light_infantry', 'rs_11th_dubica_infantry'],
                objectives: ['op:zavidovici:zavidovici_2'],
                staging_osid: 'op:maglaj:donja_bocinja_2',
            },
            {
                axis_id: 'ozren_jablanica_hold',
                name: 'Maglaj Jablanica',
                brigades: ['rs_1st_banja_luka_light_infantry'],
                objectives: ['op:tesanj:novo_selo'],
                staging_osid: 'op:maglaj:jablanica',
            },
            {
                axis_id: 'ozren_brijesnica_hold',
                name: 'Briješnica',
                brigades: ['rs_2nd_krajina_infantry'],
                objectives: ['op:lukavac:poljice_2'],
                staging_osid: 'op:lukavac:brijesnica_donja_2',
            },
        ],
    },
    {
        // calib-oct95bs part 70 (lever, §230): calibration assumption (owner directive 2026-11-05),
        // not a sourced roster. On tip 28ab802dd the 2nd Corps' Operacija Vidik (t60-65) takes
        // Briješnica Donja from the 2nd Ozren alone once the 240th and 242nd join (t63-65). The
        // 1st Krnjin, idle at Doboj Grapska Gornja from t40 to t110 and in no operation roster
        // after 1992, stands beside it from t60 (one turn's march) to t104. Dated by enqueue_from
        // with no available_from, so nothing is reserved before it injects (§453); the t0 reserve
        // set is unchanged (§496). The objective, Lukavac Dobošnica, borders Briješnica Donja
        // (§449.3). Decisive-only. Ordinary operation: no control write.
        corps: 'vrs_1st_krajina',
        faction: 'RS',
        name: 'Briješnica Krnjin Hold 1993 (Model)',
        staging_osid: 'op:lukavac:brijesnica_donja_2',
        outside_authored_queue: true,
        enqueue_from: 59,
        prestage_from: 59,
        planning_duration: 45, // a hold stands in planning until its stand-down
        min_attack_outcome: 'decisive_victory',
        minimum_viable_participants: 1,
        minimum_assembled_participants: 1,
        stand_down_from: 104,
        axes: [
            {
                axis_id: 'brijesnica_krnjin_hold_1993',
                name: 'Briješnica (Krnjin)',
                brigades: ['rs_1st_krnjin_light_infantry'],
                objectives: ['op:lukavac:dobosnica_2'],
                staging_osid: 'op:lukavac:brijesnica_donja_2',
            },
        ],
    },
    {
        // OZ, calib-oct95bm (part 65, rulings §501-§502; §230 op data, calibration assumption (owner
        // directive 2026-11-05), not a sourced roster). The 2nd Ozren holds its home cell,
        // Briješnica Donja: it stands there from before t100 and is in no other operation. The
        // hold makes it an operation participant from t103 to its stand-down at t161, so it stays
        // on the cell when Operacija Ždral 2 attacks it (t105 on). Dated by enqueue_from =
        // prestage_from with no available_from, so nothing is reserved before t103 (§453). The
        // objective, Lukavac Dobošnica, borders Briješnica Donja (§449.3). Decisive-only.
        // Ordinary operation: no control write.
        corps: 'vrs_1st_krajina',
        faction: 'RS',
        name: 'Briješnica Ozren Hold 1994 (Model)',
        staging_osid: 'op:lukavac:brijesnica_donja_2',
        outside_authored_queue: true,
        enqueue_from: 103,
        prestage_from: 103,
        planning_duration: 58, // a hold stands in planning until its stand-down (103 + 58 = 161)
        min_attack_outcome: 'decisive_victory',
        minimum_viable_participants: 1,
        minimum_assembled_participants: 1,
        stand_down_from: 161,
        axes: [
            {
                axis_id: 'brijesnica_ozren_hold_1994',
                name: 'Briješnica (Ozren)',
                brigades: ['rs_2nd_ozren_light_infantry'],
                objectives: ['op:lukavac:dobosnica_2'],
                staging_osid: 'op:lukavac:brijesnica_donja_2',
            },
        ],
    },
    {
        // a10 A95 re-close (§636, §230 op data, calibration assumption, not a sourced roster). On
        // C1b the 2nd Krajina leaves Briješnica Donja for Maglaj Gornja Bočinja at t127 (Ozren Line
        // Hold), and Operacija Izlaz 2 takes the cell that turn from the 2nd Ozren alone (pr 2.41).
        // The 1st Krnjin, idle at Doboj Grapska Gornja t112-132 and in no 1994 roster, stood here
        // in 1993 (Briješnica Krnjin Hold 1993). Dated by enqueue_from = prestage_from with no
        // available_from, so nothing is reserved before it injects (§453). Decisive-only. Ordinary
        // operation: no control write.
        corps: 'vrs_1st_krajina',
        faction: 'RS',
        name: 'Briješnica Krnjin Hold 1994 (Model)',
        staging_osid: 'op:lukavac:brijesnica_donja_2',
        outside_authored_queue: true,
        // o95-levers-1n (§230 op data): from 118 to 112. With the Krnjin marching at t118 the
        // 2nd Corps' Operacija Prevoj 2 (planned t115) took the cell at t118 from the 2nd Ozren
        // and 2nd Krajina; from 112 the Krnjin stands on it before Prevoj 2 picks its objective.
        enqueue_from: 105, // lane 1w W5 (§687): was 112; on L-A i the 1st Krnjin leaves t105-106 and Osvit 2 takes the cell at t108 (2.86)
        prestage_from: 105,
        planning_duration: 20, // a hold stands in planning until its stand-down (112 + 20 = 132)
        min_attack_outcome: 'decisive_victory',
        minimum_viable_participants: 1,
        minimum_assembled_participants: 1,
        stand_down_from: 132,
        axes: [
            {
                axis_id: 'brijesnica_krnjin_hold_1994',
                name: 'Briješnica (Krnjin 1994)',
                brigades: ['rs_1st_krnjin_light_infantry'],
                objectives: ['op:lukavac:dobosnica_2'],
                staging_osid: 'op:lukavac:brijesnica_donja_2',
            },
        ],
    },
    {
        // a10 A95 re-close (§636, §230 op data, calibration assumption, not a sourced roster). On
        // C1b Operacija Pravda 2 takes Lopare Selo at t106 (116th, 222nd, 240th, 242nd) from the
        // 1st Majevica alone (647, pr 3.99). The 1st Bijeljina Panthers (2,000) stand idle at Brčko
        // Skakava Donja t96-112, in no 1994 roster. Dated by enqueue_from = prestage_from with no
        // available_from, so nothing is reserved before it injects (§453). The objective, Tuzla
        // Husino, is the existing Lopare Line Hold's. Decisive-only. Ordinary operation: no control
        // write.
        corps: 'vrs_east_bosnian',
        faction: 'RS',
        name: 'Lopare Line Hold 1994 (Model)',
        staging_osid: 'op:lopare:lopare_selo_2',
        outside_authored_queue: true,
        enqueue_from: 99,
        prestage_from: 99,
        planning_duration: 13, // a hold stands in planning until its stand-down (99 + 13 = 112)
        min_attack_outcome: 'decisive_victory',
        minimum_viable_participants: 1,
        minimum_assembled_participants: 1,
        stand_down_from: 112,
        axes: [
            {
                axis_id: 'lopare_selo_hold_1994',
                name: 'Lopare Selo (Panthers)',
                brigades: ['rs_1st_bijeljina_light_infantry_panthers'],
                objectives: ['op:tuzla:husino_2'],
                staging_osid: 'op:lopare:lopare_selo_2',
            },
        ],
    },
    {
        // a10 A95 re-close (§638, §230 op data, calibration assumption, not a sourced roster). With
        // Lopare Selo held, the 2nd Corps' Operacija Jelen 2 picks Ugljevik Donja Trnova at t128 and
        // takes it at t134 from the 2nd Majevica alone (632, pr 2.56). The 1st Bijeljina Panthers
        // (2,000) stand idle on Lopare Selo t112-160 as its second brigade, in no operation. Dated
        // the turn after Jelen 2 picks its objective by enqueue_from = prestage_from, with no
        // available_from, so nothing is reserved before it injects (§453). The objective, Zvornik
        // Rastošnica, borders Donja Trnova and is RBiH-held. Decisive-only. Ordinary operation: no
        // control write.
        corps: 'vrs_east_bosnian',
        faction: 'RS',
        name: 'Donja Trnova Line Hold 1994 (Model)',
        staging_osid: 'op:ugljevik:donja_trnova_2',
        outside_authored_queue: true,
        enqueue_from: 129,
        prestage_from: 129,
        planning_duration: 8, // a hold stands in planning until its stand-down (129 + 8 = 137)
        min_attack_outcome: 'decisive_victory',
        minimum_viable_participants: 1,
        minimum_assembled_participants: 1,
        stand_down_from: 137,
        axes: [
            {
                axis_id: 'donja_trnova_hold_1994',
                name: 'Donja Trnova (Panthers)',
                brigades: ['rs_1st_bijeljina_light_infantry_panthers'],
                objectives: ['op:zvornik:rastosnica_2'],
                staging_osid: 'op:ugljevik:donja_trnova_2',
            },
        ],
    },
    {
        // calib2 apr1995 (rulings §230.4a): calibration assumption (owner directive 2026-11-05),
        // not a sourced roster. Bihać Ripac is painted RS at April 1995. The 5th Corps' Grmeč 94
        // takes it whenever the 1st Drvar and the 15th Bihać leave it for Gornja Suvaja (t132-133),
        // and then runs on through Račić, Orašac, Trubar, Vođenica and Prkosi (calib2 apr1995
        // P14); a later counter cannot stage from a lost Račić. The three Ripac brigades stand on
        // Ripac until the COHA and attack only on a decisive forecast. Ordinary operation: no
        // control write.
        corps: 'vrs_2nd_krajina',
        faction: 'RS',
        name: 'Ripac Line Hold (Model)',
        staging_osid: 'op:bihac:ripac',
        outside_authored_queue: true,
        prestage_from: 126,
        available_from: 128,
        planning_duration: 14, // a hold stands in planning until its stand-down
        min_attack_outcome: 'decisive_victory',
        minimum_viable_participants: 1,
        minimum_assembled_participants: 1,
        // calib2 apr1995-c (§270.4): calibration assumption (owner directive 2026-11-05). The COHA
        // (t143-161) skips the operation lifecycle, so a stand-down at 143 never fires (register
        // COHA-SKIPS-STAND-DOWN); 142 ends the hold before the ceasefire.
        stand_down_from: 142,
        axes: [
            {
                axis_id: 'ripac_hold',
                name: 'Ripac',
                brigades: ['rs_1st_drvar_light_infantry', 'rs_9th_grahovo_light_infantry', 'rs_15th_biha_infantry'],
                objectives: ['op:bihac:bihac_2'],
                staging_osid: 'op:bihac:ripac',
            },
        ],
    },
];

const HRHB_PRE_PLANNED: PrePlannedOp[] = [
    {
        corps: 'hvo_southeast_herzegovina',
        faction: 'HRHB',
        name: 'Operation Jackal',
        // Staging at capljina_2 (HRHB-held from t0, same municipality as tasovcici_2).
        // tasovcici_2 starts RS-held (JNA phantom capture) and is the first objective —
        // it cannot serve as staging. capljina_2 is adjacent to tasovcici_2 within
        // the op:capljina: municipality cluster.
        staging_osid: 'op:capljina:capljina_2',
        available_from: 8,
        min_attack_outcome: 'repulsed',
        axes: [
            {
                axis_id: 'stolac_sweep',
                name: 'Stolac-Čapljina Sweep',
                // Main effort: Čapljina → Tasovčići → Hodbina → Rotimlja → Stolac →
                // Pješivac-Kula. HVO sweeps VRS from the east Neretva bank, takes Stolac
                // town, then consolidates the inland Stolac-municipality cells.
                //
                // Pješivac-Kula is INCLUDED: the painted reference holds it HRHB at all
                // four checkpoints, so it must change hands under HVO combat rather than
                // remain on the VRS turn-0 controller. The OSID bundles Borojevići,
                // Pješivac-Greda, Pješivac-Kula, Poprati, Ljubljenica, Barane and Dabrica.
                // It is contact-adjacent to Stolac and Rotimlja, so the sweep reaches it
                // legally at the end of the sequence.
                //
                // Hatelji remains EXCLUDED — it is painted RS at all four checkpoints, and
                // this operation must not spill into it.
                // Mostar Hills axis REMOVED: vranjevići/kružanj painted RS in Jan 1993
                // (VRS held those positions; HVO did not take them in Op Jackal)
                brigades: [
                    'hrhb_stolac_units',
                    'hrhb_1st_herzegovina_brigade_knez_domagoj',
                    'hv_4th_guards_tg',
                    'hv_1st_guards_tg',
                    'hv_113th_brigade_tg',
                    'hrhb_1st_brigade_mostar',
                    'hrhb_2nd_brigade_mostar',
                    'hrhb_mostar_brigade',
                    'hv_116th_brigade_tg',
                ],
                objectives: [
                    'op:capljina:tasovcici_2',
                    'op:mostar:hodbina_2',
                    'op:stolac:rotimlja_2',
                    'op:stolac:stolac_2',
                    'op:stolac:pjesivac_kula_2',
                ],
                staging_osid: 'op:capljina:capljina_2',
            },
        ],
    },
    {
        // The January 1993 control paint leaves Lug and Paroš in RBiH hands,
        // while the April 1994 paint places both on the HVO side of the Prozor
        // line. This local Rama Brigade counterattack owns that bounded change;
        // it is not permission for a general HVO offensive in Herzegovina.
        // SCENARIO INFERENCE, owner-approved measurement 2026-09-27; no dated
        // source places an HVO Lug/Paroš counterattack in Aug–Sep 1993.
        //
        // UNADOPTED April-only local defensive-distribution experiment.
        // CALIBRATION ASSUMPTION, not an attested historical action or date and
        // not a route-bug fix. Ordinary concentration begins at turn 59, one
        // turn earlier than the inherited 60, while the operation still opens at
        // turn 71 with its four planning turns. The current source measures the
        // early Ljubunci loss at turn 62 rather than the inherited 65; this tests
        // whether earlier assembly of the existing heavy Kralj force alongside
        // the local Rama Brigade changes that defense window. No historical
        // movement or date is attested, and no defense or capture is guaranteed.
        // Ordinary authority, route, and retreat rules remain, and donor-front
        // preservation must be measured.
        corps: 'hvo_tomislavgrad',
        faction: 'HRHB',
        name: 'Prozor–Rama Line Counterattack',
        staging_osid: 'op:prozor:prozor_2',
        available_from: 71,
        prestage_from: 59,
        min_attack_outcome: 'repulsed',
        execution_attack_power_mult: 1.8,
        planning_duration: 4,
        minimum_viable_participants: 1,
        minimum_assembled_participants: 1,
        axes: [
            {
                // BB1 printed p.159 describes the 23 October 1992 Prozor shelling
                // (t29), not this inferred action. The authored Lug axis meets
                // an entrenched 4th Corps brigade at a 0.49 power ratio.
                // CALIBRATION ASSUMPTION (UNADOPTED): stage at the friendly
                // Ljubunci shoulder alongside Rama before its turn-65 loss, to
                // test the existing heavy concentration rather than more Rama
                // personnel. The operation's main staging at Prozor2 remains
                // unchanged. No source dates or orders this movement. Ordinary
                // authority/route/retreat rules stay, and preserving the
                // Tomislavgrad donor front must be measured, not assumed.
                axis_id: 'prozor_lug',
                name: 'Prozor Lug',
                brigades: ['hrhb_kralj_tomislav_brigade'],
                // MODELED follow-on allocation, not an attested historical order:
                // after Lug, Kralj continues to Paroš using the existing
                // same-operation shared-objective convergence with Rama. It does
                // not add strength, guarantee capture or double-credit a brigade.
                objectives: ['op:prozor:lug_2', 'op:prozor:paros'],
                staging_osid: 'op:prozor:ljubunci_2',
            },
            {
                // The local Rama Brigade takes Paroš from its own headquarters, so
                // the Tomislavgrad reinforcement does not end on the Jablanica
                // shoulder next to Doljani. This is tactical operation authoring; no
                // source assigns each village to a named unit.
                // CALIBRATION ASSUMPTION (UNADOPTED): begin the ordinary column
                // toward the friendly Ljubunci shoulder while it is still HRHB,
                // before its turn-65 loss, to test forward local defense. This is
                // not an attested movement/date and not a route fix.
                axis_id: 'prozor_paros',
                name: 'Prozor Paroš',
                brigades: ['hvo_rama_brigade'],
                objectives: ['op:prozor:paros'],
                staging_osid: 'op:prozor:ljubunci_2',
            },
        ],
    },
    {
        // calib2 apr1995 (rulings §230.4a): calibration assumption (owner directive 2026-11-05),
        // not a sourced roster. Kupres Bučovača is painted HRHB at April 1995 and Glamoč
        // Vidimlije RS (Glamoč falls only in the summer of 1995). The corps' own bot operation
        // (t126) took both, Vidimlije first. This authored attack on Bučovača alone holds the
        // corps' single operation slot from t124. Ordinary combat; no control write. Injected at runtime.
        corps: 'hvo_tomislavgrad',
        faction: 'HRHB',
        name: 'Bučovača Attack (Model)',
        staging_osid: 'op:duvno:tomislavgrad_2',
        enqueue_from: 122,
        available_from: 124,
        min_attack_outcome: 'repulsed',
        planning_duration: 2,
        minimum_viable_participants: 1,
        minimum_assembled_participants: 1,
        axes: [
            {
                axis_id: 'tomislavgrad_bucovaca',
                name: 'Tomislavgrad–Bučovača',
                brigades: ['F_HRHB_0002', 'hv_7th_guards_varazdin', 'hv_5th_guards_karlovac'],
                objectives: ['op:kupres:bucovaca'],
                staging_osid: 'op:duvno:tomislavgrad_2',
            },
        ],
    },
];

const ARBIH_PRE_PLANNED: PrePlannedOp[] = [
    {
        // calib2 apr1994 (rulings §230.4a, §250): calibration assumption (owner directive
        // 2026-11-05), not a sourced roster. Osječani (painted RBiH) falls to an SRK
        // commander op at t49 and then stands empty once that brigade leaves (t61); the
        // 851st, on the adjacent Čitluk, retakes it by ordinary combat after the SRK's
        // Operacija Krov window (t61-t72). Injected at runtime (enqueue_from), so the
        // startup queue is unchanged.
        corps: 'arbih_1st_corps',
        faction: 'RBiH',
        name: 'Osječani Counterattack (Model)',
        staging_osid: 'op:gorazde:citluk_2',
        available_from: 74,
        enqueue_from: 72,
        min_attack_outcome: 'repulsed',
        planning_duration: 2,
        minimum_viable_participants: 1,
        minimum_assembled_participants: 1,
        axes: [
            {
                axis_id: 'citluk_osjecani',
                name: 'Čitluk–Osječani',
                brigades: ['arbih_851st_vitezka_liberation'],
                objectives: ['op:gorazde:osjecani_2'],
                staging_osid: 'op:gorazde:citluk_2',
            },
        ],
    },
    {
        // calib2 apr1994 (rulings §230.4a, §245): calibration assumption (owner directive
        // 2026-11-05), not a sourced roster. Preočica (painted RBiH) falls to the HVO's
        // own commander op at t71; the 706th, idle at Travnik Gluha Bukovica, retakes it
        // from the adjacent Čukle before the t87 bilateral ceasefire. Ordinary combat; no
        // control write. Injected at runtime (enqueue_from), so the startup queue is unchanged.
        corps: 'arbih_3rd_corps',
        faction: 'RBiH',
        name: 'Preočica Counterattack (Model)',
        staging_osid: 'op:travnik:cukle_2',
        // calib-oct95l/n P (§230): calibration assumption (owner directive 2026-11-05), not a sourced roster. Queued at t73 the op found Preočica
        // still RBiH (Grom takes it that turn) and was recorded satisfied, so it never ran.
        // From t74 it meets the fall. A dated prestage from t74 marches the roster to Čukle: the
        // 706th from Maglaj, the 737th from Busovača Gornja Rovna, the 7th Muslim from Novi Travnik
        // Orašac. The op forms once a brigade can reach staging inside its planning window, then
        // attacks Preočica. Outside the 3rd Corps queue; stands down at the t87 bilateral ceasefire.
        available_from: 74,
        enqueue_from: 74,
        prestage_from: 74,
        outside_authored_queue: true,
        stand_down_from: 87,
        execution_attack_power_mult: 2.5,
        min_attack_outcome: 'repulsed',
        planning_duration: 2,
        minimum_viable_participants: 1,
        minimum_assembled_participants: 1,
        axes: [
            {
                axis_id: 'cukle_preocica',
                name: 'Čukle–Preočica',
                brigades: ['arbih_706th_muslim_mountain', 'arbih_737th_muslim_light', 'arbih_7th_vitezka_muslim_liberation'],
                objectives: ['op:vitez:preocica_3'],
                staging_osid: 'op:travnik:cukle_2',
            },
        ],
    },
    {
        // calib2 apr1995 (rulings §230.4a): calibration assumption (owner directive 2026-11-05),
        // not a sourced roster. Bihać Brekovica (painted RBiH at April 1995) rests on the HVO
        // 101st alone (720 men) when the 2nd Krajina's Operacija Straža takes it at t117. The
        // 517th, beside it in Bihać, stands on Brekovica from t110 and stands down at t130,
        // before Grmeč 94 opens. It attacks only on a decisive forecast. Ordinary operation:
        // no control write.
        corps: 'arbih_5th_corps',
        faction: 'RBiH',
        name: 'Brekovica Line Hold (Model)',
        staging_osid: 'op:bihac:brekovica_2',
        outside_authored_queue: true,
        prestage_from: 108,
        available_from: 110,
        planning_duration: 20, // a hold stands in planning until its stand-down
        min_attack_outcome: 'decisive_victory',
        minimum_viable_participants: 1,
        minimum_assembled_participants: 1,
        stand_down_from: 130,
        axes: [
            {
                axis_id: 'brekovica_hold',
                name: 'Brekovica',
                brigades: ['arbih_517th_light'],
                objectives: ['op:bihac:ripac'],
                staging_osid: 'op:bihac:brekovica_2',
            },
        ],
    },
    {
        // calib2 apr1995 (rulings §230.4a): calibration assumption (owner directive 2026-11-05),
        // not a sourced roster. Toljenak (painted RBiH at April 1995) stays RS: the catalog
        // Behar-I never forms or ends on defender_too_strong. The 185th, on the Budoželje
        // staging cell, and the 147th beside it attack in November 1994 with an authored
        // execution quality. Ordinary combat; no control write. Injected at runtime.
        corps: 'arbih_1st_corps',
        faction: 'RBiH',
        name: 'Toljenak Attack (Model)',
        staging_osid: 'op:vares:budozelje_2',
        // calib2 apr1995-d (§270.4): calibration assumption (owner directive 2026-11-05). With
        // flags A and C only the 185th reached Budoželje at t134 (0.33-0.52); the 147th and the
        // 161st were still at Visoko and Olovo. Queued and marched from t126; the attack date
        // (available_from 134) is unchanged.
        enqueue_from: 126,
        prestage_from: 126,
        available_from: 130, // apr1995-e Q32: was 134; Q29 (three brigades from t131) read 0.84 / 1.14 / 0.60 vs the 1st Sarajevo Mech, before the 3rd Sarajevo arrived
        min_attack_outcome: 'repulsed',
        planning_duration: 2,
        execution_attack_power_mult: 3.0, // P5: 2.0 read 0.84 / 0.68 / 0.40 against F_RS_0001; Q12: 3.0 read 1.06 (no flip) and 0.51; clamped to 3.0, so 4.5 and 6.0 (Q15, Q18) ran as 3.0
        forecast_uses_execution_mult: true,
        minimum_viable_participants: 1,
        minimum_assembled_participants: 1,
        axes: [
            {
                axis_id: 'budozelje_toljenak',
                name: 'Budoželje–Toljenak',
                // calib2 apr1995-e Q30 (§270.4): calibration assumption (owner directive 2026-11-05),
                // not a sourced roster. The 162nd (idle at Gornja Borovica) joins this axis as a fourth
                // brigade. A separate Toljenak Support op never fought beside this one: a queued op
                // drops any objective a live op already claims (omitObjectivesClaimedByActiveOperations),
                // so the two ran one after the other (Q26-Q29). Listing the 162nd here reserves it
                // until available_from (getReservedPrePlannedBrigadeIds); checked to t104 on the probe.
                brigades: ['arbih_185th_light', 'arbih_147th_light', 'arbih_161st_slavna_olovo_mountain', 'arbih_162nd_mountain'],
                // apr1995-d Q21: a second try (Q18 read 1.06 costly_victory without a flip, then 0.51)
                objectives: ['op:vares:toljenak', 'op:vares:toljenak'],
                staging_osid: 'op:vares:budozelje_2',
            },
        ],
    },
    {
        // calib2 apr1995-e Q33 (§270.4, battle bar): calibration assumption (owner directive
        // 2026-11-05), not a sourced roster. The 131st, idle at Gornja Borovica, raids Toljenak from
        // Ravne in the weeks before the Toljenak Attack (about 0.7 with the clamped authored quality
        // of 3.0). It stands down before t130 so the Attack is not held back by its claim on the
        // objective (omitObjectivesClaimedByActiveOperations). Outside the queue and dated by
        // enqueue_from with no available_from, so nothing is reserved before t124. Ordinary combat;
        // no control write. Injected at runtime.
        corps: 'arbih_1st_corps',
        faction: 'RBiH',
        name: 'Toljenak Raid (Model)',
        staging_osid: 'op:vares:ravne',
        outside_authored_queue: true,
        enqueue_from: 124,
        prestage_from: 124,
        stand_down_from: 130,
        min_attack_outcome: 'repulsed',
        planning_duration: 1,
        execution_attack_power_mult: 3.0,
        forecast_uses_execution_mult: true,
        minimum_viable_participants: 1,
        minimum_assembled_participants: 1,
        axes: [
            {
                axis_id: 'ravne_toljenak_raid',
                name: 'Ravne–Toljenak',
                brigades: ['arbih_131st_light'],
                objectives: ['op:vares:toljenak', 'op:vares:toljenak'],
                staging_osid: 'op:vares:ravne',
            },
        ],
    },
    {
        // calib2 oct1995 part 6 (rulings §230, §309.3b): calibration assumption (owner directive
        // 2026-11-05), not a sourced roster. Ilijaš Krivajevići is painted RS to April 1995 and RBiH at
        // October 1995; nothing attacked it after t150. The 2nd Corps' 212th and 210th, idle at Olovo,
        // attack it once the 1st Sarajevo Mechanized has left (t177-t180). Outside the queue and dated
        // by enqueue_from with no available_from, so nothing is reserved before t177. Ordinary combat;
        // no control write. Injected at runtime.
        corps: 'arbih_2nd_corps',
        faction: 'RBiH',
        name: 'Krivajevići Attack (Model)',
        staging_osid: 'op:olovo:olovo_2',
        outside_authored_queue: true,
        enqueue_from: 179,
        prestage_from: 177,
        stand_down_from: 184,
        min_attack_outcome: 'repulsed',
        planning_duration: 2,
        minimum_viable_participants: 1,
        minimum_assembled_participants: 1,
        axes: [
            {
                axis_id: 'olovo_krivajevici',
                name: 'Olovo–Krivajevići',
                brigades: ['arbih_212th_mountain', 'arbih_210th_vitezka_liberation_nesib_maliki'],
                objectives: ['op:ilijas:krivajevici'],
                staging_osid: 'op:olovo:olovo_2',
            },
        ],
    },
    {
        // calib2 oct1995 part 6 (rulings §230, §309.3c, §310, §312): calibration assumption (owner
        // directive 2026-11-05), not a sourced roster. Maglaj Jablanica is painted RS to April 1995 and
        // RBiH at October 1995 (VRS until the September 1995 Maglaj breakout, BB1 pp.387-388); nothing
        // attacked it after t66. The 314th, 329th and 303rd, idle beside it, attack from Maglaj in the
        // Farz window. No execution multiplier (§312: ×3.0 and none both took it in both modes, so the
        // lower is kept); the forecast flag reads the default 1. Outside the queue, enqueue_from only,
        // so nothing is reserved before t177. Ordinary combat; no control write. Injected at runtime.
        corps: 'arbih_3rd_corps',
        faction: 'RBiH',
        name: 'Maglaj Jablanica Attack (Model)',
        staging_osid: 'op:maglaj:maglaj_2',
        outside_authored_queue: true,
        enqueue_from: 178,
        prestage_from: 177,
        stand_down_from: 184,
        min_attack_outcome: 'repulsed',
        planning_duration: 3,
        forecast_uses_execution_mult: true,
        minimum_viable_participants: 1,
        minimum_assembled_participants: 1,
        axes: [
            {
                axis_id: 'maglaj_jablanica',
                name: 'Maglaj–Jablanica',
                brigades: ['arbih_314th_slavna_liberation', 'arbih_329th_mountain', 'arbih_303rd_vitezka_mountain'],
                objectives: ['op:maglaj:jablanica', 'op:maglaj:jablanica'],
                staging_osid: 'op:maglaj:maglaj_2',
            },
        ],
    },
    {
        // a10 late guards (§644): calibration assumption, not a sourced roster. Vozuća (G3, 13 Sep
        // 1995) is taken at t180, but by the 1st Corps' Smjer 2: its 162nd leads the battle and owns
        // the capture, so the Farz/2nd-3rd Corps guard reads NEITHER (both modes, Cflip). The 2nd
        // Corps' 225th wins a probe on it at t179 (4.76) that cannot capture. The 225th at Ribnica
        // and the 2nd Tuzla at Seona, both idle beside Vozuća (held by the 4th Ozren LI alone),
        // attack from their own cells in the Farz window. Outside the queue, enqueue_from and
        // prestage_from only. Ordinary combat; no control write. Injected at runtime.
        corps: 'arbih_2nd_corps',
        faction: 'RBiH',
        name: 'Vozuća Attack (Model)',
        staging_osid: 'op:zavidovici:ribnica_dio',
        outside_authored_queue: true,
        enqueue_from: 178,
        prestage_from: 177,
        stand_down_from: 184,
        min_attack_outcome: 'repulsed',
        planning_duration: 1,
        minimum_viable_participants: 1,
        minimum_assembled_participants: 1,
        axes: [
            {
                axis_id: 'ribnica_vozuca',
                name: 'Ribnica–Vozuća',
                brigades: ['arbih_225th_muslim_mountain'],
                objectives: ['op:zavidovici:vozuca_2'],
                staging_osid: 'op:zavidovici:ribnica_dio',
            },
            {
                axis_id: 'seona_vozuca',
                name: 'Seona–Vozuća',
                brigades: ['arbih_2nd_tuzla'],
                objectives: ['op:zavidovici:vozuca_2'],
                staging_osid: 'op:banovici:seona',
            },
        ],
    },
    {
        // calib2 apr1995 (rulings §230.4a): calibration assumption (owner directive 2026-11-05),
        // not a sourced roster. Mostar Kružanj (painted RBiH at April 1995) stays RS from t2;
        // the 4th Corps' own Kiša 2 fails at 0.3-0.4 against the Nevesinje brigade (t121-123).
        // Four 4th Corps brigades at Mostar Istok and Potoci attack after the Konjic offensive,
        // with an authored execution quality. Ordinary combat; no control write. Injected at runtime.
        corps: 'arbih_4th_corps',
        faction: 'RBiH',
        name: 'Kružanj Attack (Model)',
        staging_osid: 'op:mostar:mostar_istok_2',
        enqueue_from: 136,
        // part 74 bundle 3 (§603): calibration assumption, not sourced. The dated prestage marches the
        // roster to Mostar Istok. Without it, all four brigades stood in Konjic after Val 2 and Most 2
        // (P74b2 h), and the op was never built.
        prestage_from: 134,
        available_from: 138,
        min_attack_outcome: 'repulsed',
        planning_duration: 2,
        execution_attack_power_mult: 2.5,
        forecast_uses_execution_mult: true,
        minimum_viable_participants: 1,
        minimum_assembled_participants: 1,
        axes: [
            {
                axis_id: 'mostar_istok_kruzanj',
                name: 'Mostar Istok–Kružanj',
                brigades: ['arbih_445th_mountain', 'arbih_446th_light', 'arbih_444th_mountain', 'arbih_442nd_mountain'],
                objectives: ['op:mostar:kruzanj_2'],
                staging_osid: 'op:mostar:mostar_istok_2',
            },
        ],
    },
    {
        // calib2 apr1995 G1c (rulings §230.4a, §264 lever 2): calibration assumption (owner
        // directive 2026-11-05), not a sourced roster. A 2nd Corps reserve stands at Gradačac in the
        // weeks before Operation Uragan 95 (enqueued t177, available t179). It fills the corps'
        // authored slot from t174 and stands down at t179, so the bot op that formed at t177-178
        // (Most 2 / Naprijed 2: Gojčin t181, Lopare Selo t184, a late ARBiH capture in the eastern
        // municipalities) does not form, and Uragan 95 opens on its own date. Its objective is not
        // adjacent to Gradačac, so it fights no battle. Ordinary operation: no control write.
        corps: 'arbih_2nd_corps',
        faction: 'RBiH',
        name: 'Gradačac Reserve Hold (Model)',
        staging_osid: 'op:gradacac:gradacac_2',
        enqueue_from: 174,
        prestage_from: 174,
        available_from: 176,
        planning_duration: 4, // a hold stands in planning until its stand-down (t179), before execution (t180)
        min_attack_outcome: 'decisive_victory',
        minimum_viable_participants: 1,
        minimum_assembled_participants: 1,
        stand_down_from: 179,
        axes: [
            {
                axis_id: 'gradacac_reserve_hold',
                name: 'Gradačac reserve',
                brigades: ['arbih_217th_vitezka_mountain'],
                objectives: ['op:bijeljina:bijeljina_2'],
                staging_osid: 'op:gradacac:gradacac_2',
            },
        ],
    },
    {
        // calib2 apr1995 (rulings §230.4a): calibration assumption (owner directive 2026-11-05),
        // not a sourced roster. Brka is painted RS at April 1994 (taken t93 by the Brka Attack
        // (Model)) and RBiH at April 1995. The 215th, on the adjacent Palanka, and the 213th
        // retake it before the COHA (combat suspended t143-161) with an authored execution
        // quality. Ordinary combat; no control write. Injected at runtime.
        corps: 'arbih_2nd_corps',
        faction: 'RBiH',
        name: 'Brka Counterattack (Model)',
        staging_osid: 'op:brcko:palanka',
        // calib2 apr1995-d (§270.4): calibration assumption (owner directive 2026-11-05). With
        // flag C the 2nd Corps' own operations keep its authored queue from injecting this one.
        // Outside the queue it injects on its own date; the roster marches from t128 (the 215th
        // is at Kladanj after Izlaz 2). The attack date (available_from 136) is unchanged.
        outside_authored_queue: true,
        enqueue_from: 128,
        prestage_from: 128,
        // §619 re-close A95 (engine audit 17c): 133, was 136. In i (i188_RC3) the emergent
        // Operacija Vidik 2 forms t134 on Brka and its objective overlap keeps this op out until
        // t142, inside the COHA pause; it took Brka only at t161 (RC4: decisive t136 both modes).
        // The reservation still starts at t0 (§455); it now ends three turns earlier.
        available_from: 133,
        min_attack_outcome: 'repulsed',
        planning_duration: 2,
        execution_attack_power_mult: 3.0, // P8: 2.0 read 0.81 / 0.62 / 0.21 (the 213th never joined)
        forecast_uses_execution_mult: true,
        minimum_viable_participants: 1,
        minimum_assembled_participants: 1,
        axes: [
            {
                axis_id: 'palanka_brka',
                name: 'Palanka–Brka',
                // calib-oct95aw B1-B (§449.4): calibration assumption. The 221st and 223rd
                // Mountain, idle t120-142 in both modes and in no operation roster, join.
                brigades: [
                    'arbih_215th_vitezka_mountain',
                    'arbih_213th_vitezka_mountain',
                    'arbih_221st_mountain',
                    'arbih_223rd_mountain',
                ],
                objectives: ['op:brcko:brka_2'],
                staging_osid: 'op:brcko:palanka',
            },
        ],
    },
    {
        // calib2 apr1995-d (§270.4, battle bar): calibration assumption (owner directive 2026-11-05),
        // not a sourced roster. A low-odds 4th Corps raid on Bijela (painted RS at April 1994).
        // The 4th Muslim at Džepi attacks the Kalinovik brigade, which holds Bijela from t86.
        // "Svjetlost" is not an authored op: what precedes the raid is whatever the 4th Corps
        // commander forms at t88-96, so the 4th Muslim may arrive worn (about 1,000 men) or
        // fresh (about 1,900). Flip line 2.0: Kalinovik stands on the cell above the RS resist
        // floor and absorbs costly victories and victories; only a decisive result flips it.
        // calib-oct95af §396: quality 3.0 -> 2.5. A worn raid reads about 0.6 (repulsed band);
        // a full-strength raid reads about 1.9 and is absorbed. Window 2.21-2.65 (fresh stays
        // below 2.0; worn still clears the 0.5 launch floor). Outside the queue and dated by
        // enqueue_from with no available_from, so nothing is reserved before t98. Ordinary
        // combat; no control write. Injected at runtime.
        corps: 'arbih_4th_corps',
        faction: 'RBiH',
        name: 'Bijela Raid 1994 (Model)',
        staging_osid: 'op:konjic:dzepi_2',
        outside_authored_queue: true,
        enqueue_from: 98,
        prestage_from: 98,
        stand_down_from: 104, // apr1995-e Q26: ends the raid before it can flip Bijela (Q22: costly victories t104-107, flip t108 at 1.55, then Ćuprija 2 took Sitnik t139 and Vranjevići t142). Lane o95-levers-1x X2 (§688 step 2): 106 -> 104, no t104 battle, so Bijela is RS at A94; Bijela Raid 1994 B (Model) re-raids from t106.
        min_attack_outcome: 'repulsed',
        planning_duration: 1,
        // engine audit 17c §629 A94 re-close (lever, calibration assumption): 2.5 -> 2.1. Under
        // EQUIPMENT-FEWEST-ALLOCATION the 4th Muslim (motorized) holds 10-13 guns at t100-104
        // instead of 4-5, and a fresh raid read 2.23 (decisive, flips Bijela t102). The window
        // above was tuned for the old guns; 2.1 puts a fresh raid near 1.9, under the 2.0 line.
        execution_attack_power_mult: 2.1,
        forecast_uses_execution_mult: true,
        minimum_viable_participants: 1,
        minimum_assembled_participants: 1,
        axes: [
            {
                axis_id: 'dzepi_bijela_raid',
                name: 'Džepi–Bijela',
                brigades: ['arbih_4th_muslim_light'],
                objectives: ['op:konjic:bijela_2', 'op:konjic:bijela_2'],
                staging_osid: 'op:konjic:dzepi_2',
            },
        ],
    },
    {
        // Lane o95-levers-1x X2 (§688 step 2; calibration assumption, not a sourced roster): the
        // 4th Muslim re-raids Bijela after the A94 turn, so Bijela can be RBiH at the 65th
        // Protection Regiment's t114 reserve decision (army_reserve_system.ts firstFriendlySectorOsid:
        // Bijela RS -> Bijela, RBiH -> Glavatičevo). One axis only (the Bijela Attack's Ljuta axis
        // cascades, X1). Multiplier 3.0 as the Bijela Attack (Model). Outside the queue, dated by
        // enqueue_from with no available_from: nothing reserved before t106.
        corps: 'arbih_4th_corps',
        faction: 'RBiH',
        name: 'Bijela Raid 1994 B (Model)',
        staging_osid: 'op:konjic:dzepi_2',
        outside_authored_queue: true,
        enqueue_from: 106,
        prestage_from: 106,
        stand_down_from: 113,
        min_attack_outcome: 'repulsed',
        planning_duration: 1,
        execution_attack_power_mult: 3.0,
        forecast_uses_execution_mult: true,
        minimum_viable_participants: 1,
        minimum_assembled_participants: 1,
        axes: [
            {
                axis_id: 'dzepi_bijela_raid_b',
                name: 'Džepi–Bijela',
                brigades: ['arbih_4th_muslim_light'],
                objectives: ['op:konjic:bijela_2'],
                staging_osid: 'op:konjic:dzepi_2',
            },
        ],
    },
    {
        // calib2 apr1995-d (§270.4): calibration assumption (owner directive 2026-11-05), not a
        // sourced roster. Bijela and Ljuta are painted RBiH at April 1995. The 4th Corps' Konjic
        // September Offensive (opportunity, t127) ends zero_eligible_axis at t132 against a
        // full-strength Kalinovik brigade on Bijela. The 4th Muslim at Džepi and the 443rd at
        // Glavatičevo, each adjacent to its objective, attack with an authored execution quality.
        // Outside the queue and dated by enqueue_from with no available_from, so nothing is
        // reserved before t134. apr1995-d Q15: dated t125 it took both by t128, but the 4th Corps
        // then wore down the Nevesinje brigade and took Sitnik (painted RS) at t139. Ordinary
        // combat; no control write. Injected at runtime.
        // calib2 oct1995 (rulings §282.2, §283): calibration assumption (owner directive
        // 2026-11-05), not a sourced roster. Moot by its date in both modes (Bijela falls t123 hist
        // / t118 emer, Ljuta t129, before enqueue), so it never injects; the stand-down gives the
        // plan a known end like the other outside-queue plans (§230 cleanup).
        corps: 'arbih_4th_corps',
        faction: 'RBiH',
        name: 'Bijela Attack (Model)',
        staging_osid: 'op:konjic:dzepi_2',
        outside_authored_queue: true,
        enqueue_from: 134,
        prestage_from: 134,
        stand_down_from: 142,
        min_attack_outcome: 'repulsed',
        planning_duration: 2,
        execution_attack_power_mult: 3.0,
        forecast_uses_execution_mult: true,
        minimum_viable_participants: 1,
        minimum_assembled_participants: 1,
        axes: [
            {
                axis_id: 'dzepi_bijela',
                name: 'Džepi–Bijela',
                brigades: ['arbih_4th_muslim_light'],
                objectives: ['op:konjic:bijela_2'],
                staging_osid: 'op:konjic:dzepi_2',
            },
            {
                axis_id: 'glavaticevo_ljuta',
                name: 'Glavatičevo–Ljuta',
                brigades: ['arbih_443rd_mountain'],
                objectives: ['op:konjic:ljuta'],
                staging_osid: 'op:konjic:glavaticevo_2',
            },
        ],
    },
    {
        // calib-oct95az K′ (rulings §457, §458, §462): calibration assumption (owner directive
        // 2026-11-05), not a sourced roster. Glavatičevo (painted RBiH at April 1995) stays RS in
        // h: Krug 2 (t118-122) spends the 4th Corps on Bijela and the corps never forms the
        // Glavatičevo attack that i's Nada 2 makes at t125-128. The first K′ (prestage 126 /
        // enqueue 128) never formed: the Konjic September Offensive is live on the Bijela–
        // Glavatičevo objectives t127-132. Redated after it. §462: the 447th and 441st only (idle
        // at Džepi/Čelebići in h); the 442nd and 445th stay out, because the Kružanj Attack (Model)
        // reserves them from t0 and uses the 445th at t138-139 (§337). Quality 1.5 at most
        // (§457: brigades, not a multiplier). Outside the queue and dated by
        // enqueue_from/prestage_from with no available_from, so nothing is reserved before t131
        // (§453). Ordinary combat; no control write. Injected at runtime.
        corps: 'arbih_4th_corps',
        faction: 'RBiH',
        name: 'Glavatičevo Attack (Model)',
        staging_osid: 'op:konjic:dzepi_2',
        outside_authored_queue: true,
        enqueue_from: 133,
        prestage_from: 131,
        stand_down_from: 139, // lane 1w W1 (§687): was 136; on L-A the Konjic September Offensive is live to t136 in h, so the attack never formed (Glavatičevo RS at A95)
        min_attack_outcome: 'repulsed',
        planning_duration: 1,
        execution_attack_power_mult: 1.5,
        forecast_uses_execution_mult: true,
        minimum_viable_participants: 2,
        minimum_assembled_participants: 2,
        axes: [
            {
                axis_id: 'dzepi_glavaticevo',
                name: 'Džepi–Glavatičevo',
                brigades: ['arbih_447th_liberation', 'arbih_441st_vitezka_mountain'],
                objectives: ['op:konjic:glavaticevo_2'],
                staging_osid: 'op:konjic:dzepi_2',
            },
        ],
    },
    {
        // calib-oct95ay KR′ (rulings §449.5, §457, §453): calibration assumption (owner directive
        // 2026-11-05), not a sourced roster. Kružanj (painted RBiH at April 1995) stays RS in h:
        // the Kružanj Attack (Model) gets only the 444th and 446th there (0.76 / 0.76 / 0.60). The
        // 448th Liberation stands on the attack's staging cell, Mostar Istok, from t95 to t170 in
        // no op in either mode, and joins the attack as its own plan. Not a roster add to the
        // Kružanj Attack: that plan is dated by available_from and would reserve the 448th from t0
        // (§453; measured: a t71 task-group change). Outside the queue and dated by
        // enqueue_from/prestage_from with no available_from, so nothing is reserved before t137.
        // Quality at most 1.5 (§457). Ordinary combat; no control write. Injected at runtime.
        corps: 'arbih_4th_corps',
        faction: 'RBiH',
        name: 'Kružanj Support (Model)',
        staging_osid: 'op:mostar:mostar_istok_2',
        outside_authored_queue: true,
        enqueue_from: 137,
        prestage_from: 137,
        stand_down_from: 143,
        min_attack_outcome: 'repulsed',
        planning_duration: 2,
        execution_attack_power_mult: 1.5,
        forecast_uses_execution_mult: true,
        minimum_viable_participants: 1,
        minimum_assembled_participants: 1,
        axes: [
            {
                axis_id: 'mostar_istok_kruzanj_support',
                name: 'Mostar Istok–Kružanj (448th)',
                brigades: ['arbih_448th_liberation'],
                objectives: ['op:mostar:kruzanj_2'],
                staging_osid: 'op:mostar:mostar_istok_2',
            },
        ],
    },
    {
        // calib-oct95bt part 71 (lever, §230): calibration assumption (owner directive
        // 2026-11-05), not a sourced roster. Glavatičevo (painted RBiH at April 1995) stays RS on
        // the p70 tip: Bijela is RS at April 1994, so the Konjic September Offensive opens on
        // Bijela against the Kalinovik brigade and ends in planning (defender_too_strong, t128-129),
        // and the Čajniče brigade (800) on Glavatičevo is never attacked in September. The 447th,
        // idle at Trnovo Tušila t120-130 in both modes, and the 444th at Džepi attack Glavatičevo
        // in the renewed Borci–Glavatičevo offensive of late September 1994 (BB I p.239). Each
        // staging cell borders Glavatičevo (§449.3). Outside the queue and dated by
        // enqueue_from/prestage_from with no available_from, so nothing is reserved before t127
        // (§453). Stands down at t131, before the Glavatičevo Attack (Model) prestages the 447th.
        // Quality 1.5 (§457). Ordinary combat; no control write. Injected at runtime.
        corps: 'arbih_4th_corps',
        faction: 'RBiH',
        name: 'Glavatičevo Raid 1994 (Model)',
        staging_osid: 'op:trnovo:tusila',
        outside_authored_queue: true,
        enqueue_from: 127,
        // part 74 bundle 3 (§603): calibration assumption, not sourced. The prestage marches the 447th
        // back to Tušila from t121. Under the held Kiseljak pocket (§601), Operacija Osvit re-aims at
        // Mostar Hodbina and takes the 447th to Blagaj (t94-98). From there it reached Tušila only at
        // t131, the stand-down, and the 444th raided alone (0.36, 0.15).
        prestage_from: 121,
        // part 74 bundle 5: the stand-down moves 131 → 136 to give the second objective (Ljuta) its
        // turns. The COHA starts at t143.
        stand_down_from: 136,
        min_attack_outcome: 'repulsed',
        planning_duration: 1,
        execution_attack_power_mult: 1.5,
        forecast_uses_execution_mult: true,
        minimum_viable_participants: 1,
        minimum_assembled_participants: 1,
        axes: [
            {
                axis_id: 'tusila_glavaticevo',
                name: 'Tušila–Glavatičevo',
                brigades: ['arbih_447th_liberation'],
                // part 74 bundle 5: calibration assumption, not sourced. Ljuta is the second
                // objective. Tušila borders it, and the 447th stood idle there from t131 (P74b4p)
                // while Ljuta (painted RBiH at April 1995) was never attacked before the COHA.
                objectives: ['op:konjic:glavaticevo_2', 'op:konjic:ljuta'],
                staging_osid: 'op:trnovo:tusila',
            },
            {
                axis_id: 'dzepi_glavaticevo_raid',
                name: 'Džepi–Glavatičevo (444th)',
                brigades: ['arbih_444th_mountain'],
                objectives: ['op:konjic:glavaticevo_2'],
                staging_osid: 'op:konjic:dzepi_2',
            },
        ],
    },
    {
        // calib-oct95bo K1 (part 67, §509, lever; §230 op data, calibration assumption (owner
        // directive 2026-11-05), not a sourced roster). On the wide-relief-guard tip 14a66dfbb the
        // 441st leaves Mostar Istok at t126 and the 449th arrives only at t129, so at t127 the 448th
        // is the last own brigade on that enemy-adjacent cell and the Konjic September Offensive's
        // roster gate defers it (sole_defender_of_front_cell, verified by a one-turn replay); the
        // offensive forms with the 450th and 4th Muslim only and ends zero_eligible_axis at t133.
        // The 441st, on Mostar Istok from t114, holds there to t130, so the 448th is not the sole
        // defender at t127. Touches no attacking op's roster, dates or gates (§337, §501.2). Dated
        // by enqueue_from = prestage_from with no available_from, so nothing is reserved before
        // t122 (§453). The objective, Kružanj, borders Mostar Istok (§449.3). Decisive-only; stands
        // down at t130, before the Glavatičevo Attack (Model) prestages the 441st at t131.
        // Ordinary operation: no control write.
        corps: 'arbih_4th_corps',
        faction: 'RBiH',
        name: 'Mostar Istok Hold 1994 (Model)',
        staging_osid: 'op:mostar:mostar_istok_2',
        outside_authored_queue: true,
        enqueue_from: 122,
        prestage_from: 122,
        planning_duration: 8, // a hold stands in planning until its stand-down (122 + 8 = 130)
        min_attack_outcome: 'decisive_victory',
        minimum_viable_participants: 1,
        minimum_assembled_participants: 1,
        stand_down_from: 130,
        axes: [
            {
                axis_id: 'mostar_istok_hold_1994',
                name: 'Mostar Istok (441st)',
                // §619 re-close A95 (engine audit 17c): calibration assumption (§230). The 449th,
                // idle at Konjic Čelebići from t117 in both modes (two hops), joins. With the
                // contact-graph fix the emergent Operacija Klas 2 (t112-121) leaves the 441st at
                // Blagaj, so the 448th is again the sole defender of Mostar Istok at t127 and the
                // Konjic September Offensive ends defender_too_strong at t129 (h/i188_RC3).
                brigades: ['arbih_441st_vitezka_mountain', 'arbih_449th_eastern_herzegovina_mountain'],
                objectives: ['op:mostar:kruzanj_2'],
                staging_osid: 'op:mostar:mostar_istok_2',
            },
        ],
    },
    {
        // engine audit 17c §633 C1b (assembly timing, op data; composition sourced). BB2 Annex 58
        // (printed pp. 507-511) names the 1st, 2nd (-) and 3rd (-) HVO Guards as Cincar-94's
        // backbone (Kupres entered 1 November 1994, t~134). On C1 (9d9401cb8) all three seat on
        // kupres_cincar_94 at its t131 spawn, but the 2nd and 3rd march from the Mostar line
        // (Hodbina, Jasenica), reach Tomislavgrad 2 at about t137-139, and never fight: the axis
        // hits its failure cap at about t138. This dated prestage marches them to Tomislavgrad 2
        // (adjacent to Bučovača) from t125, about six turns ahead of the spawn. Prestage only:
        // enqueue_from = stand_down_from, so the hold never goes live (no planning op, no loan,
        // no stand-down recall), and the prestage holds nothing from t131, when the catalog
        // opportunity loans them at its own spawn. Dated by enqueue_from/prestage_from with no
        // available_from, so nothing is reserved before t125 (§453). The 1st Guards, already
        // committed to the Bučovača Attack (Model) at Tomislavgrad, is skipped by the prestage's
        // own conflicting-commitment check. Ordinary operation: no control write, never attacks.
        corps: 'hvo_tomislavgrad',
        faction: 'HRHB',
        name: 'Cincar Guards Assembly 1994 (Model)',
        staging_osid: 'op:duvno:tomislavgrad_2',
        outside_authored_queue: true,
        enqueue_from: 131,
        prestage_from: 125,
        planning_duration: 1,
        min_attack_outcome: 'decisive_victory',
        minimum_viable_participants: 1,
        minimum_assembled_participants: 1,
        stand_down_from: 131,
        axes: [
            {
                axis_id: 'cincar_guards_assembly_1994',
                name: 'Tomislavgrad (HVO Guards)',
                brigades: ['hvo_1st_guard_abb', 'hvo_2nd_guard_mechanized', 'hvo_3rd_guard_jastrebovi'],
                objectives: ['op:kupres:bucovaca'],
                staging_osid: 'op:duvno:tomislavgrad_2',
            },
        ],
    },
    {
        // calib2 apr1995 (rulings §230.4a): calibration assumption (owner directive 2026-11-05),
        // not a sourced roster. A low-odds 2nd Corps attack on Brčko town after Brka (the 1994-95
        // attrition offensives, arbih_1994_attrition_strategy): the Brka roster, no authored
        // execution quality, expected repulsed. With an authored quality of 3.0 the town fell
        // at 2.2 (calib2 apr1995 P15). Ordinary combat; no control write. Injected at runtime.
        corps: 'arbih_2nd_corps',
        faction: 'RBiH',
        name: 'Brčko Town Attack (Model)',
        staging_osid: 'op:brcko:brka_2',
        enqueue_from: 136,
        available_from: 138,
        min_attack_outcome: 'repulsed',
        planning_duration: 1,
        // Lane o95-levers-1x BT1 (§689, b; op-data defect fix): the op had no stand-down, so a run
        // that books no 4th failure before t143 (a brigade still marching at t142) carries it through
        // the COHA pause (lifecycles paused, EI :106) and it attacks the town at t161 (h188_WW2,
        // h188_XX2). The stand-down check runs after the COHA skip, so the op ends at t161 before
        // any attack (h188_WW6). Joined only if byte-identical on W4.
        // Lane o95-levers-1z (§694 STAND-DOWN-IN-COHA-DEFERRED): 143 -> 142. A live stand-down in
        // t143-160 is deferred to t161 and frees the roster only at t162 (h188_ZGM2); at 142 the op
        // stands down before the COHA and frees its brigades at t161, as the Ripac fix does.
        stand_down_from: 142,
        execution_attack_power_mult: 2.0, // apr1995-e Q34 (battle bar): read 0.28 / 0.32 unscaled and ended consecutive_catastrophic after two battles; about 0.6 lets the three tries fight without a flip
        forecast_uses_execution_mult: true,
        minimum_viable_participants: 1,
        minimum_assembled_participants: 1,
        axes: [
            {
                axis_id: 'brka_brcko',
                name: 'Brka–Brčko',
                brigades: ['arbih_215th_vitezka_mountain', 'arbih_213th_vitezka_mountain'],
                objectives: ['op:brcko:brcko', 'op:brcko:brcko', 'op:brcko:brcko'], // calib2 apr1995 P31: a second try at the town after three failures (one more attack before COHA); apr1995-d Q21: a third (battle bar; read 0.29-0.34)
                staging_osid: 'op:brcko:brka_2',
            },
        ],
    },
    {
        // calib2 apr1995 (rulings §230.4a): calibration assumption (owner directive 2026-11-05),
        // not a sourced roster. A low-odds 1st Corps attack toward Ilijaš Srednje after Toljenak
        // (the 1994-95 attrition offensives): the Toljenak roster, no authored execution quality,
        // expected repulsed. Ordinary combat; no control write. Injected at runtime.
        corps: 'arbih_1st_corps',
        faction: 'RBiH',
        name: 'Srednje Attack (Model)',
        staging_osid: 'op:vares:toljenak',
        enqueue_from: 136,
        available_from: 138,
        min_attack_outcome: 'repulsed',
        execution_attack_power_mult: 1.5, // P39: keeps the later attacks out of the catastrophic band (0.49, 0.38 at 1.0)
        planning_duration: 1,
        minimum_viable_participants: 1,
        minimum_assembled_participants: 1,
        axes: [
            {
                axis_id: 'toljenak_srednje',
                name: 'Toljenak–Srednje',
                brigades: ['arbih_185th_light', 'arbih_147th_light', 'arbih_161st_slavna_olovo_mountain'],
                objectives: ['op:ilijas:srednje', 'op:ilijas:srednje'], // P40: a 4th try at t142 after 3 failures
                staging_osid: 'op:vares:toljenak',
            },
        ],
    },
    {
        // calib2 apr1995 (rulings §230.4a): calibration assumption (owner directive 2026-11-05),
        // not a sourced roster. Breza Podgora (painted RBiH at April 1994 and April 1995) falls
        // to the SRK at t109 (1.09 against the 164th); the 1st Corps' own retake fails at
        // 0.71 / 0.55 / 0.26 (t117-119). The 146th and the 164th beside it retake it before the
        // Toljenak attack, with an authored execution quality. Ordinary combat; no control
        // write. Injected at runtime.
        corps: 'arbih_1st_corps',
        faction: 'RBiH',
        name: 'Podgora Counterattack (Model)',
        staging_osid: 'op:breza:koritnik',
        enqueue_from: 122,
        available_from: 124,
        min_attack_outcome: 'repulsed',
        planning_duration: 2,
        execution_attack_power_mult: 2.5,
        forecast_uses_execution_mult: true,
        minimum_viable_participants: 1,
        minimum_assembled_participants: 1,
        axes: [
            {
                axis_id: 'koritnik_podgora',
                name: 'Koritnik–Podgora',
                brigades: ['arbih_146th_light', 'arbih_164th_mountain'],
                objectives: ['op:breza:podgora'],
                staging_osid: 'op:breza:koritnik',
            },
        ],
    },
    {
        // calib2 apr1995 (rulings §230.4a): calibration assumption (owner directive 2026-11-05),
        // not a sourced roster. Paklarevo and Gornje Krčevine are painted RBiH at April 1995.
        // The catalog Paklarevo Local Concentration (Model) now fails at 0.69 / 0.58 (t140-141,
        // the 770th never joins), and once Paklarevo falls a 7th Corps bot operation (t142)
        // holds the Vlašić brigades through the COHA, so Operation Vlasic Ridge (admitted at
        // receipt 155 only) forms empty (calib2 apr1995 P12). The 727th at Turbe and the 712th
        // take both cells before the COHA (t143), with an authored execution quality.
        // Ordinary combat; no control write. Injected at runtime.
        corps: 'arbih_7th_corps',
        faction: 'RBiH',
        name: 'Paklarevo Attack (Model)',
        staging_osid: 'op:travnik:turbe_2',
        enqueue_from: 130,
        // part 74 bundle 4: calibration assumption, not sourced. The prestage marches the 727th to
        // Turbe. 7th Corps bot ops (Plamičak 2 t108, Svjetlost 2 t117) leave it in Bugojno, and the
        // 712th attacked alone (0.68, 0.60, 0.24; P74b3 h). With both brigades P70close read 1.18.
        prestage_from: 126,
        available_from: 132,
        min_attack_outcome: 'repulsed',
        planning_duration: 2,
        execution_attack_power_mult: 3.0,
        forecast_uses_execution_mult: true,
        minimum_viable_participants: 1,
        minimum_assembled_participants: 1,
        axes: [
            {
                axis_id: 'turbe_paklarevo',
                name: 'Turbe–Paklarevo',
                // a10 A95 bundle B (§641): calibration assumption, not sourced. The 737th stands
                // idle at Ovčarevo (beside Paklarevo) t129-139 with no op in both modes, while the
                // 712th/727th read 0.67 / 0.63 / 0.34 (h) against the 11th Mrkonjić LI (V1on).
                brigades: ['arbih_727th_slavna', 'arbih_712th_mountain', 'arbih_737th_muslim_light'],
                objectives: ['op:travnik:paklarevo', 'op:travnik:gornje_krcevine'],
                staging_osid: 'op:travnik:turbe_2',
                // a10 A95 bundle C (§642): calibration assumption, not sourced. After Paklarevo
                // (h t134) the 712th attacked Gornje Krčevine alone at t135-136 (0.54, 0.30) while
                // the 727th/737th were still moving up, which burned two of the axis' four failures
                // before all three stood together (t137, 0.80). Wait for a second brigade.
                minimum_forward_brigades: 2,
            },
        ],
    },
    {
        // calib2 apr1995 (rulings §230.4a): calibration assumption (owner directive 2026-11-05),
        // not a sourced roster. A low-odds 7th Corps attack toward Komar after Gornje Krčevine
        // (the 1994-95 attrition offensives): the 712th alone from the Paklarevo roster, no
        // authored execution quality, against the three 1st Krajina brigades on Komar; expected
        // repulsed. It holds the corps' operation slot to the COHA; otherwise the bot Ćuprija 2
        // took Varošluk (painted RS at April 1995) at t142, 1.74 (calib2 apr1995 P19), and the
        // Paklarevo roster took it at 1.64 (P21). Ordinary combat; no control write. Injected at runtime.
        corps: 'arbih_7th_corps',
        faction: 'RBiH',
        name: 'Komar Attack (Model)',
        staging_osid: 'op:travnik:gornje_krcevine',
        enqueue_from: 135,
        available_from: 137,
        min_attack_outcome: 'repulsed',
        planning_duration: 1,
        minimum_viable_participants: 1,
        minimum_assembled_participants: 1,
        axes: [
            {
                axis_id: 'krcevine_komar',
                name: 'Gornje Krčevine–Komar',
                brigades: ['arbih_712th_mountain'],
                objectives: ['op:donji_vakuf:komar_2'],
                staging_osid: 'op:travnik:gornje_krcevine',
            },
        ],
    },
    {
        // Local 1st Corps perimeter action. Gornja Vratnica is an exposed RS-held
        // micro-salient between Visoko and Breza at war start and is painted RBiH
        // by January 1993. This remains ordinary battle-owned control: the operation
        // only assembles the local brigades and authorizes one attack objective.
        //
        // This short action deliberately precedes Operation Circle in the 1st Corps
        // slot-0 queue. Once it completes or fails, Circle can inject normally for its
        // documented late-July Goražde/Trnovo fighting.
        corps: 'arbih_1st_corps',
        faction: 'RBiH',
        name: 'Visoko–Breza Line Clearing',
        available_from: 8,
        staging_osid: 'op:visoko:visoko_2',
        // This local action is opportunistic, not a sacrificial assault. Wait for
        // the ordinary predictor to see a breakthrough and allow the later-forming
        // Guards Brigade to join the Visoko assembly if it materializes in time.
        min_attack_outcome: 'victory',
        planning_duration: 8,
        // Calibration assumption (owner directive 2026-11-05), not a sourced roster: the
        // neighbouring Vareš 147th/185th Light (same corps, two hops from the Visoko
        // assembly) join the local action and march from turn 4 through ordinary movement,
        // so the attack clears its 'victory' bar before the RS sector reserve grows. This
        // replaces the strength W3 removed (a pre-W3 RS teleport had weakened the defence).
        // Measured +5 January cells, 0 lost (scratch 39-week, no-player).
        prestage_from: 4,
        axes: [
            {
                axis_id: 'visoko_breza_perimeter',
                name: 'Visoko–Breza Perimeter',
                brigades: [
                    'arbih_165th_mountain',
                    'arbih_146th_light',
                    'arbih_164th_mountain',
                    'arbih_guards_brigade',
                    'arbih_147th_light',
                    'arbih_185th_light',
                ],
                objectives: ['op:visoko:gornja_vratnica_2'],
                staging_osid: 'op:visoko:visoko_2',
            },
        ],
    },
    {
        // Owner-authorized UNADOPTED concentration experiment using the existing
        // in-game 831st and 102nd Motorized assets, not a historical plan and not an
        // invented stock. BB1 printed p. 151 / PDF p. 187 is regional corridor
        // context only; the exact 102nd assignment, date, and equipment quantities
        // are an explicit model assumption and do not attest a redeployment or
        // stock claim. Startup catalog priority places this undated queue ahead of
        // Operation Circle; ordinary concentration begins at turn 8. Earliest actual
        // physical assembly is turn 13, plus one normal preparation turn; this is
        // unproved model sequencing, not a historical date claim. Control can change
        // only through ordinary combat, so capture is not guaranteed.
        corps: 'arbih_1st_corps',
        faction: 'RBiH',
        name: 'Trnovo Eastern Counterattack (Model)',
        staging_osid: 'op:trnovo:delijas',
        available_from: 13,
        // Modeled assembly timing, not a historical date claim: start one turn
        // earlier to offset the measured extra Podgrab transit turn. This does
        // not promise arrival, admission timing, capture or any combat result.
        prestage_from: 7,
        planning_duration: 1,
        minimum_viable_participants: 2,
        minimum_assembled_participants: 2,
        axes: [
            // Owner-authorized CALIBRATION ASSUMPTION, not a historical operation
            // claim and not adopted: separate the two routes so each existing
            // brigade is the ordinary main of its own axis. This moves no unit and
            // invents no brigade. Ordinary launch, authority, admission, manual and
            // retreat rules are unchanged, and capture is not guaranteed.
            //
            // calib2 s6 (2026-12-05), Jan 1993 calibration, UNVERIFIED model assumption,
            // not a historical claim: the two brigades swap axes. The Sarajevo-side 102nd
            // takes the Delijas -> Tosici axis (its ordinary route from Tarcin runs through
            // Trnovo), and the Gorazde 31st Drina lineage takes the Podgrab -> Donje Zesce
            // axis (its ordinary route runs Osjecani -> Podgrab inside the Gorazde pocket).
            // Measured reason: the 31st's ordinary shortest route to Delijas ran
            // Kolovarice > Ustikolina > Patkovina > Izbisno > Mazlina, across the VRS Foca
            // drive's objectives, so the march was cancelled when those cells fell and the
            // operation formed two weeks late. No unit moved, no brigade added, objectives,
            // staging cells and every gate unchanged; capture is not guaranteed.
            {
                axis_id: 'trnovo_eastern_counterattack',
                name: 'Eastern Trnovo Counterattack',
                brigades: ['arbih_102nd_motorized'],
                objectives: ['op:trnovo:tosici'],
                staging_osid: 'op:trnovo:delijas',
            },
            {
                axis_id: 'trnovo_donje_concentration',
                name: 'Donje Zesce Concentration',
                brigades: ['arbih_831st_drina_lineage'],
                objectives: ['op:foca:donje_zesce'],
                // Bounded model assumption: stage the 102nd at friendly Podgrab
                // instead of Mazlina to test whether avoiding the opening
                // defensive casualty exchange preserves the supporting brigade.
                // Actual Podgrab arrival and a Mazlina hold are unproven; this
                // does not guarantee casualty avoidance or any capture outcome.
                staging_osid: 'op:pale:podgrab',
            },
        ],
    },
    {
        // Operation KRUG, 15-29 August 1992. The retained historical review identifies
        // the 1st and 31st Drina brigades as its roster and Goražde Jabuka as part of
        // its route. This current-model allocation represents the single 1st Drina
        // parent with its later 801/802 descendant battalion-group slots (2,200 men
        // combined) and the 31st Drina predecessor with the 831-lineage slot. These
        // are lineage proxies, not claims that the later numbered brigades existed in
        // August. No separate parent rows coexist with them.
        //
        // Kapidžija, Odbrana Goražda 1992-1995, printed p. 30 / PDF p. 33
        // (1st/31st formation dates) and printed p. 34 / PDF p. 37 (801/802 split;
        // 31st -> 831); integrated decision:
        // docs/40_reports/implemented/20261026_CORRECTED_ENGINE_CALIBRATION_PACKET.md#historical-correction--krug-roster-2026-10-26.
        corps: 'arbih_1st_corps',
        faction: 'RBiH',
        name: 'Operation Circle',
        staging_osid: 'op:gorazde:gorazde_2',
        // Turn 18 is the week beginning 10 August from the canonical 6 April epoch,
        // allowing ordinary assembly before KRUG's 15 August opening. Four turns is
        // the pre-experiment local planning budget; readiness and reachability remain
        // ordinary CorpsOperation gates.
        // Calibrated assembly timing: walk the same approved roster four turns early.
        prestage_from: 14,
        available_from: 18,
        planning_duration: 4,
        axes: [
            {
                axis_id: 'krug_gorazde_jabuka',
                name: 'KRUG: Goražde Jabuka',
                brigades: ['arbih_801st_light', 'arbih_802nd_light', 'arbih_831st_drina_lineage'],
                // Glamoč (`op:gorazde:glamoc`) is this operation's owner-authorized
                // calibration-assumption objective: the graph-adjacent pocket appended as
                // an ordinary follow-on. Since §6 D1 stage 2 (2026-11-18) it is the cell's
                // sole route in the model, because the rear-pocket sweep that used to take
                // the cell at t20 no longer runs under RBiH's refusal. Its attribution to
                // KRUG is unproven and its date unverified. It is never presented as
                // historical, and no text may say KRUG took Glamoč. The calibration pass
                // adopts it with a source, or accepts the -1 at all four checkpoints.
                // Not a sourced capture and not a guaranteed outcome; roster, timing,
                // attack strength, damage, retreat and manual gates are unchanged.
                objectives: ['op:gorazde:sopotnica', 'op:gorazde:glamoc'],
                // Coarse local model anchor, not a claim about the precise march route.
                staging_osid: 'op:gorazde:osjecani_2',
            },
        ],
    },
    {
        // calib2 p2b (rulings §230.4a): calibration assumption (owner directive
        // 2026-11-05), not a sourced roster. Breza Podgora is painted RBiH for
        // January 1993 but stands empty when the SRK's bot Operacija Kamen takes it
        // at t25. This plan walks a garrison onto Podgora from t14
        // (non-dated prestage, held at staging while queued behind Operation
        // Circle) so the cell is garrisoned before Kamen forms. The window, roster,
        // staging and the high launch bar are calibration data; it attacks
        // Podlugovi only on a decisive forecast. Listed after Circle on purpose so
        // the deferred 1st Corps queue keeps VB, Trnovo, Circle ahead of it.
        // Ordinary operation: no control write, capture not guaranteed.
        corps: 'arbih_1st_corps',
        faction: 'RBiH',
        name: 'Breza Line Hold (Model)',
        staging_osid: 'op:breza:podgora',
        prestage_from: 14,
        available_from: 21,
        planning_duration: 4,
        min_attack_outcome: 'decisive_victory',
        // calib2 p4 (§240): calibration assumption (owner directive 2026-11-05), not a sourced
        // date. The hold stands down at t33, after the SRK's t25-t29 window on Podgora, so the
        // borrowed 303rd returns to the 3rd Corps.
        stand_down_from: 33,
        axes: [
            {
                axis_id: 'breza_podgora_hold',
                name: 'Breza Podgora',
                // calib2 p2b: calibration assumption (owner directive 2026-11-05). The 146th
                // and 123rd come from Rajčići (Visoko), three hops; forecast with them on the
                // cell holds Kamen's pair to a stalemate (probe, t22 save).
                // calib2 p3 V-B1 (§235): calibration assumption (owner directive 2026-11-05), not a
                // sourced roster. The 303rd (3rd Corps, Zenica Gornja Vraća, an interior cell five
                // friendly hops away) adds weight from outside the 1st Corps' contact cells.
                brigades: ['arbih_131st_light', 'arbih_147th_light', 'arbih_146th_light', 'arbih_123rd_light', 'arbih_303rd_vitezka_mountain'],
                objectives: ['op:ilijas:podlugovi'],
                staging_osid: 'op:breza:podgora',
            },
        ],
    },
    {
        // calib2 apr1995-c (rulings §230.4a, §270.4): calibration assumption (owner directive
        // 2026-11-05), not a sourced roster. With flag C the SRK forms Nasip (t41), Obruč (t53)
        // and Krov (t61) and takes Podgora and Budoželje (painted RBiH at April 1994) from the
        // 147th alone; Budoželje is the Vareš November Offensive's staging, so Vareš is never
        // taken. The 131st, 147th and 164th stand on Podgora to the April 1994 checkpoint. The
        // objective is two hops away, so the hold never attacks. Ordinary operation: no control
        // write.
        corps: 'arbih_1st_corps',
        faction: 'RBiH',
        name: 'Breza Line Hold 1993 (Model)',
        staging_osid: 'op:breza:podgora',
        outside_authored_queue: true,
        prestage_from: 40,
        available_from: 41,
        planning_duration: 63, // a hold stands in planning until its stand-down
        min_attack_outcome: 'decisive_victory',
        minimum_viable_participants: 1,
        minimum_assembled_participants: 1,
        stand_down_from: 105,
        axes: [
            {
                axis_id: 'breza_podgora_hold_1993',
                name: 'Breza Podgora',
                brigades: ['arbih_131st_light', 'arbih_147th_light', 'arbih_164th_mountain'],
                objectives: ['op:ilijas:visojevica'],
                staging_osid: 'op:breza:podgora',
            },
        ],
    },
    {
        // calib-oct95j G1 (§230): calibration assumption (owner directive 2026-11-05), not a sourced roster. Olovo Gurdići is painted RBiH
        // for January 1993 but is held by ~105 men of the 161st when the SRK's bot operation
        // takes it at t25, while the 1st Olovo and the 287th stand idle next door at Kladanj
        // Vučinići. They stand on Gurdići t21-t46. The objective is two hops away, so the
        // hold never attacks. Ordinary operation: no control write.
        corps: 'arbih_2nd_corps',
        faction: 'RBiH',
        name: 'Olovo Gurdići Hold (Model)',
        staging_osid: 'op:olovo:gurdici_2',
        outside_authored_queue: true,
        prestage_from: 20,
        available_from: 21,
        planning_duration: 25, // a hold stands in planning until its stand-down
        min_attack_outcome: 'decisive_victory',
        minimum_viable_participants: 1,
        minimum_assembled_participants: 1,
        stand_down_from: 46,
        axes: [
            {
                axis_id: 'olovo_gurdici_hold',
                name: 'Olovo Gurdići',
                brigades: ['arbih_1st_olovo', 'arbih_287th_mountain'],
                objectives: ['op:ilijas:medojevici'],
                staging_osid: 'op:olovo:gurdici_2',
            },
        ],
    },
    {
        // Owner-authorized UNADOPTED model action. Timing, roster, and axis are
        // inference, not an attested 851st action or a historically named
        // operation; BB1 printed p. 151 / PDF p. 187 is regional context only.
        // Turn 23 (14 September 1992) is a model due point after Operation Circle,
        // not a sourced capture date. The existing future-TG donor reservation
        // applies to the 851st and is unchanged. Actual initial, pre-23 parity,
        // normal-combat, full-painted, and health proofs remain pending; capture
        // is not guaranteed.
        corps: 'arbih_1st_corps',
        faction: 'RBiH',
        name: 'Gorazde Local Counterattack (Model)',
        staging_osid: 'op:gorazde:bacci',
        available_from: 23,
        enqueue_from: 23,
        minimum_viable_participants: 1,
        minimum_assembled_participants: 1,
        axes: [
            {
                axis_id: 'gorazde_local_counterattack',
                name: 'Local Gorazde Counterattack',
                brigades: ['arbih_851st_vitezka_liberation', 'arbih_802nd_light'],
                objectives: ['op:gorazde:kamen'],
                staging_osid: 'op:gorazde:bacci',
            },
        ],
    },
    {
        // calib2 p2b (rulings §230.4a): calibration assumption (owner directive
        // 2026-11-05), not a sourced roster. Bukvik Gornji is RS at t0 and painted
        // RBiH for January 1993. Its only RS neighbour is Skakava Donja, which stays
        // RBiH until Operation Koridor takes it (t5); from then the Panthers stand
        // there one hop away and feed the reactive defence (s8 reads), so an attack
        // in the later window fails. Before t5 the cell has no RS reserve beside it.
        // The window (t1), the roster (the 215th at Bijela and the 108th from Boče,
        // both 2nd Corps, within two hops) and the staging are
        // calibration data. The sourced 108th attack was 14-15 Sept 1992 (Court of
        // BiH); the earlier date is the calibration assumption. Listed BEFORE the
        // Cerska link-up on purpose: the deferred queue at t0 follows this list, so
        // the 2nd Corps queue is [Bukvik, Cerska] and Cerska still enters after it.
        // Ordinary attack: no control write, capture not guaranteed.
        corps: 'arbih_2nd_corps',
        faction: 'RBiH',
        name: 'Bukvik Operation (Model)',
        staging_osid: 'op:brcko:bijela_2',
        available_from: 1,
        planning_duration: 1,
        minimum_viable_participants: 1,
        minimum_assembled_participants: 2,
        axes: [
            {
                axis_id: 'brcko_bukvik',
                name: 'Bukvik',
                brigades: [
                    'arbih_215th_vitezka_mountain',
                    'hrhb_108th_brko_brigade',
                ],
                objectives: ['op:brcko:bukvik_gornji_2'],
                staging_osid: 'op:brcko:bijela_2',
            },
        ],
    },
    {
        // Owner-directed chronology: the Cerska/Srebrenica contact is established
        // during summer 1992 and must still be present at the January checkpoint.
        // This is deliberately an ordinary operation: no scripted control change,
        // no checkpoint-conditioned effect, and no immunity from later VRS action.
        corps: 'arbih_2nd_corps',
        faction: 'RBiH',
        name: 'Srebrenica–Cerska Link-Up',
        // Queue when the first Cerska formation appears. This plan may claim its
        // assembly area with one attack-capable field brigade while the named
        // understrength formations continue to assemble during planning.
        available_from: 4,
        staging_osid: 'op:vlasenica:cerska_2',
        // A historical link-up is not a reconnaissance-in-force. Hold launch
        // until the assembled two-column force predicts a ground-taking result.
        min_attack_outcome: 'costly_victory',
        minimum_viable_participants: 1,
        // Planning may begin with the first local formation, but six active,
        // non-disrupted, non-empty authored formations must be on the roster
        // before execution. The separate opening-attack predictor then judges
        // whether the executable approach has enough combined strength (the
        // enclave brigades are authored below the generic 500-man attack floor).
        minimum_assembled_participants: 6,
        // Local guides and a converging attack through enclave home ground gave
        // this link-up substantially better tactical concentration than a generic
        // blind sector assault. This modifies combat power; it does not grant
        // control and can still fail or later be reversed by VRS operations.
        execution_attack_power_mult: 1.55,
        // Marching budget with slack for both columns; not a mandatory delay.
        planning_duration: 14,
        axes: [
            {
                axis_id: 'srebrenica_cerska_link',
                name: 'Cerska Column',
                // Unadopted calibrated allocation choice: retain the Sapna formation for
                // ordinary home-front allocation instead of diverting it into this pocket.
                brigades: [
                    'arbih_1st_cerska',
                    'arbih_1st_kamenica',
                ],
                objectives: [
                    'op:bratunac:pobudje_2',
                    'op:bratunac:jezestica_2',
                ],
                staging_osid: 'op:vlasenica:cerska_2',
            },
            {
                axis_id: 'srebrenica_convergence',
                name: 'Srebrenica Column',
                brigades: [
                    'arbih_280th_east_bosnian_light',
                    'arbih_281st_east_bosnian_light',
                    'arbih_282nd_east_bosnian_light',
                    'arbih_283rd_east_bosnian_light',
                    'arbih_284th_east_bosnian_light',
                ],
                objectives: [
                    'op:bratunac:jezestica_2',
                    'op:vlasenica:sebiocina',
                ],
                staging_osid: 'op:srebrenica:bostahovine_2',
            },
        ],
    },
    {
        // Local 3rd Corps counterattack on the north-eastern Maglaj perimeter.
        // The target begins RS-held and contains the 1st Ozren Light Infantry;
        // therefore the plan assembles three nearby ARBiH brigades and begins later
        // than the lighter Visoko action. Capture remains contingent on ordinary
        // readiness, prediction, combat, retreat, and control-flip resolution.
        corps: 'arbih_3rd_corps',
        faction: 'RBiH',
        name: 'Maglaj Local Counterattack',
        available_from: 14,
        staging_osid: 'op:maglaj:maglaj_2',
        // The resident Ozren force and surrounding 1KK sector make a hasty attack
        // suicidal. Require a predicted breakthrough and give the three local
        // brigades a full marching/assembly budget.
        min_attack_outcome: 'victory',
        planning_duration: 8,
        axes: [
            {
                axis_id: 'maglaj_ozren_perimeter',
                name: 'Maglaj–Ozren Perimeter',
                brigades: [
                    'arbih_327th_vitezka_mountain',
                    'arbih_372nd_vitezka_mountain',
                    'arbih_328th_mountain',
                ],
                objectives: ['op:maglaj:jablanica'],
                staging_osid: 'op:maglaj:maglaj_2',
            },
        ],
    },
    {
        // ARBiH 3rd Corps summer 1993 counteroffensive in Central Bosnia. The
        // Travnik, Fojnica, Gornji Vakuf, Kakanj, and Novi Travnik fighting was
        // one operational theater, but not one magical territorial transfer:
        // each axis below must assemble, attack, win, and occupy its own cells.
        // The selected objectives are the HVO-held peripheral positions that
        // changed hands during the campaign; the Vitez/Busovača/Kiseljak and
        // Žepče enclave cores are deliberately outside the operation.
        corps: 'arbih_3rd_corps',
        faction: 'RBiH',
        name: 'Central Bosnia Counteroffensive',
        available_from: 60,
        staging_osid: 'op:travnik:travnik_2',
        min_attack_outcome: 'repulsed',
        execution_attack_power_mult: 1.35,
        // The Zavidovići column is geographically dispersed; this budget lets
        // the authored axes assemble before the campaign opens.
        planning_duration: 12,
        axes: [
            {
                axis_id: 'fojnica_periphery',
                name: 'Fojnica Periphery',
                brigades: [
                    'arbih_17th_vitezka_mountain',
                    'arbih_733rd_mountain',
                    'arbih_737th_muslim_light',
                ],
                objectives: ['op:fojnica:bakovici_2'],
                staging_osid: 'op:fojnica:fojnica_2',
            },
            {
                // The four Kakanj positions form two graph-valid approaches from
                // Kakanj town. Running them as parallel columns preserves every
                // combat objective without serializing the whole summer campaign
                // behind one four-cell axis.
                axis_id: 'kakanj_slapnica_poljani',
                name: 'Kakanj Slapnica–Poljani',
                brigades: [
                    'arbih_303rd_vitezka_mountain',
                    'arbih_319th_liberation',
                ],
                objectives: [
                    'op:kakanj:slapnica_2',
                    'op:kakanj:poljani_2',
                ],
                staging_osid: 'op:kakanj:kakanj_2',
            },
            {
                axis_id: 'kakanj_bukovlje_seoce',
                name: 'Kakanj Bukovlje–Seoce',
                brigades: ['arbih_329th_mountain'],
                objectives: [
                    'op:kakanj:bukovlje_2',
                    'op:kakanj:seoce_2',
                ],
                staging_osid: 'op:kakanj:kakanj_2',
            },
            {
                axis_id: 'gornji_vakuf_novi_travnik',
                name: 'Gornji Vakuf–Novi Travnik',
                brigades: [
                    'arbih_314th_slavna_liberation',
                    'arbih_330th_liberation',
                    'arbih_717th_slavna_mountain',
                ],
                objectives: [
                    'op:gornji_vakuf:zdrimci',
                    'op:novi_travnik:rat_2',
                ],
                staging_osid: 'op:gornji_vakuf:drazev_dolac',
            },
            {
                axis_id: 'novi_travnik_northern_approach',
                name: 'Novi Travnik Northern Approach',
                brigades: [
                    'arbih_708th_mountain',
                    'arbih_712th_mountain',
                    'arbih_727th_slavna',
                ],
                objectives: ['op:novi_travnik:ruda_2'],
                staging_osid: 'op:novi_travnik:novi_travnik_2',
            },
            {
                axis_id: 'zavidovici_position',
                name: 'Zavidovići Position',
                brigades: [
                    'arbih_7th_vitezka_muslim_liberation',
                ],
                // Čardak historically fell in November–December 1992, when the
                // Gostović valley was cleared. The position is eligible for the
                // generic isolated-position operation — its HVO-held Vinište edge no
                // longer disqualifies it, see `isBoundedIsolatedEnemyPosition` — and on
                // the calibration scenario the 3rd Corps commander now reaches it once
                // this operation stops freezing its roster before it is due, see
                // `getHeadQueuedPrePlannedBrigadeIds`. This axis remains a fallback: it
                // attacks Čardak explicitly from adjacent ARBiH-held Hajderovići if the
                // position is still held when the Central Bosnia counteroffensive
                // finally injects.
                objectives: ['op:zavidovici:cardak_2'],
                staging_osid: 'op:zavidovici:hajderovici_2',
            },
        ],
    },
    {
        // Battle of Bugojno, 18–28 July 1993. The local 3rd Corps group attacks
        // the remaining HVO positions from the ARBiH-held town approaches. This
        // is a follow-on to the wider Central Bosnia fighting and therefore sits
        // behind it in the same corps queue.
        corps: 'arbih_3rd_corps',
        faction: 'RBiH',
        name: 'Battle of Bugojno',
        available_from: 66,
        // calib-oct95s B1 (§230): calibration assumption (owner directive 2026-11-05), not a
        // sourced roster. The 1st Krajina's Spona takes Bugojno Kula (t66, from the 725th's 217
        // men) and Prijaci while the 705th and 707th stand idle nearby. From t61 the roster
        // gathers on its staging (Kula; Brizina for the northern axis); the t66 date is unchanged.
        prestage_from: 61,
        staging_osid: 'op:bugojno:kula_2',
        min_attack_outcome: 'repulsed',
        execution_attack_power_mult: 1.4,
        planning_duration: 6,
        axes: [
            {
                axis_id: 'bugojno_southern_positions',
                name: 'Bugojno Southern Positions',
                brigades: [
                    'arbih_705th_slavna_mountain',
                    'arbih_707th_slavna_mountain',
                    'arbih_725th_light',
                    'arbih_7th_vitezka_muslim_liberation',
                ],
                objectives: [
                    'op:bugojno:vucipolje_3',
                    'op:bugojno:udurlije',
                    'op:gornji_vakuf:pajic_polje_2',
                ],
                staging_osid: 'op:bugojno:kula_2',
            },
            {
                axis_id: 'bugojno_northern_positions',
                name: 'Bugojno Northern Positions',
                brigades: [
                    'arbih_708th_mountain',
                    'arbih_712th_mountain',
                    'arbih_727th_slavna',
                ],
                objectives: ['op:bugojno:medini'],
                staging_osid: 'op:bugojno:brizina',
            },
        ],
    },
    {
        // calib2 apr1995-c (rulings §230.4a, §270.4): calibration assumption (owner directive
        // 2026-11-05), not a sourced roster. With flag C the 1st Krajina forms Operacija Obala
        // (t66) and takes Bugojno Kula (painted RBiH at April 1994) at t71 from militia, after
        // the 705th leaves for the Battle of Bugojno. The 17th, idle after the Central Bosnia
        // Counteroffensive, stands on Kula to the April 1994 checkpoint. The objective is two
        // hops away, so the hold never attacks. Ordinary operation: no control write.
        corps: 'arbih_3rd_corps',
        faction: 'RBiH',
        name: 'Kula Line Hold (Model)',
        staging_osid: 'op:bugojno:kula_2',
        outside_authored_queue: true,
        prestage_from: 65,
        available_from: 66,
        planning_duration: 38, // a hold stands in planning until its stand-down
        min_attack_outcome: 'decisive_victory',
        minimum_viable_participants: 1,
        minimum_assembled_participants: 1,
        stand_down_from: 105,
        axes: [
            {
                axis_id: 'kula_hold',
                name: 'Bugojno Kula',
                brigades: ['arbih_17th_vitezka_mountain'],
                objectives: ['op:donji_vakuf:pribraca_2'],
                staging_osid: 'op:bugojno:kula_2',
            },
        ],
    },
    {
        // The HVO held Vareš through the 23 October Stupni Do massacre. The
        // subsequent ARBiH advance into Vareš belongs to its own November
        // operation rather than the summer Central Bosnia counteroffensive.
        // The force concentrates after Bugojno and still has to take both
        // positions through ordinary operation combat.
        corps: 'arbih_3rd_corps',
        faction: 'RBiH',
        name: 'Vareš November Offensive',
        available_from: 81,
        enqueue_from: 74,
        prestage_from: 74,
        staging_osid: 'op:vares:budozelje_2',
        min_attack_outcome: 'repulsed',
        execution_attack_power_mult: 1.35,
        planning_duration: 6,
        axes: [
            {
                axis_id: 'vares_approach',
                name: 'Vareš Approach',
                brigades: [
                    'arbih_327th_vitezka_mountain',
                    'arbih_328th_mountain',
                    'arbih_351st_liberation',
                ],
                objectives: [
                    'op:vares:gornja_borovica_2',
                    'op:vares:vares_2',
                ],
                staging_osid: 'op:vares:budozelje_2',
            },
        ],
    },
    {
        // LOCAL Jablanica–Doljani attack, late July 1993. ŽK Mostar case
        // K-06-000 017 (Marijanović & Buhovac, 10 April 2007) records that the
        // ARBiH "ušla u" (entered) the village of Doljani in late July / early
        // August 1993; the 28/29 August "oslobođeno" date in that record is a
        // witness claim the court did not adopt. BB1 printed p.206 (pdf_idx 242),
        // in its 12 November 1993 passage, has the HVO holding Doljani again, and
        // BB2 printed p.450 (1-based PDF page 469) records only that HVO forces
        // south of Konjic and west of Jablanica shelled Muslim-held positions in
        // late January/February 1994 while neither side made significant gains —
        // shelling, not a control statement. So this operation owns the summer
        // 1993 entry only — NOT a sustained ARBiH hold to April 1994.
        //
        // SOURCE LIMITS (deliberately narrow):
        //  - The 44th Mountain attribution to this attack is LOW CONFIDENCE. It
        //    is a Jablanica-area 4th Corps mountain brigade; no retained source
        //    names it for Doljani. BB2 printed p.435 does place a named ARBiH
        //    44th "Neretva" Brigade pushing the confrontation line west between
        //    Prozor and Jablanica on 18 September 1993 — after this operation's
        //    window, and naming neither Doljani nor this attack. The 27–28 July
        //    1993 date is the HRW (Sep 1993) report of an ARBiH attack on Doljani.
        //    The court file does NOT find the month misremembered: it records the
        //    late-July/early-August entry and leaves the 28/29 August witness
        //    claim unadopted. Reading the late-July battle as that same episode
        //    the witnesses dated to August is OUR INFERENCE, not a court finding,
        //    and no retained source establishes a continuous ARBiH hold
        //    afterwards. Who held Doljani at the turn-104 (7–13 April 1994)
        //    checkpoint is UNKNOWN in the retained record, not established either
        //    way.
        //  - This is an unnamed local action. It carries no Army-HQ identity, no
        //    attack-power multiplier, no timed ownership change and no
        //    guaranteed result: Doljani changes hands only through ordinary
        //    operation combat, and `repulsed` lets the attack launch even at a
        //    poor predicted ratio.
        //
        // It must precede Operation Neretva '93 in this array: at scenario load
        // `injectPrePlannedOperations` seeds each corps' slot-0 queue in catalog
        // order, so authoring it first is what puts a t66 launch ahead of the
        // September Neretva plan. Array order fixes the queue slot, NOT the
        // attack turn: the measured t75 candidate injected at t66 but its first
        // three Doljani battles fell at t70, t71 and t72, all stalemates, because
        // `planning_duration: 3` was spent marching the 444th from
        // `op:konjic:celebici_2`. A t69 opening attack is NOT established by this
        // definition, and no capture of Doljani is guaranteed by it.
        //
        // Calibration assumption (apr1994 711, 2026-11-05): `prestage_from: 58`
        // returns the 444th to its home at Jablanica before the attack opens.
        // Without it the 444th sits 4 hops away (op:trnovo:tusila), the build fails
        // `staging_unreachable` every turn t66–t94, and from t95 Washington makes
        // every objective "already controlled", so this queue head never clears and
        // Operation Neretva '93 behind it never runs. With it, the local attack
        // launches and fails, the queue advances, and Neretva '93 takes Doljani and
        // Turija at t74 by ordinary combat.
        corps: 'arbih_4th_corps',
        faction: 'RBiH',
        name: 'Jablanica–Doljani Local Attack',
        staging_osid: 'op:jablanica:jablanica_2',
        available_from: 66,
        prestage_from: 58,
        min_attack_outcome: 'repulsed',
        planning_duration: 3,
        minimum_viable_participants: 1,
        minimum_assembled_participants: 1,
        axes: [
            {
                axis_id: 'jablanica_doljani',
                name: 'Jablanica–Doljani',
                brigades: ['arbih_444th_mountain'],
                objectives: ['op:jablanica:doljani_2'],
                staging_osid: 'op:jablanica:jablanica_2',
            },
        ],
    },
    {
        // Operation Neretva '93, September 1993. BB2 pp.434–435 describes a
        // sizeable but bounded offensive east of Prozor and along the Neretva,
        // not the seizure of Prozor itself. The operation therefore attacks only
        // the exposed Turija position from the Konjic bridgehead and excludes the
        // HVO-held Prozor core and its immediate shoulder.
        corps: 'arbih_4th_corps',
        faction: 'RBiH',
        name: "Operation Neretva '93",
        // Planning opens four weeks before the dated September attack so the
        // 4th Corps group is assembled—and not borrowed by an unrelated local
        // operation—when the historical execution window begins.
        available_from: 70,
        staging_osid: 'op:konjic:konjic_2',
        min_attack_outcome: 'repulsed',
        execution_attack_power_mult: 1.2,
        // The operation was directed by the ARBiH General Staff. Marking that
        // command relationship opens the canonical faction-wide donor pool; it
        // does not grant control or bypass the opening-attack readiness check.
        army_hq_op_id: 'ahq:RBiH:1993:neretva_93',
        planning_duration: 6,
        axes: [
            {
                axis_id: 'upper_neretva',
                name: 'Upper Neretva',
                brigades: [
                    'arbih_441st_vitezka_mountain',
                    'arbih_443rd_mountain',
                    'arbih_450th_light',
                    'arbih_4th_muslim_light',
                ],
                objectives: ['op:konjic:turija'],
                staging_osid: 'op:konjic:konjic_2',
            },
            {
                axis_id: 'konjic_western_approach',
                name: 'Konjic Western Approach',
                brigades: [
                    'arbih_442nd_mountain',
                    // calib2 apr1994 y (rulings §230.4a): calibration assumption (owner directive
                    // 2026-11-05), not a sourced roster. The 448th serves the Jablanica axis only:
                    // here it went from Ostrožac onto an empty Buturović Polje the 442nd takes alone.
                    'arbih_4th_muslim_light',
                ],
                objectives: ['op:konjic:buturovic_polje_2'],
                staging_osid: 'op:konjic:celebici_2',
            },
            {
                axis_id: 'jablanica_approach',
                name: 'Jablanica Approach',
                brigades: [
                    'arbih_444th_mountain',
                    'arbih_447th_liberation',
                    'arbih_448th_liberation',
                    // calib2 apr1994 (rulings §230.4a): calibration assumption (owner directive
                    // 2026-11-05), not a sourced roster. The 446th (idle at Bradina) adds weight;
                    // the 444th alone stalemated at 0.80-0.83 against the HVO Rama brigade.
                    'arbih_446th_light',
                ],
                objectives: ['op:jablanica:doljani_2'],
                staging_osid: 'op:jablanica:jablanica_2',
            },
        ],
    },
    {
        // Owner-reviewed bounded model of the documented 2nd Corps Uragan effort.
        // Delić ICTY testimony pp.2738-39/2747-49 and judgment §§285,397-399
        // describe coordinated 2nd Corps Uragan and 3rd Corps Farz beginning
        // 10 September 1995 with a reported linkup on 11 September. BB I p.386
        // documents the 22nd Division brigades moving from the Pribitkovići area
        // toward Seona/Lozna. Exact brigade start cells are unproven.
        //
        // This is a source-backed, bounded experiment only, not historical
        // certainty, an attested march route, or proof of a joint launch. The
        // measured fresh-188 state has Seona RBiH-held and adjacent RS Vozuća
        // with 2nd Corps ownership; the named brigades have friendly paths of
        // 3/5/6 hops (9th Muslim two hops). Those are current model routes.
        // planning_duration:7 is the explicit six-hop game-model budget under
        // maxHops=planning_duration-1, NOT a seven-week historical plan.
        // The existing queued lane yields any brigade already owned by another
        // operation; the 9th's existing probe ownership must be respected.
        // This entry intentionally sets no sync launch, force flag, multiplier,
        // minimum override, morale/movement bypass or Army-HQ/Farz ownership.
        corps: 'arbih_2nd_corps',
        faction: 'RBiH',
        name: 'Operation Uragan 95',
        staging_osid: 'op:banovici:seona',
        enqueue_from: 177,
        prestage_from: 177,
        available_from: 179,
        planning_duration: 7,
        axes: [
            {
                axis_id: 'uragan_seona_vozuca',
                name: 'Uragan Seona–Vozuća',
                brigades: [
                    'arbih_9th_muslim_liberation',
                    'arbih_211th_liberation',
                    'arbih_222nd_liberation',
                    'arbih_250th_liberation',
                ],
                // Calibration stage 2 row 15: Sižje / Briješnica (18 Sep 1995) was a 2nd Corps
                // 22nd Division gain after Vozuća, not Farz's (ICTY Delić TJ ¶391).
                objectives: ['op:zavidovici:vozuca_2', 'op:lukavac:brijesnica_donja_2'],
                staging_osid: 'op:banovici:seona',
            },
        ],
    },
    // R28 BLOCKED: Op Sana 95 on arbih_5th_corps caused regression (−6, −1pp).
    // Root cause: triggered "Operation Sana" already runs on 5th Corps at w175-188.
    // Op Sana 95 queued behind it, stayed in planning, brigade marching from
    // bosanska_krupa sectors let VRS capture jasenica_2 + 5 adjacents. Zero captures.
    // Sanski Most / Ključ mismatches require either:
    //   (a) extending the existing triggered Operation Sana to include sanski_most axis, OR
    //   (b) a separate synthetic corps op, OR
    //   (c) an event-based control_change (triggered by RSK collapse 1995).
];

// v0.4.7: Mostar Hills axis removed from Op Jackal — vranjevici/kruzanj painted RS
const ALL_PRE_PLANNED: PrePlannedOp[] = [...VRS_PRE_PLANNED, ...HRHB_PRE_PLANNED, ...ARBIH_PRE_PLANNED];

/** Corps + name keys of the plans flagged `outside_authored_queue` (catalog data, never state). */
const OUTSIDE_AUTHORED_QUEUE_KEYS: ReadonlySet<string> = new Set(
    ALL_PRE_PLANNED.filter((def) => def.outside_authored_queue === true)
        .map((def) => `${def.corps}\u0000${def.name}`),
);

/** True when this live operation is a flagged outside-queue hold of `corpsId`. */
export function isOutsideAuthoredQueueOperation(corpsId: string, operationName: string): boolean {
    return OUTSIDE_AUTHORED_QUEUE_KEYS.has(`${corpsId}\u0000${operationName}`);
}

/**
 * The authored slot-0 test with outside-queue holds left out: a flagged hold neither waits in nor
 * occupies the corps' authored queue. With no flagged hold live this equals
 * `isSlot0AvailableForQueue`.
 */
export function isAuthoredQueueSlotAvailable(cmd: CorpsCommandState, corpsId: string): boolean {
    return !cmd.active_operations.some((op) =>
        op.is_pre_planned && !isOutsideAuthoredQueueOperation(corpsId, op.name));
}

function hasInjectableBrigadeRoster(state: GameState): boolean {
    const formations = state.military.formations ?? {};
    for (const formation of Object.values(formations)) {
        if (!formation) continue;
        if ((formation.kind ?? 'brigade') !== 'brigade') continue;
        if (formation.status !== 'active') continue;
        return true;
    }
    return false;
}

// ═══════════════════════════════════════════════════════════════════════════
// Injection
// ═══════════════════════════════════════════════════════════════════════════

// Use shared isEligibleOperationFormation from formation_constants

function canReachAxisStaging(
    state: GameState,
    formation: FormationState,
    faction: FactionId,
    stagingOsid: Osid | undefined,
    adjacency: Map<Osid, Osid[]> | undefined,
    maxHops?: number,
): boolean {
    if (!adjacency || !stagingOsid) return true;
    const start = formation.location_osid as Osid | undefined;
    if (!start) return false;
    if (start === stagingOsid) return true;

    const seen = new Set<Osid>([start]);
    const queue: Array<{ osid: Osid; hops: number }> = [{ osid: start, hops: 0 }];
    while (queue.length > 0) {
        const current = queue.shift()!;
        if (maxHops != null && current.hops >= maxHops) continue;
        for (const next of adjacency.get(current.osid) ?? []) {
            if (seen.has(next)) continue;
            const controller = getPoliticalControllerOSID(state, next, undefined);
            if (next !== stagingOsid && controller !== faction) continue;
            if (next === stagingOsid) return controller === faction;
            seen.add(next);
            queue.push({ osid: next, hops: current.hops + 1 });
        }
    }
    return false;
}

function isForwardDeployedOnAxis(formation: FormationState, axis: AxisDef): boolean {
    const location = formation.location_osid;
    if (!location) return false;
    const locationMun = munFromOsid(location);
    return axis.objectives.some((objective) => munFromOsid(objective) === locationMun);
}

function activeOperationObjectiveOsids(cmd: CorpsCommandState | undefined): Set<Osid> {
    const objectives = new Set<Osid>();
    for (const op of cmd?.active_operations ?? []) {
        const opObjectives = op.axes?.flatMap(axis => axis.objectives ?? []) ?? op.objectives ?? [];
        for (const osid of opObjectives) objectives.add(osid as Osid);
    }
    return objectives;
}

function hasNonCapturingObjectiveOverlap(def: PrePlannedOp, cmd: CorpsCommandState | undefined): boolean {
    const queuedObjectives = new Set(def.axes.flatMap((axis) => axis.objectives));
    return (cmd?.active_operations ?? []).some((op) => {
        if (op.type !== 'probe' && op.type !== 'feint') return false;
        const activeObjectives = op.axes?.flatMap((axis) => axis.objectives ?? []) ?? op.objectives ?? [];
        return activeObjectives.some((osid) => queuedObjectives.has(osid));
    });
}

function omitObjectivesClaimedByActiveOperations(def: PrePlannedOp, cmd: CorpsCommandState | undefined): PrePlannedOp {
    const claimedObjectives = activeOperationObjectiveOsids(cmd);
    if (claimedObjectives.size === 0) return def;

    const axes = def.axes
        .map((axis) => ({
            ...axis,
            objectives: axis.objectives.filter((osid) => !claimedObjectives.has(osid as Osid)),
        }))
        .filter((axis) => axis.objectives.length > 0);

    return { ...def, axes };
}

/**
 * Whether the faction already controls every authored objective of `def`, so the operation is moot.
 * PRESTAGE-OWNED-GUARD (rulings §111.2): the one owner of this test, read by the direct and queued
 * injections and by the dated prestage.
 */
function allPrePlannedObjectivesOwnedByFaction(state: GameState, def: PrePlannedOp): boolean {
    const objectives = def.axes.flatMap((axis) => axis.objectives);
    return objectives.length > 0 && objectives.every((osid) =>
        getPoliticalControllerOSID(state, osid, undefined) === def.faction
    );
}

function recordPrePlannedSatisfiedByStart(state: GameState, def: PrePlannedOp): void {
    const objectives = def.axes.flatMap((axis) => axis.objectives);
    if (!state.military.preplanned_operations_satisfied_by_start) {
        state.military.preplanned_operations_satisfied_by_start = [];
    }
    const existing = state.military.preplanned_operations_satisfied_by_start.some((entry) =>
        entry.corps_id === def.corps && entry.operation_name === def.name
    );
    if (existing) return;
    state.military.preplanned_operations_satisfied_by_start.push({
        corps_id: def.corps,
        operation_name: def.name,
        faction: def.faction,
        turn: state.meta?.turn ?? 0,
        objective_count: objectives.length,
    });
    state.military.preplanned_operations_satisfied_by_start.sort((a, b) =>
        strictCompare(a.corps_id, b.corps_id)
        || strictCompare(a.operation_name, b.operation_name)
    );
}

function hasDeclinedPrePlannedAuthorization(state: GameState, def: PrePlannedOp): boolean {
    const authorizationAction = historicalOperationAuthorizationAction({
        kind: 'preplanned',
        faction: def.faction,
        corpsId: def.corps,
        operationName: def.name,
    });
    return (state.meta.pending_proposal_reviews ?? []).some((review) =>
        review.proposed_action === authorizationAction
        && review.faction === def.faction
        && review.accepted === false
    );
}

function prePlannedOperationAlreadyResolved(state: GameState, def: PrePlannedOp): boolean {
    if ((state.operation_history ?? []).some((entry) =>
        entry.corps_id === def.corps
        && entry.operation_name === def.name
    )) {
        return true;
    }
    // CODE3 (2026-11-16): a President's Stop-op resolves the authored operation. The halt removes
    // the op and writes no AAR, so without this the per-week player injection re-queued it the
    // next turn and the paid halt did not hold. One authored operation is one attempt. Halts are
    // player-only (halted_op_record is never written in headless runs), so headless is unchanged.
    if ((state.military.corps_command?.[def.corps]?.halted_op_record ?? []).some((record) =>
        record.op_name === def.name
    )) {
        return true;
    }
    return (state.military.preplanned_operations_satisfied_by_start ?? []).some((entry) =>
        entry.corps_id === def.corps
        && entry.operation_name === def.name
    );
}

/**
 * Build axes and operation from a PrePlannedOp definition.
 * Shared by both initial injection and queued operation injection.
 */
/**
 * Formation ids already committed to a live operation anywhere in the corps command.
 *
 * WHY (2026-08-25). `buildAxesFromDef` validated kind, status, personnel, disruption,
 * transit and reachability but never commitment, so a pre-planned operation would happily
 * claim a brigade a bot probe was already using. That trips the hard post-turn invariant
 * `operation.participant_double_committed` and aborts the run. It had never fired only
 * because no pre-planned op had yet injected in a turn where a probe held one of its
 * authored brigades; adding Operation Majevica (t7) alongside `probe_vrs_east_bosnian_t6`
 * made the collision reachable. The brigade stays with whoever holds it — a pre-planned
 * op yields rather than crashing, and drops below its participant floor if that leaves it short.
 */
type PreplannedObserverCaller = 'direct_preplanned' | 'queued_injection';
type PreplannedBuildObservation = {
    caller: PreplannedObserverCaller;
    invocation_key: string;
    linkage: 'contiguous_unsequenced';
};

const PREPLANNED_CANDIDATE_GUARDS = [
    'formation_resolved',
    'formation_eligible',
    'not_disrupted',
    'transit_authority_available',
    'committed_elsewhere',
    'reachability',
    'elite_loan_state_present',
    'elite_loan_owner_available',
    'elite_loan_available',
    'elite_corps_reachable',
] as const;

type PreplannedCandidateGuard = typeof PREPLANNED_CANDIDATE_GUARDS[number];
type PreplannedCandidateObservation = {
    caller: PreplannedObserverCaller;
    invocation_key: string;
    linkage: 'contiguous_unsequenced';
    turn: number;
    operation_name: string;
    corps_id: string;
    axis_id: string;
    authored_formation_id: string;
    resolved_formation_id: string | null;
    guards: Record<PreplannedCandidateGuard, boolean | 'NOT_REACHED'>;
    commitment_operations: Array<Record<string, unknown>>;
};

function beginPreplannedCandidate(
    observation: PreplannedBuildObservation,
    def: PrePlannedOp,
    axisDef: AxisDef,
    authoredFormationId: string,
    turn: number,
): PreplannedCandidateObservation {
    return {
        ...observation,
        turn,
        operation_name: def.name,
        corps_id: def.corps,
        axis_id: axisDef.axis_id,
        authored_formation_id: authoredFormationId,
        resolved_formation_id: null,
        guards: Object.fromEntries(PREPLANNED_CANDIDATE_GUARDS.map((guard) => [guard, 'NOT_REACHED'])) as PreplannedCandidateObservation['guards'],
        commitment_operations: [],
    };
}

function finishPreplannedCandidate(observation: PreplannedCandidateObservation, actualExit: string): void {
    emitPreplannedEligibilityRecord({ kind: 'candidate_terminal', actual_exit: actualExit, ...observation });
}

function collectCommittedFormationIds(
    state: GameState,
    observedIdentities?: Map<FormationId, Array<Record<string, unknown>>>,
): Set<FormationId> {
    const committed = new Set<FormationId>();
    const corpsCommand = state.military.corps_command ?? {};
    for (const corpsId of Object.keys(corpsCommand).sort(strictCompare)) {
        for (const op of corpsCommand[corpsId]?.active_operations ?? []) {
            for (const brigadeId of op.participating_brigades ?? []) {
                committed.add(brigadeId);
                if (observedIdentities) {
                    const identities = observedIdentities.get(brigadeId) ?? [];
                    identities.push({
                        corps_id: corpsId,
                        name: op.name,
                        type: op.type,
                        phase: op.phase,
                        started_turn: op.started_turn,
                    });
                    observedIdentities.set(brigadeId, identities);
                }
            }
        }
    }
    return committed;
}

function buildAxesFromDef(
    def: PrePlannedOp,
    state: GameState,
    adjacency?: Map<Osid, Osid[]>,
    observation?: PreplannedBuildObservation,
): {
    axes: OperationAxis[];
    participating: FormationId[];
    viableParticipating: number;
    eliteLoans: { brigadeId: FormationId; corpsId: string }[];
    reclaimedBotTransit: FormationId[];
} | null {
    const formations = state.military.formations ?? {};
    const builtAxes: OperationAxis[] = [];
    const allParticipating: FormationId[] = [];
    const eliteLoans: { brigadeId: FormationId; corpsId: string }[] = [];
    const reclaimedBotTransit: FormationId[] = [];
    let viableParticipating = 0;

    const movementState = state.military.brigade_movement_state ?? {};
    const observedCommitments = observation
        ? new Map<FormationId, Array<Record<string, unknown>>>()
        : undefined;
    const committedElsewhere = collectCommittedFormationIds(state, observedCommitments);
    if (observation) {
        emitPreplannedEligibilityRecord({
            kind: 'build_start',
            ...observation,
            turn: state.meta.turn,
            operation_name: def.name,
            corps_id: def.corps,
            declared_axis_ids: def.axes.map((axis) => axis.axis_id),
        });
    }
    for (const axisDef of def.axes) {
        if (observation) emitPreplannedEligibilityRecord({
            kind: 'axis_start',
            ...observation,
            turn: state.meta.turn,
            operation_name: def.name,
            corps_id: def.corps,
            axis_id: axisDef.axis_id,
            declared_brigades: [...axisDef.brigades],
            declared_objectives: [...axisDef.objectives],
        });
        const axisBrigades = axisDef.brigades.flatMap((authoredFormationId) => {
            const resolved = resolveOperationFormation(formations, authoredFormationId);
            const fid = resolved.formation_id;
            const formation = resolved.formation;
            const candidate = observation
                ? beginPreplannedCandidate(observation, def, axisDef, authoredFormationId, state.meta.turn)
                : undefined;
            if (candidate) {
                candidate.resolved_formation_id = fid ?? null;
                candidate.guards.formation_resolved = Boolean(fid && formation);
            }
            if (!fid || !formation) { if (candidate) finishPreplannedCandidate(candidate, 'formation_unresolved'); return []; }
            const eligible = isEligibleOperationFormation(formation);
            if (candidate) candidate.guards.formation_eligible = eligible;
            if (!eligible) { if (candidate) finishPreplannedCandidate(candidate, 'formation_ineligible'); return []; }
            const notDisrupted = (formation.disrupted_turns ?? 0) <= 0;
            if (candidate) candidate.guards.not_disrupted = notDisrupted;
            if (!notDisrupted) { if (candidate) finishPreplannedCandidate(candidate, 'disrupted'); return []; }
            const isArmyHqElite = isSectorAssignmentExemptCorpsId(formation.corps_id)
                && formation.elite_loan_state != null;
            const isAuthoredEliteAtStaging = isArmyHqElite
                && isForwardDeployedOnAxis(formation, axisDef);
            const isAlreadyLoanedToHost = isArmyHqElite
                && formation.elite_loan_state?.on_loan === true
                && formation.elite_loan_state.loaned_to_corps === def.corps
                && isEliteAuthoredForHistoricalOperation(fid, def.name);
            // Existing movement owners retain authority. Injection cannot prove
            // whether transit is player-, recall-, loan-, or bot-authored, so it
            // must not claim or reset a brigade already in column movement. The
            // one exception is a named Army-HQ elite already at this authored
            // axis's staging OSID: its generic home-return transit is superseded
            // by the operation it physically assembled for.
            if (movementState[fid]?.status === 'in_transit') {
                const transitAuthorityAvailable = !(
                    movementState[fid]?.owner !== 'bot_discretionary'
                    && !isAuthoredEliteAtStaging
                    && !isAlreadyLoanedToHost
                );
                if (candidate) candidate.guards.transit_authority_available = transitAuthorityAvailable;
                if (!transitAuthorityAvailable) { if (candidate) finishPreplannedCandidate(candidate, 'transit_owned_elsewhere'); return []; }
            } else if (candidate) {
                candidate.guards.transit_authority_available = true;
            }
            // Already fighting for someone else — see collectCommittedFormationIds.
            const isCommittedElsewhere = committedElsewhere.has(fid);
            if (candidate) {
                candidate.guards.committed_elsewhere = isCommittedElsewhere;
                candidate.commitment_operations = [...(observedCommitments?.get(fid) ?? [])]
                    .sort((a, b) => strictCompare(String(a.corps_id), String(b.corps_id))
                        || strictCompare(String(a.name), String(b.name))
                        || Number(a.started_turn ?? 0) - Number(b.started_turn ?? 0));
            }
            if (isCommittedElsewhere) { if (candidate) finishPreplannedCandidate(candidate, 'committed_elsewhere'); return []; }
            const forwardDeployed = isForwardDeployedOnAxis(formation, axisDef);
            const stagingReachable = forwardDeployed || canReachAxisStaging(
                    state,
                    formation,
                    def.faction,
                    (axisDef.staging_osid ?? def.staging_osid) as Osid | undefined,
                    adjacency,
                    def.planning_duration != null ? Math.max(0, def.planning_duration - 1) : undefined,
                );
            if (candidate) candidate.guards.reachability = stagingReachable;
            if (!stagingReachable) { if (candidate) finishPreplannedCandidate(candidate, 'staging_unreachable'); return []; }
            // Exempt-corps brigades (e.g. General Staff elites) are allowed
            // if explicitly named in a pre-planned op — they get an elite loan
            // to the operation's corps at injection time.
            const corpsId = getFormationCorpsId(formation);
            if (isArmyHqElite || isSectorAssignmentExemptCorpsId(corpsId)) {
                const eliteLoanStatePresent = formation.elite_loan_state != null;
                if (candidate) candidate.guards.elite_loan_state_present = eliteLoanStatePresent;
                if (!formation.elite_loan_state) { if (candidate) finishPreplannedCandidate(candidate, 'elite_loan_state_missing'); return []; }
                const ls = formation.elite_loan_state;
                const eliteLoanOwnerAvailable = !ls.on_loan || isAlreadyLoanedToHost;
                if (candidate) candidate.guards.elite_loan_owner_available = eliteLoanOwnerAvailable;
                if (!eliteLoanOwnerAvailable) { if (candidate) finishPreplannedCandidate(candidate, 'elite_loaned_elsewhere'); return []; }
                if (!isAlreadyLoanedToHost) {
                    const eliteLoanAvailable = isEliteAvailableForLoan(formation, state.meta.turn);
                    if (candidate) candidate.guards.elite_loan_available = eliteLoanAvailable;
                    if (!eliteLoanAvailable) { if (candidate) finishPreplannedCandidate(candidate, 'elite_loan_unavailable'); return []; }
                    const eliteCorpsReachable = isAuthoredEliteAtStaging
                        || !adjacency
                        || canEliteLoanReachCorpsTerritory(state, fid, def.corps, adjacency);
                    if (candidate) candidate.guards.elite_corps_reachable = eliteCorpsReachable;
                    if (!eliteCorpsReachable) { if (candidate) finishPreplannedCandidate(candidate, 'elite_corps_unreachable'); return []; }
                    eliteLoans.push({ brigadeId: fid, corpsId: def.corps });
                }
            }
            if (movementState[fid]?.status === 'in_transit' || isAuthoredEliteAtStaging) {
                reclaimedBotTransit.push(fid);
            }
            if ((formation.personnel ?? 0) >= MIN_ATTACK_PERSONNEL) viableParticipating += 1;
            if (candidate) finishPreplannedCandidate(candidate, 'selected');
            return [fid];
        });

        if (axisBrigades.length === 0) {
            if (observation) emitPreplannedEligibilityRecord({
                kind: 'axis_terminal', ...observation, turn: state.meta.turn,
                operation_name: def.name, corps_id: def.corps, axis_id: axisDef.axis_id,
                actual_exit: 'no_eligible_formations', selected_brigades: [],
            });
            continue;
        }

        const objectiveObservations: Array<Record<string, unknown>> | undefined = observation ? [] : undefined;
        const axisObjectives = axisDef.objectives.filter((osid) => {
            const controller = getPoliticalControllerOSID(state, osid, undefined);
            const hostile = isOperationObjectiveHostile(state, def.faction, controller);
            if (objectiveObservations) objectiveObservations.push({ osid, controller: controller ?? null, hostile });
            return hostile;
        });

        if (axisObjectives.length === 0) {
            if (observation) emitPreplannedEligibilityRecord({
                kind: 'axis_terminal', ...observation, turn: state.meta.turn,
                operation_name: def.name, corps_id: def.corps, axis_id: axisDef.axis_id,
                actual_exit: 'no_hostile_objectives', selected_brigades: [...axisBrigades],
                objectives: objectiveObservations,
            });
            continue;
        }

        builtAxes.push(createPrePlannedAxis(
            axisBrigades,
            axisObjectives,
            axisDef.staging_osid ?? def.staging_osid,
        ));
        const lastAxis = builtAxes[builtAxes.length - 1]!;
        lastAxis.axis_id = axisDef.axis_id;
        lastAxis.name = axisDef.name;
        if (axisDef.minimum_staged_brigades != null) {
            lastAxis.minimum_staged_brigades = Math.max(1, Math.trunc(axisDef.minimum_staged_brigades));
        }
        if (axisDef.minimum_forward_brigades != null) {
            lastAxis.minimum_forward_brigades = Math.max(1, Math.trunc(axisDef.minimum_forward_brigades));
        }
        allParticipating.push(...axisBrigades);
        if (observation) emitPreplannedEligibilityRecord({
            kind: 'axis_terminal', ...observation, turn: state.meta.turn,
            operation_name: def.name, corps_id: def.corps, axis_id: axisDef.axis_id,
            actual_exit: 'built', selected_brigades: [...axisBrigades],
            selected_objectives: [...axisObjectives], objectives: objectiveObservations,
        });
    }

    if (builtAxes.length === 0) {
        if (observation) emitPreplannedEligibilityRecord({
            kind: 'build_terminal', ...observation, turn: state.meta.turn,
            operation_name: def.name, corps_id: def.corps, actual_exit: 'no_axes',
            built_axis_ids: [], viable_participating: viableParticipating,
        });
        return null;
    }
    if (observation) emitPreplannedEligibilityRecord({
        kind: 'build_terminal', ...observation, turn: state.meta.turn,
        operation_name: def.name, corps_id: def.corps, actual_exit: 'built',
        built_axis_ids: builtAxes.map((axis) => axis.axis_id),
        participating: [...allParticipating], viable_participating: viableParticipating,
    });
    return {
        axes: builtAxes,
        participating: allParticipating,
        viableParticipating,
        eliteLoans,
        reclaimedBotTransit,
    };
}

/** Deploy elite loans for exempt-corps brigades named in a pre-planned operation. */
function deployPrePlannedEliteLoans(
    state: GameState,
    eliteLoans: { brigadeId: FormationId; corpsId: string }[],
    def: PrePlannedOp,
    turn: number,
    adjacency?: Map<Osid, Osid[]>,
): void {
    for (const loan of eliteLoans) {
        const formation = state.military.formations?.[loan.brigadeId];
        const assembledAtAuthoredStaging = def.axes.some((axis) =>
            axis.brigades.includes(loan.brigadeId)
            && formation?.location_osid === axis.staging_osid
        );
        if (
            adjacency
            && !assembledAtAuthoredStaging
            && !canEliteLoanReachCorpsTerritory(state, loan.brigadeId, loan.corpsId, adjacency)
        ) {
            continue;
        }
        deployEliteLoan(
            state,
            loan.brigadeId,
            loan.corpsId,
            'offensive_support',
            0,
            turn,
            {
                purpose: 'offensive',
                why_needed: `Pre-planned deployment: ${loan.brigadeId} assigned to ${def.name}`,
                how_to_use: `Assault reserve on main axis of ${def.name}`,
            },
            `Pre-planned elite loan for ${def.name}`,
            'army_ai',
        );
    }
}

/** Begin an authored concentration march before a deferred or queued operation opens. */
function hasConflictingOperationCommitment(
    state: GameState,
    brigadeId: FormationId,
    operationName: string,
): boolean {
    const commands = state.military.corps_command ?? {};
    for (const corpsId of Object.keys(commands).sort(strictCompare)) {
        for (const operation of commands[corpsId]?.active_operations ?? []) {
            if (!operation.participating_brigades?.includes(brigadeId)) continue;
            if (operation.name === operationName && operation.phase === 'planning') continue;
            return true;
        }
    }
    return false;
}

/**
 * Actual brigade IDs held by the dated head (queued_operations[0]) of this corps.
 * The head is identified by corps + operation identity, so the current definition
 * never blocks itself. The existing queued-prestage helper supplies the exact
 * enqueue/prestage date and selected-player policy, and authored head IDs are
 * resolved so aliases cannot bypass the hold.
 */
function getQueuedHeadHeldBrigadeIds(state: GameState, def: PrePlannedOp): Set<FormationId> {
    const command = state.military.corps_command?.[def.corps];
    const headOperationName = command?.queued_operations?.[0];
    if (!headOperationName || headOperationName === def.name) return new Set<FormationId>();
    const reserved = getQueuedDatedPrestageBrigadeIds({
        ...state,
        military: { ...state.military, corps_command: { [def.corps]: command } },
    });
    const formations = state.military.formations ?? {};
    const held = new Set<FormationId>();
    for (const authoredFormationId of reserved) {
        const resolved = resolveOperationFormation(formations, authoredFormationId);
        if (resolved.formation_id) held.add(resolved.formation_id);
    }
    return held;
}

/**
 * A live planning operation's own approach/staging destination for one of its
 * actual participants. This is the same authority predicate the column-movement
 * processor uses, so prestaging cannot delete the very approach march the
 * operation owns. Only the consumed first destination is validated, and it must
 * still be friendly to this brigade. Missing adjacency is not an authorization;
 * a missing reverse map falls back to the shared predicate's direct lookup.
 */
function isLivePlanningApproachDestination(
    state: GameState,
    liveOperation: CorpsOperation | undefined,
    brigadeId: FormationId,
    destinations: readonly SettlementId[],
    adjacency?: Map<Osid, Osid[]>,
    reverseMap?: OperationalToCanonicalReverseMap,
): boolean {
    if (!liveOperation || liveOperation.phase !== 'planning') return false;
    if (!adjacency || destinations.length === 0) return false;
    const authorized = getOperationAuthorizedDestinations(
        state,
        brigadeId,
        liveOperation,
        adjacency,
        reverseMap,
    );
    const destination = destinations[0];
    if (!destination || !authorized.has(destination)) return false;
    const formation = state.military.formations?.[brigadeId];
    if (!formation) return false;
    const controller = getPoliticalControllerOSID(state, destination, reverseMap ?? undefined);
    return controller === formation.faction
        || isFriendlyFaction(controller, formation.faction, state);
}

/**
 * The definition-level gates of a dated prestage (`prestageReservedPrePlannedElites`): its date,
 * a staff-controlled faction, no live operation of that name past planning, not resolved, and not
 * moot. Returns the live operation (possibly none) when the prestage runs, null when it does not.
 * One copy, read by the prestage and by `getDatedPrestageHeldBrigadeIds`.
 */
function openDatedPrestageGate(
    state: GameState,
    def: PrePlannedOp,
    turn: number,
): { liveOperation: CorpsOperation | undefined } | null {
    if (def.prestage_from == null || turn < def.prestage_from) return null;
    // PRESTAGE-STAND-DOWN-GUARD (calib2 oct1995, rulings §282.1, §287.1): an outside-queue hold's
    // dated prestage holds nothing from its stand_down_from turn, as `injectOutsideAuthoredQueueHolds`
    // injects nothing then. The prestage, `getDatedPrestageHeldBrigadeIds` and the borrowed-held
    // reader all pass here. Outside-queue plans only: a queued plan injects from the corps queue,
    // and the Gojčin Line Hold's queued injection (t96, stand-down 92) still rests on its prestage.
    if (def.outside_authored_queue && def.stand_down_from != null && turn >= def.stand_down_from) return null;
    if (!selectStaffControlledFactions(state).includes(def.faction)) return null;
    const command = state.military.corps_command?.[def.corps];
    const liveOperation = command?.active_operations?.find((operation) => operation.name === def.name);
    if (liveOperation && liveOperation.phase !== 'planning') return null;
    if (prePlannedOperationAlreadyResolved(state, def)) return null;
    // PRESTAGE-OWNED-GUARD (rulings §111.2): a dated prestage marshals nothing for an operation
    // whose objectives are all owned while no operation of that name is live. It is the injection's
    // own test, re-read every turn. Zvezda 94 (t79-93) and Brčko Counterpressure (t82-91) held named
    // brigades at staging for operations that were already moot.
    if (!liveOperation && allPrePlannedObjectivesOwnedByFaction(state, def)) return null;
    return { liveOperation };
}

/**
 * PRESTAGE-STAGING-ENEMY-HELD (§205.4, flag `AWWV_PRESTAGE_STAGING_HELD`, default ON since §684): true when
 * the dated prestage and the readers that mirror its per-axis loop skip this axis because the
 * operation's faction does not hold the axis staging cell. It is the injection's own staging test
 * (`canReachAxisStaging`: `getPoliticalControllerOSID(state, staging, undefined) === def.faction`),
 * so prestage and injection agree. OFF: returns false before reading control (not evaluated).
 * A partial snapshot with no political block cannot read control and is never skipped.
 */
function prestageAxisStagingNotHeld(
    state: Partial<PoliticalControllerReadState>,
    def: PrePlannedOp,
    stagingOsid: string,
): boolean {
    if (!isPrestageStagingHeldEnabled()) return false;
    const political = state.political;
    if (!political) return false;
    return getPoliticalControllerOSID({ political }, stagingOsid, undefined) !== def.faction;
}

/**
 * The per-brigade skips of a dated prestage, before it reads any movement: a brigade the queued
 * head is marshaling, a brigade another operation commits, and a loan this operation does not own.
 */
function prestageSkipsBrigade(
    state: GameState,
    def: PrePlannedOp,
    brigadeId: FormationId,
    formation: FormationState,
    headHeldBrigadeIds: ReadonlySet<FormationId>,
): boolean {
    // A lower queued plan must not retask a brigade the head is already
    // marshaling; its own nonshared brigades continue.
    if (headHeldBrigadeIds.has(brigadeId)) return true;
    if (hasConflictingOperationCommitment(state, brigadeId, def.name)) return true;
    // A Main Staff loan may pass directly from one completed dated
    // operation to another in the same receiving corps. The active-op
    // check still protects a live earlier commitment.
    return Boolean(formation.elite_loan_state?.on_loan
        && (formation.elite_loan_state.loaned_to_corps !== def.corps
            || !isEliteAuthoredForHistoricalOperation(brigadeId, def.name)));
}

/** At its staging cell: whether the brigade's own movement leads away, and whether the prestage may cancel it. */
function prestageAtStagingAwayMovement(
    state: GameState,
    brigadeId: FormationId,
    formation: FormationState,
    stagingOsid: string,
): { orderedAway: boolean; reclaimable: boolean } {
    const transit = state.military.brigade_movement_state?.[brigadeId];
    const order = state.military.brigade_movement_orders?.[brigadeId];
    // Legacy at-staging datum selection: ANY retained movement
    // state's destinations are considered, including packing and
    // unpacking where status is not yet in_transit.
    const legacyDestinations = transit?.destination_sids ?? order?.destination_sids ?? [];
    const orderedAway = legacyDestinations.length > 0
        && !legacyDestinations.includes(stagingOsid as SettlementId);
    // Original at-staging rule: ANY Main Staff exempt formation's
    // away movement is reclaimable, independent of authored elite
    // reservation membership.
    const reclaimable = transit?.owner === 'bot_discretionary'
        || order?.owner === 'bot_discretionary'
        || isSectorAssignmentExemptCorpsId(formation.corps_id);
    return { orderedAway, reclaimable };
}

/**
 * The queue gate of the every-turn caller (`prestageDeferredPrePlannedElites`) for a definition
 * with an enqueue date, read without its side effect: the operation is queued or live, or that
 * step enqueues it this turn; and it is not declined. A definition without an enqueue date passes.
 */
function datedPrestageQueueOpen(state: GameState, def: PrePlannedOp, turn: number): boolean {
    if (def.enqueue_from == null) return true;
    // OQ-PRESTAGE-GATE-SYNC (part 62, default ON since §492): the every-turn caller applies no enqueue gate
    // to an outside-queue definition, so its readers must not either.
    if (def.outside_authored_queue && isOutsideQueuePrestageGateSyncEnabled()) return true;
    const command = state.military.corps_command?.[def.corps];
    if (!command || hasDeclinedPrePlannedAuthorization(state, def)) return false;
    if (command.queued_operations?.includes(def.name)
        || command.active_operations.some((op) => op.name === def.name)) return true;
    return turn >= def.enqueue_from && !prePlannedOperationAlreadyResolved(state, def);
}

/**
 * PRESTAGE-OWNED-GUARD part 2 (rulings §105.4, §111.2): the brigades a dated prestage holds at
 * their staging cell this turn. Such a brigade has NO movement order, because the prestage's
 * at-staging branch only keeps it there (or cancels a reclaimable departure), so a reader that
 * selects brigades "under no order and not moving" must also exclude these: the corps
 * commander's home-sector recall (DLNR, `commander/decide.ts`) would otherwise recall it, and the
 * next prestage would pull it back.
 *
 * The same gates as the every-turn prestage, from one copy: the queue gate
 * (`datedPrestageQueueOpen`), the definition gates (`openDatedPrestageGate`: date, staff
 * faction, live op absent or in planning, not resolved, not moot), the per-brigade skips
 * (`prestageSkipsBrigade`), then the brigade on an axis roster standing at that axis's staging
 * cell, with no away movement the prestage would keep. A brigade marching to its live op's
 * approach is that op's, not the prestage's hold. The per-turn re-injection for a manual player
 * (`injectPrePlannedOperations` with a faction) is inert while the staff runs the player's side,
 * and headless skips it, so it is not read here.
 *
 * Read-only. Deterministic: definitions in authored order, rosters in `strictCompare` order; the
 * Set is membership only.
 */
export function getDatedPrestageHeldBrigadeIds(
    state: GameState,
    turn: number = state.meta.turn,
): Set<FormationId> {
    const held = new Set<FormationId>();
    const formations = state.military.formations ?? {};
    for (const def of ALL_PRE_PLANNED) {
        if (!datedPrestageQueueOpen(state, def, turn)) continue;
        if (!openDatedPrestageGate(state, def, turn)) continue;
        const headHeldBrigadeIds = getQueuedHeadHeldBrigadeIds(state, def);
        for (const axis of def.axes) {
            if (!axis.staging_osid) continue;
            // PRESTAGE-STAGING-ENEMY-HELD (§205.4, AWWV_PRESTAGE_STAGING_HELD, default ON since §684): the
            // prestage skips an axis whose staging cell the faction does not hold, so this reader does.
            if (prestageAxisStagingNotHeld(state, def, axis.staging_osid)) continue;
            for (const authoredFormationId of [...axis.brigades].sort(strictCompare)) {
                const resolved = resolveOperationFormation(formations, authoredFormationId);
                const brigadeId = resolved.formation_id;
                const formation = resolved.formation;
                if (!brigadeId || !formation) continue;
                if (prestageSkipsBrigade(state, def, brigadeId, formation, headHeldBrigadeIds)) continue;
                if (formation.location_osid !== axis.staging_osid) continue;
                const { orderedAway, reclaimable } = prestageAtStagingAwayMovement(
                    state, brigadeId, formation, axis.staging_osid,
                );
                if (orderedAway && !reclaimable) continue;
                held.add(brigadeId);
            }
        }
    }
    return held;
}

/** True when a dated prestage holds this brigade at its staging cell this turn (`getDatedPrestageHeldBrigadeIds`). */
export function isHeldByLiveDatedPrestage(
    state: GameState,
    brigadeId: FormationId,
    turn: number = state.meta.turn,
): boolean {
    return getDatedPrestageHeldBrigadeIds(state, turn).has(brigadeId);
}

/**
 * OUTSIDE-QUEUE-PRESTAGE-RESERVE (rulings §430.4, §205.4 flag `OUTSIDE_QUEUE_PRESTAGE_RESERVE`):
 * the brigades an outside-queue hold's dated prestage is marshaling, for the two sector writers
 * (brigade_assignment, brigade_front_distribution) to leave alone. An outside-queue hold is
 * never written to `queued_operations`, so `getQueuedDatedPrestageBrigadeIds` (queue head only)
 * does not cover it, and its same-corps roster brigade was moved off the staging cell in the
 * turn it arrived; late admission (`admitAuthoredPrePlannedReinforcements`) needs it there.
 *
 * A brigade is reserved when, for an `outside_authored_queue` definition:
 *  - the prestage runs this turn: the same gates as `getDatedPrestageHeldBrigadeIds`
 *    (`datedPrestageQueueOpen`, `openDatedPrestageGate`: date, stand-down, staff faction, live
 *    op absent or in planning, not resolved, not moot) and per-brigade skips (`prestageSkipsBrigade`);
 *  - it is not yet admitted (not a participant of the live operation of that name);
 *  - its home corps is the hold's corps (other corps: `getCrossCorpsAuthoredHeldBrigadeIds`);
 *  - it stands at its axis staging cell with no away movement the prestage would keep, or its
 *    movement (transit if in transit, else order) leads to that staging cell.
 * Nothing else. Read-only. Deterministic: definitions in authored order, rosters in
 * `strictCompare` order; the Set is membership only.
 */
export function getOutsideQueueHoldPrestageReservedBrigadeIds(
    state: GameState,
    turn: number = state.meta.turn,
): Set<FormationId> {
    const reserved = new Set<FormationId>();
    const formations = state.military?.formations ?? {};
    for (const def of ALL_PRE_PLANNED) {
        if (def.outside_authored_queue !== true) continue;
        if (!datedPrestageQueueOpen(state, def, turn)) continue;
        const gate = openDatedPrestageGate(state, def, turn);
        if (!gate) continue;
        const admitted = new Set<FormationId>(gate.liveOperation?.participating_brigades ?? []);
        const headHeldBrigadeIds = getQueuedHeadHeldBrigadeIds(state, def);
        for (const axis of def.axes) {
            if (!axis.staging_osid) continue;
            // PRESTAGE-STAGING-ENEMY-HELD (§205.4, AWWV_PRESTAGE_STAGING_HELD, default ON since §684): the
            // prestage marshals nothing to a staging cell the faction does not hold; reserve nothing.
            if (prestageAxisStagingNotHeld(state, def, axis.staging_osid)) continue;
            for (const authoredFormationId of [...axis.brigades].sort(strictCompare)) {
                const resolved = resolveOperationFormation(formations, authoredFormationId);
                const brigadeId = resolved.formation_id;
                const formation = resolved.formation;
                if (!brigadeId || !formation) continue;
                if (admitted.has(brigadeId)) continue;
                if (getFormationCorpsId(formation) !== def.corps) continue;
                if (prestageSkipsBrigade(state, def, brigadeId, formation, headHeldBrigadeIds)) continue;
                if (formation.location_osid === axis.staging_osid) {
                    const { orderedAway, reclaimable } = prestageAtStagingAwayMovement(
                        state, brigadeId, formation, axis.staging_osid,
                    );
                    if (orderedAway && !reclaimable) continue;
                    reserved.add(brigadeId);
                    continue;
                }
                const transit = state.military.brigade_movement_state?.[brigadeId];
                const order = state.military.brigade_movement_orders?.[brigadeId];
                const destinations = transit?.status === 'in_transit'
                    ? transit.destination_sids ?? []
                    : order?.destination_sids ?? [];
                if (destinations.includes(axis.staging_osid as SettlementId)) reserved.add(brigadeId);
            }
        }
    }
    return reserved;
}

/**
 * CROSS-CORPS-ROSTER (rulings §240; register 2026-12-05): brigades that another corps'
 * operation owns, so their home corps must not re-task them. Faction-blind. A brigade is
 * held when its home corps differs from the operation's corps and either
 *  - it is a participant of that corps' live (planning or execution) operation, of any
 *    kind: a home-corps operation that took it double-commits it, and the post-turn
 *    invariant `operation.participant_double_committed` aborts the run; or
 *  - it is on the roster of that corps' authored plan and not yet admitted: the plan's
 *    dated prestage is marshaling it (the prestage's own gates and skips, any queue
 *    position), or the plan is executing and the brigade stands at its axis staging cell,
 *    where `admitAuthoredPrePlannedReinforcements` admits it. Without this, the home
 *    corps pulls it away from the march (p3 V-B1: the 303rd, t18-t20 and t27).
 * Same-corps rosters are not read here: the queue-head reservations already cover them.
 *
 * Read-only. Deterministic: corps in `strictCompare` order, definitions in authored order;
 * the Set is membership only.
 */
export function getCrossCorpsAuthoredHeldBrigadeIds(
    state: GameState,
    turn: number = state.meta?.turn ?? 0,
): Set<FormationId> {
    const held = new Set<FormationId>();
    const formations = state.military?.formations ?? {};
    const commands = state.military?.corps_command ?? {};
    const homeCorpsDiffers = (brigadeId: FormationId, hostCorpsId: string): boolean => {
        const formation = formations[brigadeId];
        if (!formation) return false;
        const homeCorpsId = getFormationCorpsId(formation);
        return homeCorpsId != null && homeCorpsId !== hostCorpsId;
    };

    for (const corpsId of Object.keys(commands).sort(strictCompare)) {
        for (const operation of commands[corpsId]?.active_operations ?? []) {
            if (operation.phase !== 'planning' && operation.phase !== 'execution') continue;
            for (const brigadeId of operation.participating_brigades ?? []) {
                if (homeCorpsDiffers(brigadeId, corpsId)) held.add(brigadeId);
            }
        }
    }

    for (const def of ALL_PRE_PLANNED) {
        const command = commands[def.corps];
        if (!command) continue;
        // Cheap first: most plans borrow nobody, and the gates below read control.
        const borrowed: Array<{ brigadeId: FormationId; formation: FormationState; staging?: string }> = [];
        for (const axis of def.axes) {
            for (const authoredFormationId of [...axis.brigades].sort(strictCompare)) {
                const resolved = resolveOperationFormation(formations, authoredFormationId);
                if (!resolved.formation_id || !resolved.formation) continue;
                if (!homeCorpsDiffers(resolved.formation_id, def.corps)) continue;
                borrowed.push({
                    brigadeId: resolved.formation_id,
                    formation: resolved.formation,
                    staging: axis.staging_osid ?? def.staging_osid,
                });
            }
        }
        if (borrowed.length === 0) continue;

        const liveOperation = (command.active_operations ?? []).find((operation) => (
            operation.is_pre_planned === true && operation.name === def.name
        ));
        if (liveOperation?.phase === 'execution') {
            for (const entry of borrowed) {
                if (entry.formation.location_osid !== entry.staging) continue;
                if (hasConflictingOperationCommitment(state, entry.brigadeId, def.name)) continue;
                held.add(entry.brigadeId);
            }
            continue;
        }
        if (!datedPrestageQueueOpen(state, def, turn)) continue;
        if (!openDatedPrestageGate(state, def, turn)) continue;
        const headHeldBrigadeIds = getQueuedHeadHeldBrigadeIds(state, def);
        for (const entry of borrowed) {
            if (prestageSkipsBrigade(state, def, entry.brigadeId, entry.formation, headHeldBrigadeIds)) continue;
            held.add(entry.brigadeId);
        }
    }
    return held;
}

/**
 * True when a live authored operation has reached its plan's `stand_down_from` turn. The
 * operation lifecycle (sector_offensive) then ends it with `manual_termination`, so the
 * roster, including brigades borrowed from another corps, returns to its corps.
 */
export function isPrePlannedOperationPastStandDown(
    corpsId: string,
    operation: Pick<CorpsOperation, 'name' | 'is_pre_planned'>,
    turn: number,
): boolean {
    if (operation.is_pre_planned !== true) return false;
    const def = ALL_PRE_PLANNED.find((candidate) => (
        candidate.corps === corpsId && candidate.name === operation.name
    ));
    return def?.stand_down_from != null && turn >= def.stand_down_from;
}

function prestageReservedPrePlannedElites(
    state: GameState,
    def: PrePlannedOp,
    turn: number,
    adjacency?: Map<Osid, Osid[]>,
    reverseMap?: OperationalToCanonicalReverseMap,
): void {
    const gate = openDatedPrestageGate(state, def, turn);
    if (!gate) return;
    const liveOperation = gate.liveOperation;
    const formations = state.military.formations ?? {};
    const movementState = state.military.brigade_movement_state ?? {};
    const headHeldBrigadeIds = getQueuedHeadHeldBrigadeIds(state, def);
    for (const axis of def.axes) {
        if (!axis.staging_osid) continue;
        // PRESTAGE-STAGING-ENEMY-HELD (§205.4, AWWV_PRESTAGE_STAGING_HELD, default ON since §684): the
        // injection refuses an axis whose staging cell the faction does not hold
        // (`canReachAxisStaging`, staging_unreachable); ON, the prestage makes the same test and
        // issues no column order for that axis (the 3rd Semberija marched t74-182 on RBiH-held
        // Lopare Jablanica). OFF: not evaluated.
        if (prestageAxisStagingNotHeld(state, def, axis.staging_osid)) continue;
        for (const authoredFormationId of [...axis.brigades].sort(strictCompare)) {
            const resolved = resolveOperationFormation(formations, authoredFormationId);
            const brigadeId = resolved.formation_id;
            const formation = resolved.formation;
            if (!brigadeId || !formation) continue;
            // A lower queued plan must not retask a brigade the head is already
            // marshaling; its own nonshared brigades continue below.
            if (prestageSkipsBrigade(state, def, brigadeId, formation, headHeldBrigadeIds)) continue;
            const location = formation.location_osid;
            const atStaging = location === axis.staging_osid;
            const transit = movementState[brigadeId];
            const order = state.military.brigade_movement_orders?.[brigadeId];
            const activeTransit = transit?.status === 'in_transit';
            const consumedDestinations = activeTransit
                ? transit?.destination_sids ?? []
                : order?.destination_sids ?? [];
            const consumedDestination = consumedDestinations[0];
            // Staging is an ordinary concentration destination, not an approach
            // hold: a return-to-staging order must not masquerade as valid
            // operation geometry.
            const consumedApproach = consumedDestination !== axis.staging_osid
                && isLivePlanningApproachDestination(
                    state,
                    liveOperation,
                    brigadeId,
                    consumedDestinations,
                    adjacency,
                    reverseMap,
                );
            const atApproach = Boolean(location) && isLivePlanningApproachDestination(
                state,
                liveOperation,
                brigadeId,
                location ? [location as SettlementId] : [],
                adjacency,
                reverseMap,
            );
            const movementOwner = activeTransit ? transit?.owner : order?.owner;
            const authoredHistoricalElite = isSectorAssignmentExemptCorpsId(formation.corps_id)
                && isEliteAuthoredForHistoricalOperation(brigadeId, def.name);
            const protectedMovement = (activeTransit || order != null)
                && movementOwner !== 'bot_discretionary'
                && !authoredHistoricalElite;

            if (atStaging) {
                if (consumedApproach) continue;
                const { orderedAway, reclaimable } = prestageAtStagingAwayMovement(
                    state, brigadeId, formation, axis.staging_osid,
                );
                if (orderedAway && reclaimable) {
                    delete state.military.brigade_movement_state?.[brigadeId];
                    delete state.military.brigade_movement_orders?.[brigadeId];
                }
                continue;
            }

            if (activeTransit) {
                if (consumedApproach || protectedMovement) continue;
                // A live approach location is the operation's own assembly
                // point: cancel a discretionary departure and hold there.
                if (atApproach) {
                    delete state.military.brigade_movement_state?.[brigadeId];
                    delete state.military.brigade_movement_orders?.[brigadeId];
                    continue;
                }
                if (transit?.destination_sids?.includes(axis.staging_osid as SettlementId)) continue;
                delete state.military.brigade_movement_state?.[brigadeId];
                delete state.military.brigade_movement_orders?.[brigadeId];
            } else if (order) {
                if (consumedApproach) continue;
                if (atApproach) {
                    if (protectedMovement) continue;
                    delete state.military.brigade_movement_orders?.[brigadeId];
                    continue;
                }
                // Legacy off-staging fallback: a non-transit pending order is
                // retargeted to the authored staging area regardless of owner.
                delete state.military.brigade_movement_orders?.[brigadeId];
            } else if (atApproach) {
                // The brigade already stands at its own current lawful
                // approach while the operation is planning: hold, never emit a
                // return-to-staging order.
                continue;
            }

            if (formation.posture === 'dig_in') {
                formation.posture = 'defend';
                formation.dig_in_progress = 0;
            }
            if (!state.military.brigade_movement_orders) state.military.brigade_movement_orders = {};
            // This dated authored commitment owns the movement slot over
            // discretionary sector routing and later march correction, including
            // while the operation is queued behind an earlier authored operation.
            const concentrationOrder = {
                destination_sids: [axis.staging_osid as SettlementId],
                stance: 'column' as const,
                owner: 'authored_preplanned' as const,
            };
            state.military.brigade_movement_orders[brigadeId] = concentrationOrder;
        }
    }
}

/** Advance dated bot-controlled Main Staff concentrations every war turn. */
export function prestageDeferredPrePlannedElites(
    state: GameState,
    adjacency?: Map<Osid, Osid[]>,
    reverseMap?: OperationalToCanonicalReverseMap,
): void {
    const turn = state.meta.turn;
    for (const def of ALL_PRE_PLANNED) {
        if (def.enqueue_from != null && !def.outside_authored_queue) {
            const command = state.military.corps_command?.[def.corps];
            if (turn >= def.enqueue_from && command
                && !prePlannedOperationAlreadyResolved(state, def)
                && !hasDeclinedPrePlannedAuthorization(state, def)
                && !command.queued_operations?.includes(def.name)
                && !command.active_operations.some((op) => op.name === def.name)) {
                command.queued_operations = [...(command.queued_operations ?? []), def.name];
            }
            // A terminal queue removal (declined or already owned) must also
            // stop this dated plan from continuing to marshal its old force.
            // `datedPrestageQueueOpen` reads this gate without its side effect; keep the two together.
            if (!command?.queued_operations?.includes(def.name)
                && !command?.active_operations.some((op) => op.name === def.name)) continue;
            if (hasDeclinedPrePlannedAuthorization(state, def)) continue;
        }
        prestageReservedPrePlannedElites(state, def, turn, adjacency, reverseMap);
    }
}

// PERMITTED CREATION ENTRY POINT — pre-planned and player-queued operations only.
// All CorpsOperation objects must be built via buildCorpsOperation() in corps_operation_helpers.ts.
/**
 * Inject pre-planned VRS operations into corps_command at scenario start.
 * Each operation starts in planning phase. Explicit authored durations are
 * preserved; otherwise injection uses the lifecycle planning-window rule and
 * persists the result from the number and shape of its axes.
 *
 * Note: Herzegovina corps gets TWO operations (Visegrad + Foca). The second
 * will be injected only if the first corps slot is already taken, using a
 * queued_operation approach — or we inject both if the corps has no active op.
 * For now, we inject the first matching op per corps (Visegrad first since it's
 * listed first) and queue the second.
 */
export function injectPrePlannedOperations(
    state: GameState,
    adjacency?: Map<Osid, Osid[]>,
    options?: PrePlannedOperationInjectionOptions,
): void {
    const observe = isReasonCodeTopicEnabled('preplanned_eligibility');
    const corpsCommand = state.military.corps_command;
    if (!corpsCommand) {
        if (observe) emitPreplannedEligibilityRecord({
            kind: 'caller_terminal', caller: 'direct_preplanned', linkage: 'contiguous_unsequenced',
            turn: state.meta?.turn ?? 0, actual_exit: 'corps_command_missing', build_reached: false,
        });
        return;
    }
    if (!hasInjectableBrigadeRoster(state)) {
        if (observe) emitPreplannedEligibilityRecord({
            kind: 'caller_terminal', caller: 'direct_preplanned', linkage: 'contiguous_unsequenced',
            turn: state.meta?.turn ?? 0, actual_exit: 'injectable_roster_missing', build_reached: false,
        });
        return;
    }

    const formations = state.military.formations ?? {};
    const turn = state.meta?.turn ?? 0;

    // October 1995 general ceasefire (council fix 3): the operation channel is closed for a bound
    // faction. Its definitions are skipped, not consumed, so they remain available if the war
    // reopens after a declined Dayton.
    const ceasefireBound = (def: PrePlannedOp): boolean => isFactionBoundByOct1995Ceasefire(state, def.faction);

    for (const def of ALL_PRE_PLANNED) {
        if (options?.faction && def.faction !== options.faction) continue;
        if (ceasefireBound(def)) continue;
        prestageReservedPrePlannedElites(state, def, turn, adjacency);
    }

    // Validate only definitions that are actually eligible to inject now.
    // Deferred operations are validated when their queue slot becomes live.
    const allWarnings: OpInjectionWarning[] = [];
    for (const def of ALL_PRE_PLANNED) {
        if (options?.faction && def.faction !== options.faction) continue;
        if (ceasefireBound(def)) continue;
        if (def.outside_authored_queue) continue;
        if (def.available_from != null && turn < def.available_from) continue;
        if (prePlannedOperationAlreadyResolved(state, def)) continue;
        if (allPrePlannedObjectivesOwnedByFaction(state, def)) {
            recordPrePlannedSatisfiedByStart(state, def);
            continue;
        }
        const cmd = corpsCommand[def.corps];
        if (cmd && (hasActiveOperation(cmd) || (cmd.queued_operations?.length ?? 0) > 0)) continue;
        const warnings = validateOpAtInjection(def, state, undefined, cmd ?? undefined);
        allWarnings.push(...warnings);
    }
    collectOpInjectionWarnings(state, allWarnings);

    // Track which corps already got or deferred an op this injection pass.
    // A pending authorization must also block later same-corps operations so the
    // player does not see future operation-chain entries before the live plan is
    // resolved.
    const injectedCorps = new Set<string>();
    const injectedOperations = new Set<string>();
    const deferredCorps = new Set<string>();

    for (const def of ALL_PRE_PLANNED) {
        if (options?.faction && def.faction !== options.faction) continue;
        if (ceasefireBound(def)) continue;
        if (def.outside_authored_queue) continue; // injectOutsideAuthoredQueueHolds owns it
        const cmd = corpsCommand[def.corps];
        const invocationKey = observe ? `direct_preplanned:${turn}:${def.corps}:${def.name}` : '';
        if (observe) emitPreplannedEligibilityRecord({
            kind: 'caller_start', caller: 'direct_preplanned', linkage: 'contiguous_unsequenced',
            invocation_key: invocationKey, turn, operation_name: def.name, corps_id: def.corps,
        });
        if (!cmd) {
            if (observe) emitPreplannedEligibilityRecord({
                kind: 'caller_terminal', caller: 'direct_preplanned', linkage: 'contiguous_unsequenced',
                invocation_key: invocationKey, turn, operation_name: def.name, corps_id: def.corps,
                actual_exit: 'command_missing', build_reached: false,
            });
            continue;
        }
        // Engine Invariants §14.10c (override ruling Q5): a standing-authorization op waits,
        // not consumed, while the President's explicit hold forbids new plans. Inert without a hold.
        if (corpsHoldForbidsNewPlans(state, def.corps, turn)) continue;

        // Skip if not yet available
        if (def.available_from != null && turn < def.available_from) {
            if (observe) emitPreplannedEligibilityRecord({ kind: 'caller_terminal', caller: 'direct_preplanned', linkage: 'contiguous_unsequenced', invocation_key: invocationKey, turn, operation_name: def.name, corps_id: def.corps, actual_exit: 'not_available', build_reached: false });
            continue;
        }
        if (prePlannedOperationAlreadyResolved(state, def)) {
            if (observe) emitPreplannedEligibilityRecord({ kind: 'caller_terminal', caller: 'direct_preplanned', linkage: 'contiguous_unsequenced', invocation_key: invocationKey, turn, operation_name: def.name, corps_id: def.corps, actual_exit: 'already_resolved', build_reached: false });
            continue;
        }
        if (allPrePlannedObjectivesOwnedByFaction(state, def)) {
            recordPrePlannedSatisfiedByStart(state, def);
            if (observe) emitPreplannedEligibilityRecord({ kind: 'caller_terminal', caller: 'direct_preplanned', linkage: 'contiguous_unsequenced', invocation_key: invocationKey, turn, operation_name: def.name, corps_id: def.corps, actual_exit: 'objectives_already_owned', build_reached: false });
            continue;
        }

        // Skip if corps already has active or queued work. Follow-on chain entries
        // are injected only by injectQueuedOperation, which consumes queue order.
        if (hasActiveOperation(cmd)) { if (observe) emitPreplannedEligibilityRecord({ kind: 'caller_terminal', caller: 'direct_preplanned', linkage: 'contiguous_unsequenced', invocation_key: invocationKey, turn, operation_name: def.name, corps_id: def.corps, actual_exit: 'active_operation', build_reached: false }); continue; }
        if ((cmd.queued_operations?.length ?? 0) > 0) { if (observe) emitPreplannedEligibilityRecord({ kind: 'caller_terminal', caller: 'direct_preplanned', linkage: 'contiguous_unsequenced', invocation_key: invocationKey, turn, operation_name: def.name, corps_id: def.corps, actual_exit: 'queue_nonempty', build_reached: false }); continue; }
        if (injectedCorps.has(def.corps)) { if (observe) emitPreplannedEligibilityRecord({ kind: 'caller_terminal', caller: 'direct_preplanned', linkage: 'contiguous_unsequenced', invocation_key: invocationKey, turn, operation_name: def.name, corps_id: def.corps, actual_exit: 'corps_already_injected_this_pass', build_reached: false }); continue; }
        if (deferredCorps.has(def.corps)) { if (observe) emitPreplannedEligibilityRecord({ kind: 'caller_terminal', caller: 'direct_preplanned', linkage: 'contiguous_unsequenced', invocation_key: invocationKey, turn, operation_name: def.name, corps_id: def.corps, actual_exit: 'corps_deferred_this_pass', build_reached: false }); continue; }

        const warnings = validateOpAtInjection(def, state, undefined, cmd);
        collectOpInjectionWarnings(state, warnings);
        if (hasBlockingOpInjectionWarnings(warnings)) { if (observe) emitPreplannedEligibilityRecord({ kind: 'caller_terminal', caller: 'direct_preplanned', linkage: 'contiguous_unsequenced', invocation_key: invocationKey, turn, operation_name: def.name, corps_id: def.corps, actual_exit: 'blocking_warning', build_reached: false }); continue; }

        const authorizationInput = {
            kind: 'preplanned',
            faction: def.faction,
            corpsId: def.corps,
            operationName: def.name,
        } as const;
        const authorization = ensureHistoricalOperationAuthorizationReview(state, authorizationInput);
        if (authorization === 'pending' || authorization === 'declined') {
            deferredCorps.add(def.corps);
            if (observe) emitPreplannedEligibilityRecord({ kind: 'caller_terminal', caller: 'direct_preplanned', linkage: 'contiguous_unsequenced', invocation_key: invocationKey, turn, operation_name: def.name, corps_id: def.corps, actual_exit: authorization === 'pending' ? 'authorization_pending' : 'authorization_declined', build_reached: false });
            continue;
        }

        // Build axes with validated brigades and objectives
        const result = buildAxesFromDef(def, state, adjacency, observe ? {
            caller: 'direct_preplanned', invocation_key: invocationKey, linkage: 'contiguous_unsequenced',
        } : undefined);
        if (!result) { if (observe) emitPreplannedEligibilityRecord({ kind: 'caller_terminal', caller: 'direct_preplanned', linkage: 'contiguous_unsequenced', invocation_key: invocationKey, turn, operation_name: def.name, corps_id: def.corps, actual_exit: 'build_returned_null', build_reached: true, build_returned: false }); continue; }
        if (result.viableParticipating < (def.minimum_viable_participants ?? MIN_OPERATION_PARTICIPANTS)) { if (observe) emitPreplannedEligibilityRecord({ kind: 'caller_terminal', caller: 'direct_preplanned', linkage: 'contiguous_unsequenced', invocation_key: invocationKey, turn, operation_name: def.name, corps_id: def.corps, actual_exit: 'viable_floor', build_reached: true, build_returned: true, admitted: false, viable_participating: result.viableParticipating }); continue; }

        deployPrePlannedEliteLoans(state, result.eliteLoans, def, turn, adjacency);

        const primarySectorId = derivePrimarySectorForBrigades(
            Object.values(state.military.corps_front_sectors ?? {}),
            def.corps,
            result.participating,
            state.military.formations ?? {},
        );
        const authorizedTurn = options?.faction
            ? getAcceptedHistoricalOperationAuthorizationTurn(state, authorizationInput)
            : null;
        const operationDef = def.planning_duration != null
            ? def
            : { ...def, planning_duration: computeMultiAxisPlanningDuration(result.axes) };
        const op = buildCorpsOperation(
            operationDef,
            result.axes,
            result.participating,
            authorizedTurn ?? turn,
            true,
            primarySectorId,
        );
        cmd.active_operations.push(op);
        assignOperationCommander(state, op, def.corps, def.faction);
        cmd.stance = 'offensive';
        injectedCorps.add(def.corps);
        injectedOperations.add(def.name);
        if (observe) emitPreplannedEligibilityRecord({
            kind: 'caller_terminal', caller: 'direct_preplanned', linkage: 'contiguous_unsequenced',
            invocation_key: invocationKey, turn, operation_name: def.name, corps_id: def.corps,
            actual_exit: 'admitted', build_reached: true, build_returned: true, admitted: true,
            stored_operation: { name: op.name, started_turn: op.started_turn, phase: op.phase },
        });
    }

    // Queue second Herzegovina op (Foca) if Visegrad was injected
    // This will be picked up when the first op completes
    if (injectedOperations.has('Operation Visegrad')) {
        const focaDef = ALL_PRE_PLANNED.find(d => d.name === 'Operation Foca');
        const cmd = corpsCommand['vrs_herzegovina'];
        if (focaDef && cmd && !cmd.queued_operations) {
            cmd.queued_operations = [focaDef.name];
        }
    }

    // Queue East Bosnian Corps: Operation Koridor -> Operation Majevica
    // Koridor takes all seven of its objectives by ~t17 and the corps then goes idle for the
    // remaining 171 turns. Majevica is the only follow-on. WHY THIS BLOCK IS REQUIRED: for a
    // headless calibration run injectPrePlannedOperations executes EXACTLY ONCE, at scenario
    // load — the per-turn 'inject-player-pre-planned-operations' step returns early on
    // headless_scenario_auto_control and on absent player_faction. So a corps' second op can
    // only ever run if it is named in one of these queues; without an entry it is skipped by
    // the injectedCorps guard at turn 0 and never reconsidered, silently and with no warning.
    if (injectedCorps.has('vrs_east_bosnian')) {
        const cmd = corpsCommand['vrs_east_bosnian'];
        if (cmd && !cmd.queued_operations) {
            cmd.queued_operations = ['Operation Majevica'];
        }
    }

    // Queue Drina Corps: Operation Drina → Podrinje Sweep → Pracha River → Zvezda 94 (planning from w93)
    if (injectedCorps.has('vrs_drina')) {
        const cmd = corpsCommand['vrs_drina'];
        if (cmd && !cmd.queued_operations) {
            cmd.queued_operations = ['Operation Podrinje Sweep', 'Operation Pracha River', 'Operation Zvezda 94'];
        }
    }

    // Queue SRK: Operation Prsten → Kijevo shoulder → Operation Lukavac 93.
    if (injectedCorps.has('vrs_sarajevo_romanija')) {
        const cmd = corpsCommand['vrs_sarajevo_romanija'];
        if (cmd && !cmd.queued_operations) {
            cmd.queued_operations = ['Operation Kijevo', 'Operation Lukavac 93'];
        }
    }

    // Queue 1KK ops: Prijedor → Corridor → Jajce → Donji Vakuf → Bosanski Novi
    // Corridor fires 2nd (historically June-July 1992 ~w10-16), Jajce 3rd (~w20-25),
    // Donji Vakuf 4th (after Jajce completes). Previous n1145 regression: DV was moved
    // to 2nd position, stalled 23 turns, blocked Corridor → cascaded everywhere. Reverted.
    if (injectedCorps.has('vrs_1st_krajina')) {
        const cmd = corpsCommand['vrs_1st_krajina'];
        if (cmd && !cmd.queued_operations) {
            cmd.queued_operations = ['Operation Corridor', 'Operation Jajce', 'Operation Donji Vakuf', 'Operation Bosanski Novi'];
        }
    }

    // Queue deferred ops (those with available_from that weren't injected this pass)
    for (const def of ALL_PRE_PLANNED) {
        if (options?.faction && def.faction !== options.faction) continue;
        if (def.available_from == null) continue;
        if (def.outside_authored_queue) continue; // injected on its own date, never queued
        if (def.enqueue_from != null && turn < def.enqueue_from) continue;
        if (prePlannedOperationAlreadyResolved(state, def)) continue;
        if (injectedCorps.has(def.corps)) continue; // already injected directly
        if (deferredCorps.has(def.corps)) continue; // first live op is awaiting player authorization
        const cmd = corpsCommand[def.corps];
        if (!cmd) continue;
        // A running operation is not re-queued by the per-turn live re-injection (mirrors the dated path).
        if ((cmd.active_operations ?? []).some((op) => op.name === def.name)) continue;
        if (!cmd.queued_operations) cmd.queued_operations = [];
        if (!cmd.queued_operations.includes(def.name)) {
            cmd.queued_operations.push(def.name);
        }
    }
}

/**
 * PK5 (2026-11-16): would `opName` inject for `corpsId` this turn? READ-ONLY dry run of the
 * injectQueuedOperation gates (no authorization review is created, no warning is written, no
 * brigade is claimed). An authorization the player has not accepted counts as not admissible;
 * an op the player has never been asked about is admissible because the review is born accepted.
 */
function isQueuedOperationAdmissibleNow(
    state: GameState,
    cmd: CorpsCommandState,
    corpsId: string,
    opName: string,
    headRoster: ReadonlySet<FormationId>,
    adjacency?: Map<Osid, Osid[]>,
): boolean {
    const turn = state.meta?.turn ?? 0;
    const def = ALL_PRE_PLANNED.find(d => d.name === opName && d.corps === corpsId);
    if (!def) return false;
    // Only an op with its OWN date may go ahead of the head. An undated op is a chain member whose
    // place in the order is the plan (the 1KK Corridor -> Jajce -> Donji Vakuf chain: n1145 moved
    // Donji Vakuf up, it stalled 23 turns, blocked Corridor and cascaded).
    if (def.available_from == null || turn < def.available_from) return false;
    if (prePlannedOperationAlreadyResolved(state, def)) return false;
    // The promoted op must not draw on the roster the head is waiting for, or it wears that roster
    // down and the head may never recover.
    const formations = state.military.formations ?? {};
    for (const axis of def.axes) {
        for (const authored of axis.brigades) {
            const fid = resolveOperationFormation(formations, authored).formation_id ?? authored;
            if (headRoster.has(fid)) return false;
        }
    }
    if (hasNonCapturingObjectiveOverlap(def, cmd)) return false;
    const effectiveDef = omitObjectivesClaimedByActiveOperations(def, cmd);
    if (effectiveDef.axes.length === 0) return false;
    if (state.meta?.player_faction === effectiveDef.faction) {
        const action = historicalOperationAuthorizationAction({
            kind: 'preplanned', faction: effectiveDef.faction, corpsId, operationName: effectiveDef.name,
        });
        // Same selection as the real gate's existingReview: lowest id first.
        const review = (state.meta.pending_proposal_reviews ?? [])
            .filter((r) => r.proposed_action === action && r.faction === effectiveDef.faction)
            .sort((a, b) => strictCompare(a.id, b.id))[0];
        if (review && review.accepted !== true) return false;
    }
    if (allPrePlannedObjectivesOwnedByFaction(state, effectiveDef)) {
        return false;
    }
    if (hasBlockingOpInjectionWarnings(validateOpAtInjection(effectiveDef, state, undefined, cmd))) return false;
    const result = buildAxesFromDef(effectiveDef, state, adjacency);
    if (!result) return false;
    return result.viableParticipating >= (effectiveDef.minimum_viable_participants ?? MIN_OPERATION_PARTICIPANTS);
}

/**
 * PK5 (2026-11-16) bounded queue skip. A queue head that is short this turn (no axis builds, or
 * too few viable participants) used to hold the whole corps queue. Step past it ONLY for the first
 * op behind it that is admissible right now, carries its own `available_from`, and shares no
 * brigade with the head. That op moves to the front and is injected by one retry (which may not
 * skip again); the short head keeps its place directly behind it and is retried when the slot
 * frees. Atomic: the skip is recorded (naming the head, the reason and the promoted op) only when
 * the retry launches; if it does not, the queue order is restored and nothing is recorded.
 * `PrePlannedOp` has no window end, so the "head past its own window" case does not arise.
 * Returns true when the promoted op launched.
 */
function tryQueueHeadSkip(
    state: GameState,
    cmd: CorpsCommandState,
    corpsId: string,
    headDef: PrePlannedOp,
    reason: string,
    adjacency?: Map<Osid, Osid[]>,
): boolean {
    const queue = cmd.queued_operations;
    if (!queue || queue[0] !== headDef.name || queue.length < 2) return false;
    const formations = state.military.formations ?? {};
    const headRoster = new Set<FormationId>();
    for (const axis of headDef.axes) {
        for (const authored of axis.brigades) {
            headRoster.add(resolveOperationFormation(formations, authored).formation_id ?? authored);
        }
    }
    const index = queue.findIndex((name, i) =>
        i > 0 && isQueuedOperationAdmissibleNow(state, cmd, corpsId, name, headRoster, adjacency));
    if (index < 0) return false;
    const candidate = queue[index]!;
    const originalOrder = [...queue];
    queue.splice(index, 1);
    queue.unshift(candidate);
    if (!injectQueuedOperation(state, corpsId, adjacency, false)) {
        cmd.queued_operations = originalOrder;
        return false;
    }
    collectOpInjectionWarnings(state, [{
        op_name: headDef.name,
        check: 'queue_head_skipped',
        detail: `Queued operation skipped this turn (${reason}); "${candidate}" behind it was admissible and went first`,
        severity: 'warning',
        turn: state.meta?.turn ?? 0,
    }]);
    return true;
}

// PERMITTED CREATION ENTRY POINT — pre-planned and player-queued operations only.
// All CorpsOperation objects must be built via buildCorpsOperation() in corps_operation_helpers.ts.
/**
 * Inject a queued operation by name for a corps.
 * Called when a corps completes an operation and has queued_operations.
 */
export function injectQueuedOperation(
    state: GameState,
    corpsId: string,
    adjacency?: Map<Osid, Osid[]>,
    /** Internal: the one retry after a PK5 head skip may not skip again. */
    allowHeadSkip = true,
    /** Internal: an outside-queue hold (`outside_authored_queue`) is injected without the authored slot. */
    ignoreAuthoredSlot = false,
): boolean {
    const observe = isReasonCodeTopicEnabled('preplanned_eligibility');
    const cmd = state.military.corps_command?.[corpsId];
    const observedOperationName = observe ? cmd?.queued_operations?.[0] ?? null : null;
    const turn = state.meta?.turn ?? 0;
    const invocationKey = observe ? `queued_injection:${turn}:${corpsId}:${observedOperationName ?? 'NO_OPERATION'}` : '';
    if (observe) emitPreplannedEligibilityRecord({
        kind: 'caller_start', caller: 'queued_injection', linkage: 'contiguous_unsequenced',
        invocation_key: invocationKey, turn, operation_name: observedOperationName, corps_id: corpsId,
    });
    // Queued pre-planned ops are sequential in slot 0.
    // Bot AI ops in other slots do NOT block queue injection.
    if (!cmd) {
        if (observe) emitPreplannedEligibilityRecord({ kind: 'caller_terminal', caller: 'queued_injection', linkage: 'contiguous_unsequenced', invocation_key: invocationKey, turn, operation_name: observedOperationName, corps_id: corpsId, actual_exit: 'command_missing', build_reached: false, ordinary_return: false });
        return false;
    }
    // October 1995 general ceasefire (council fix 3): the queue is held, not consumed, so the
    // queued operation resumes if the war reopens after a declined Dayton.
    if (isCorpsBoundByOct1995Ceasefire(state, corpsId)) {
        return false;
    }
    // Engine Invariants §14.10c (override ruling Q5): the queue is held, not consumed, while
    // the President's explicit hold forbids new plans. Inert without a hold.
    if (corpsHoldForbidsNewPlans(state, corpsId, turn)) {
        return false;
    }
    if (!ignoreAuthoredSlot && !isAuthoredQueueSlotAvailable(cmd, corpsId)) {
        if (observe) emitPreplannedEligibilityRecord({ kind: 'caller_terminal', caller: 'queued_injection', linkage: 'contiguous_unsequenced', invocation_key: invocationKey, turn, operation_name: observedOperationName, corps_id: corpsId, actual_exit: 'slot_unavailable', build_reached: false, ordinary_return: false });
        return false;
    }
    if (!cmd.queued_operations?.length) {
        if (observe) emitPreplannedEligibilityRecord({ kind: 'caller_terminal', caller: 'queued_injection', linkage: 'contiguous_unsequenced', invocation_key: invocationKey, turn, operation_name: null, corps_id: corpsId, actual_exit: 'queue_empty', build_reached: false, ordinary_return: false });
        return false;
    }

    const opName = cmd.queued_operations[0]!;

    const def = ALL_PRE_PLANNED.find(d => d.name === opName && d.corps === corpsId);
    if (!def) {
        // Unknown op — remove from queue and skip
        cmd.queued_operations.shift();
        if (cmd.queued_operations.length === 0) delete cmd.queued_operations;
        if (observe) emitPreplannedEligibilityRecord({ kind: 'caller_terminal', caller: 'queued_injection', linkage: 'contiguous_unsequenced', invocation_key: invocationKey, turn, operation_name: opName, corps_id: corpsId, actual_exit: 'definition_missing', build_reached: false, ordinary_return: false });
        return false;
    }

    if (prePlannedOperationAlreadyResolved(state, def)) {
        cmd.queued_operations.shift();
        if (cmd.queued_operations.length === 0) delete cmd.queued_operations;
        if (observe) emitPreplannedEligibilityRecord({ kind: 'caller_terminal', caller: 'queued_injection', linkage: 'contiguous_unsequenced', invocation_key: invocationKey, turn, operation_name: opName, corps_id: corpsId, actual_exit: 'already_resolved', build_reached: false, ordinary_return: false });
        return false;
    }

    // Check available_from gating
    if (def.available_from != null && turn < def.available_from) {
        if (observe) emitPreplannedEligibilityRecord({ kind: 'caller_terminal', caller: 'queued_injection', linkage: 'contiguous_unsequenced', invocation_key: invocationKey, turn, operation_name: opName, corps_id: corpsId, actual_exit: 'not_available', build_reached: false, ordinary_return: false });
        return false;
    }

    // A probe/feint cannot capture its target. Defer the canonical queued
    // operation until that transient work closes instead of permanently
    // deleting the shared objective from the historical plan.
    if (hasNonCapturingObjectiveOverlap(def, cmd)) {
        if (observe) emitPreplannedEligibilityRecord({ kind: 'caller_terminal', caller: 'queued_injection', linkage: 'contiguous_unsequenced', invocation_key: invocationKey, turn, operation_name: opName, corps_id: corpsId, actual_exit: 'noncapturing_objective_overlap', build_reached: false, ordinary_return: false });
        return false;
    }

    const effectiveDef = omitObjectivesClaimedByActiveOperations(def, cmd);
    if (effectiveDef.axes.length === 0) {
        if (observe) emitPreplannedEligibilityRecord({ kind: 'caller_terminal', caller: 'queued_injection', linkage: 'contiguous_unsequenced', invocation_key: invocationKey, turn, operation_name: opName, corps_id: corpsId, actual_exit: 'all_axes_claimed', build_reached: false, ordinary_return: false });
        return false;
    }

    const authorization = ensureHistoricalOperationAuthorizationReview(state, {
        kind: 'preplanned',
        faction: effectiveDef.faction,
        corpsId,
        operationName: effectiveDef.name,
    });
    if (authorization === 'pending') {
        if (observe) emitPreplannedEligibilityRecord({ kind: 'caller_terminal', caller: 'queued_injection', linkage: 'contiguous_unsequenced', invocation_key: invocationKey, turn, operation_name: opName, corps_id: corpsId, actual_exit: 'authorization_pending', build_reached: false, ordinary_return: false });
        return false;
    }
    if (authorization === 'declined') {
        cmd.queued_operations.shift();
        if (cmd.queued_operations.length === 0) delete cmd.queued_operations;
        if (observe) emitPreplannedEligibilityRecord({ kind: 'caller_terminal', caller: 'queued_injection', linkage: 'contiguous_unsequenced', invocation_key: invocationKey, turn, operation_name: opName, corps_id: corpsId, actual_exit: 'authorization_declined', build_reached: false, ordinary_return: false });
        return false;
    }

    // Skip if all objectives already achieved (faction-controlled) — op is moot.
    // Without this, the queue entry blocks sector offensives forever.
    const allObjectives = effectiveDef.axes.flatMap(a => a.objectives);
    const allAchieved = allPrePlannedObjectivesOwnedByFaction(state, effectiveDef);
    if (allAchieved) {
        collectOpInjectionWarnings(state, [{
            op_name: effectiveDef.name,
            check: 'all_objectives_owned',
            detail: `Queued operation skipped because all ${allObjectives.length} objective(s) are already controlled by ${effectiveDef.faction}`,
            severity: 'warning',
            turn,
        }]);
        recordPrePlannedSatisfiedByStart(state, def);
        cmd.queued_operations.shift();
        if (cmd.queued_operations.length === 0) delete cmd.queued_operations;
        if (observe) emitPreplannedEligibilityRecord({ kind: 'caller_terminal', caller: 'queued_injection', linkage: 'contiguous_unsequenced', invocation_key: invocationKey, turn, operation_name: opName, corps_id: corpsId, actual_exit: 'objectives_already_owned', build_reached: false, ordinary_return: false });
        return false;
    }

    // Validate before building
    const queueWarnings = validateOpAtInjection(effectiveDef, state, undefined, cmd);
    collectOpInjectionWarnings(state, queueWarnings);
    if (hasBlockingOpInjectionWarnings(queueWarnings)) {
        if (observe) emitPreplannedEligibilityRecord({ kind: 'caller_terminal', caller: 'queued_injection', linkage: 'contiguous_unsequenced', invocation_key: invocationKey, turn, operation_name: opName, corps_id: corpsId, actual_exit: 'blocking_warning', build_reached: false, ordinary_return: false });
        return false;
    }

    // Build axes — brigades may not exist yet; keep queue entry for retry
    const result = buildAxesFromDef(effectiveDef, state, adjacency, observe ? {
        caller: 'queued_injection', invocation_key: invocationKey, linkage: 'contiguous_unsequenced',
    } : undefined);
    if (!result) {
        if (observe) emitPreplannedEligibilityRecord({ kind: 'caller_terminal', caller: 'queued_injection', linkage: 'contiguous_unsequenced', invocation_key: invocationKey, turn, operation_name: opName, corps_id: corpsId, actual_exit: 'build_returned_null', build_reached: true, build_returned: false, ordinary_return: false });
        return allowHeadSkip && tryQueueHeadSkip(state, cmd, corpsId, def, 'no axis could be built', adjacency);
    }
    const minimumViableParticipants = effectiveDef.minimum_viable_participants ?? MIN_OPERATION_PARTICIPANTS;
    if (result.viableParticipating < minimumViableParticipants) {
        collectOpInjectionWarnings(state, [{
            op_name: effectiveDef.name,
            check: 'participants_below_attack_floor',
            detail: `Queued operation has ${result.viableParticipating} viable participant(s); ${minimumViableParticipants} required`,
            severity: 'warning',
            turn,
        }]);
        if (observe) emitPreplannedEligibilityRecord({ kind: 'caller_terminal', caller: 'queued_injection', linkage: 'contiguous_unsequenced', invocation_key: invocationKey, turn, operation_name: opName, corps_id: corpsId, actual_exit: 'viable_floor', build_reached: true, build_returned: true, admitted: false, viable_participating: result.viableParticipating, ordinary_return: false });
        return allowHeadSkip && tryQueueHeadSkip(
            state, cmd, corpsId, def,
            `${result.viableParticipating} viable participant(s), ${minimumViableParticipants} required`, adjacency,
        );
    }

    deployPrePlannedEliteLoans(state, result.eliteLoans, effectiveDef, turn, adjacency);

    // A queued historical operation outranks only tagged bot routing. Clear
    // the consumed transit after every injection gate has passed; player and
    // other engine-owned movement is untagged and was excluded above.
    for (const brigadeId of [...new Set(result.reclaimedBotTransit)].sort(strictCompare)) {
        delete state.military.brigade_movement_state?.[brigadeId];
        delete state.military.brigade_movement_orders?.[brigadeId];
    }

    // Success — consume queue entry
    cmd.queued_operations.shift();
    if (cmd.queued_operations.length === 0) delete cmd.queued_operations;

    const primarySectorId = derivePrimarySectorForBrigades(
        Object.values(state.military.corps_front_sectors ?? {}),
        corpsId,
        result.participating,
        state.military.formations ?? {},
    );
    const operationDef = effectiveDef.planning_duration != null
        ? effectiveDef
        : { ...effectiveDef, planning_duration: computeMultiAxisPlanningDuration(result.axes) };
    const op = buildCorpsOperation(operationDef, result.axes, result.participating, turn, true, primarySectorId);
    cmd.active_operations.push(op);
    assignOperationCommander(state, op, corpsId, effectiveDef.faction);
    cmd.stance = 'offensive';
    if (observe) emitPreplannedEligibilityRecord({
        kind: 'caller_terminal', caller: 'queued_injection', linkage: 'contiguous_unsequenced',
        invocation_key: invocationKey, turn, operation_name: opName, corps_id: corpsId,
        actual_exit: 'admitted', build_reached: true, build_returned: true, admitted: true,
        ordinary_return: true,
        stored_operation: { name: op.name, started_turn: op.started_turn, phase: op.phase },
    });
    return true;
}

/**
 * Inject the plans flagged `outside_authored_queue` on their own dates (calib2 apr1994, §205.4).
 * A flagged hold is never written to `queued_operations` and does not wait for the authored slot;
 * it runs every queued-injection gate (ceasefire, President's hold, authorization, objectives,
 * validation, roster floor) through `injectQueuedOperation` as a one-off head, and the corps'
 * authored queue is restored exactly afterwards. Catalog order, so the pass is deterministic.
 */
export function injectOutsideAuthoredQueueHolds(
    state: GameState,
    adjacency?: Map<Osid, Osid[]>,
): void {
    if (OUTSIDE_AUTHORED_QUEUE_KEYS.size === 0) return;
    const turn = state.meta?.turn ?? 0;
    for (const def of ALL_PRE_PLANNED) {
        if (def.outside_authored_queue !== true) continue;
        if (turn < (def.enqueue_from ?? def.available_from ?? 0)) continue;
        if (def.stand_down_from != null && turn >= def.stand_down_from) continue;
        const cmd = state.military.corps_command?.[def.corps];
        if (!cmd) continue;
        if (cmd.active_operations.some((op) => op.name === def.name)) continue;
        if (prePlannedOperationAlreadyResolved(state, def)) continue;
        const authoredQueue = cmd.queued_operations ? [...cmd.queued_operations] : undefined;
        cmd.queued_operations = [def.name, ...(authoredQueue ?? [])];
        injectQueuedOperation(state, def.corps, adjacency, false, true);
        if (authoredQueue) cmd.queued_operations = authoredQueue;
        else delete cmd.queued_operations;
    }
}

/**
 * Admit a later-authored formation that materializes at its pre-planned assembly
 * area while the operation is still active.
 *
 * Initial injection cannot roster a mandatory brigade that does not exist yet or
 * is still marching to the assembly OSID. The authored identity is nevertheless
 * part of the plan, so once recruitment creates it or its transit completes at the
 * exact staging OSID the operation—not generic routing—owns it.
 *
 * The window stays open through execution as well as planning, because a brigade
 * can reach its authored assembly OSID on the operation's first attack turn (the
 * t28→t29 Donji Vakuf window): the plan then still holds authored ownership of that
 * brigade and must claim it before a generic operation does. Recovery and completion
 * close the window; execution is the only later phase and every other gate below
 * (exact authored staging OSID, no competing commitment) still binds. The member's
 * corps is not a gate: an authored member from another corps is admitted at the
 * staging cell, as initial injection admits it (CROSS-CORPS-ROSTER, rulings §240).
 */
export function admitAuthoredPrePlannedReinforcements(state: GameState): number {
    const formations = state.military.formations ?? {};
    const commands = state.military.corps_command ?? {};
    let admitted = 0;

    for (const corpsId of Object.keys(commands).sort(strictCompare)) {
        // October 1995 general ceasefire (council fix 3): no reinforcement or elite loan is
        // sent to an offensive while the ceasefire binds the corps.
        if (isCorpsBoundByOct1995Ceasefire(state, corpsId)) continue;
        const operations = [...(commands[corpsId]?.active_operations ?? [])]
            .sort((a, b) => strictCompare(a.name, b.name) || a.started_turn - b.started_turn);
        for (const operation of operations) {
            if (!operation.is_pre_planned) continue;
            // Authored assembly stays open through execution: a mandated brigade can
            // arrive at its exact assembly OSID on the operation's first attack turn,
            // after the op has begun executing. Recovery/completion end the window.
            if (operation.phase !== 'planning' && operation.phase !== 'execution') continue;
            const def = ALL_PRE_PLANNED.find(candidate => (
                candidate.corps === corpsId && candidate.name === operation.name
            ));
            if (!def) continue;

            const committedElsewhere = new Set<FormationId>();
            for (const otherCorpsId of Object.keys(commands).sort(strictCompare)) {
                for (const otherOperation of commands[otherCorpsId]?.active_operations ?? []) {
                    if (otherOperation === operation) continue;
                    for (const brigadeId of otherOperation.participating_brigades ?? []) {
                        committedElsewhere.add(brigadeId);
                    }
                }
            }

            for (const axisDef of def.axes) {
                const operationAxis = operation.axes?.find(axis => axis.axis_id === axisDef.axis_id);
                if (!operationAxis) continue;
                const stagingOsid = axisDef.staging_osid ?? def.staging_osid;
                for (const authoredId of axisDef.brigades) {
                    const resolved = resolveOperationFormation(formations, authoredId);
                    const brigadeId = resolved.formation_id;
                    const formation = resolved.formation;
                    if (!brigadeId || !formation) continue;
                    if (operation.participating_brigades.includes(brigadeId)) continue;
                    if (committedElsewhere.has(brigadeId)) continue;
                    if (!isEligibleOperationFormation(formation)) continue;
                    if ((formation.disrupted_turns ?? 0) > 0) continue;
                    if (formation.location_osid !== stagingOsid) continue;

                    const isArmyHqElite = isSectorAssignmentExemptCorpsId(formation.corps_id)
                        && formation.elite_loan_state != null;
                    // CROSS-CORPS-ROSTER (rulings §240): an authored member from another
                    // corps that reaches the exact staging cell is admitted like a home
                    // brigade. Initial injection never checked the corps; this check alone
                    // left it outside the plan, where its home corps took it back.
                    if (isArmyHqElite) {
                        if (formation.elite_loan_state?.on_loan) continue;
                        if (!isEliteAvailableForLoan(formation, state.meta.turn)) continue;
                        deployEliteLoan(
                            state,
                            brigadeId,
                            corpsId,
                            'offensive_support',
                            0,
                            state.meta.turn,
                            {
                                purpose: 'offensive',
                                why_needed: `Late assembly: ${brigadeId} assigned to ${operation.name}`,
                                how_to_use: `Assault reserve on main axis of ${operation.name}`,
                            },
                            `Late pre-planned elite loan for ${operation.name}`,
                            'army_ai',
                        );
                    }

                    const strengthBeforeAdmission = operation.initial_strength
                        ?? operation.participating_brigades.reduce(
                            (sum, id) => sum + (formations[id]?.personnel ?? 0),
                            0,
                        );
                    operation.participating_brigades.push(brigadeId);
                    operation.participating_brigades.sort(strictCompare);
                    operationAxis.assigned_brigades.push(brigadeId);
                    operationAxis.assigned_brigades.sort(strictCompare);
                    operationAxis.support_brigades = operationAxis.assigned_brigades
                        .filter(id => id !== operationAxis.main_brigade)
                        .sort(strictCompare);
                    operation.initial_strength = strengthBeforeAdmission + (formation.personnel ?? 0);
                    admitted += 1;
                }
            }
        }
    }

    return admitted;
}

/**
 * Return the assembly OSID owned by a live authored plan for a formation that
 * has not materialized yet. Recruitment uses this before generic home placement
 * so a named mandatory brigade joins the operation that is already waiting for
 * it instead of appearing on a transiently held home OSID elsewhere.
 */
export function getActiveAuthoredAssemblyOsid(
    state: Pick<GameState, 'military'>,
    corpsId: string,
    brigadeId: FormationId,
): string | undefined {
    const operations = [...(state.military.corps_command?.[corpsId]?.active_operations ?? [])]
        .filter(operation => operation.is_pre_planned === true && operation.phase === 'planning')
        .sort((a, b) => strictCompare(a.name, b.name) || a.started_turn - b.started_turn);

    for (const operation of operations) {
        const def = ALL_PRE_PLANNED.find(candidate => (
            candidate.corps === corpsId && candidate.name === operation.name
        ));
        if (!def) continue;
        const axes = [...def.axes].sort((a, b) => strictCompare(a.axis_id, b.axis_id));
        for (const axis of axes) {
            if (!axis.brigades.includes(brigadeId)) continue;
            return axis.staging_osid ?? def.staging_osid;
        }
    }

    // A head-of-queue historical plan also owns its authored assembly area.
    // This lets mandatory formations materialize where the waiting operation
    // needs them instead of at a transiently controlled home OSID. Only the
    // head entry is eligible because queued operations execute sequentially.
    const queuedName = state.military.corps_command?.[corpsId]?.queued_operations?.[0];
    if (queuedName) {
        const def = ALL_PRE_PLANNED.find(candidate => (
            candidate.corps === corpsId && candidate.name === queuedName
        ));
        if (def) {
            const axes = [...def.axes].sort((a, b) => strictCompare(a.axis_id, b.axis_id));
            for (const axis of axes) {
                if (!axis.brigades.includes(brigadeId)) continue;
                return axis.staging_osid ?? def.staging_osid;
            }
        }
    }
    return undefined;
}

export const _ALL_PRE_PLANNED = ALL_PRE_PLANNED;

/** Catalog-derived (corps, name) keys of plans flagged `forecast_uses_execution_mult` (§258). */
const FORECAST_EXECUTION_MULT_KEYS: ReadonlySet<string> = new Set(
    ALL_PRE_PLANNED
        .filter((def) => def.forecast_uses_execution_mult === true)
        .map((def) => `${def.corps}\u0000${def.name}`),
);

/**
 * True when the authored plan for this live operation opts its readiness forecast into its
 * execution multiplier (§258). Catalog lookup only; nothing is read from or written to state.
 */
export function isForecastExecutionMultOperation(
    corpsId: string,
    operation: Pick<CorpsOperation, 'name' | 'is_pre_planned'>,
): boolean {
    if (operation.is_pre_planned !== true) return false;
    return FORECAST_EXECUTION_MULT_KEYS.has(`${corpsId}\u0000${operation.name}`);
}

/**
 * Formation identities owned by queued historical operations.
 *
 * A deferred operation can wait for a later mandatory formation to appear.
 * During that wait, generic routing must not remove already-present named
 * participants from the local assembly area.
 */
export function getQueuedPrePlannedBrigadeIds(state: Pick<GameState, 'military'>): Set<FormationId> {
    const reserved = new Set<FormationId>();
    const corpsCommand = state.military.corps_command ?? {};
    for (const corpsId of Object.keys(corpsCommand).sort(strictCompare)) {
        const queuedNames = corpsCommand[corpsId]?.queued_operations ?? [];
        for (const operationName of queuedNames) {
            const def = ALL_PRE_PLANNED.find(candidate => (
                candidate.corps === corpsId && candidate.name === operationName
            ));
            if (!def) continue;
            for (const axis of def.axes) {
                for (const brigadeId of axis.brigades) reserved.add(brigadeId);
            }
        }
    }
    return reserved;
}

/**
 * Formation identities owned by each corps' next queued historical operation
 * once that operation is due for preparation.
 *
 * Command selection must not consume the roster of the plan that can inject now:
 * a due-but-deferred head keeps its formations excluded from new
 * commander-generated operations, and active-operation ownership is handled
 * separately by the caller.
 *
 * The exclusion is bounded by the plan's own timing. `available_from` is the
 * earliest preparation/injection point, not an attack deadline, so a queue head
 * whose `available_from` is still in the future is not preparing and must not
 * freeze its roster merely because it is first in line. Reserving the whole
 * future roster is what held sixteen ARBiH 3rd Corps brigades out of the
 * commander's hands from t14 to t60 while the Central Bosnia Counteroffensive
 * waited its turn. No lookahead constant is introduced: the plan's own
 * `available_from` is the bound, and missing timing defaults to due (0), matching
 * `getReservedPrePlannedBrigadeIds`.
 *
 * Commander probe, local-occupation and (since RF-L3d, 2026-11-15) plan selection
 * need this narrower reservation than the full-queue helper above: protect the
 * plan that can inject next without freezing formations authored only for later
 * campaigns.
 */
export function getHeadQueuedPrePlannedBrigadeIds(
    state: {
        readonly meta: { readonly turn: number };
        readonly military: { readonly corps_command?: Record<string, { readonly queued_operations?: readonly string[] } | undefined> };
    },
): Set<FormationId> {
    const currentTurn = state.meta?.turn ?? 0;
    const reserved = new Set<FormationId>();
    // Partial state snapshots (unit briefings) may carry no military block: nothing is held.
    const corpsCommand = state.military?.corps_command ?? {};
    for (const corpsId of Object.keys(corpsCommand).sort(strictCompare)) {
        const operationName = corpsCommand[corpsId]?.queued_operations?.[0];
        if (!operationName) continue;
        const def = ALL_PRE_PLANNED.find(candidate => (
            candidate.corps === corpsId && candidate.name === operationName
        ));
        if (!def) continue;
        if ((def.enqueue_from ?? def.available_from ?? 0) > currentTurn) continue;
        for (const axis of def.axes) {
            for (const brigadeId of axis.brigades) reserved.add(brigadeId);
        }
    }
    // COMMANDER-OQ-RESERVATION (§610; default ON since §612): an outside-queue op is never the queue head,
    // so its §453 roster is added here for its own dated window.
    if (isCommanderOutsideQueueReservationEnabled()) {
        for (const brigadeId of getOutsideQueueCommanderReservedBrigadeIds(state as GameState)) {
            reserved.add(brigadeId);
        }
    }
    return reserved;
}

/**
 * COMMANDER-OQ-RESERVATION (ruling §610): the roster an `outside_authored_queue` definition holds
 * out of commander plans and probes. The window is lo <= turn < hi:
 *  - lo = min(prestage_from, enqueue_from); a definition with neither holds nothing (never t0);
 *  - hi = available_from, or enqueue_from when it has none (the turn the hold can inject);
 *  - and it closes early at stand_down_from, once the op is live (its participants are the live
 *    op's), when the op is resolved, or when its authorization was declined.
 * Authored ids are held together with the id they resolve to. Faction-blind, like the queue-head
 * set it feeds. Read-only. Deterministic: definitions in authored order; the Set is membership only.
 * Partial snapshots (unit briefings) with no military block hold nothing.
 */
export function getOutsideQueueCommanderReservedBrigadeIds(state: GameState): Set<FormationId> {
    const reserved = new Set<FormationId>();
    const military = state.military;
    if (!military) return reserved;
    const turn = state.meta?.turn ?? 0;
    const formations = military.formations ?? {};
    for (const def of ALL_PRE_PLANNED) {
        if (def.outside_authored_queue !== true) continue;
        const starts = [def.prestage_from, def.enqueue_from].filter((t): t is number => t != null);
        if (starts.length === 0) continue;
        const lo = Math.min(...starts);
        const hi = def.available_from ?? def.enqueue_from;
        if (hi == null || turn < lo || turn >= hi) continue;
        if (def.stand_down_from != null && turn >= def.stand_down_from) continue;
        const command = military.corps_command?.[def.corps];
        if (command?.active_operations?.some((op) => op.name === def.name)) continue;
        if (prePlannedOperationAlreadyResolved(state, def)) continue;
        if (hasDeclinedPrePlannedAuthorization(state, def)) continue;
        for (const axis of def.axes) {
            for (const authoredFormationId of axis.brigades) {
                reserved.add(authoredFormationId);
                const resolvedId = resolveOperationFormation(formations, authoredFormationId).formation_id;
                if (resolvedId) reserved.add(resolvedId);
            }
        }
    }
    return reserved;
}

/** Roster already marshaling for a dated, queued operation. Front repair must
 * leave these formations at their authored staging area until injection. */
export function getQueuedDatedPrestageBrigadeIds(
    state: {
        readonly meta: {
            readonly turn: number;
            readonly player_faction?: FactionId | null;
            readonly autonomy_level?: number;
            readonly headless_scenario_auto_control?: boolean;
        };
        readonly factions?: readonly { readonly id: FactionId }[];
        readonly military: { readonly corps_command?: Record<string, { readonly queued_operations?: readonly string[] } | undefined> };
        readonly political?: PoliticalControllerReadState['political'];
    },
): Set<FormationId> {
    const reserved = new Set<FormationId>();
    // Resolved lazily: only a matched queued head may read meta (callers pass partial states).
    let staffControlled: Set<FactionId> | null = null;
    for (const corpsId of Object.keys(state.military.corps_command ?? {}).sort(strictCompare)) {
        const operationName = state.military.corps_command?.[corpsId]?.queued_operations?.[0];
        if (!operationName) continue;
        const def = ALL_PRE_PLANNED.find((candidate) => candidate.corps === corpsId && candidate.name === operationName);
        if (!def) continue;
        // Explicit enqueue dates take precedence even for player factions; the prestage
        // fallback covers staff-controlled factions, so only a manual player (autonomy 0)
        // is never implicitly reserved. Arrival ownership holds while the head queue waits.
        const reserveFrom = def.enqueue_from ?? def.prestage_from;
        if (reserveFrom == null || state.meta.turn < reserveFrom) continue;
        if (def.enqueue_from == null) {
            staffControlled ??= new Set(selectStaffControlledFactions(state as GameState));
            if (!staffControlled.has(def.faction)) continue;
        }
        for (const axis of def.axes) {
            // PRESTAGE-STAGING-ENEMY-HELD (§205.4, AWWV_PRESTAGE_STAGING_HELD, default ON since §684): the
            // prestage marshals nothing to a staging cell the faction does not hold, so the queued
            // head reserves nothing on that axis. Axes without their own staging cell are unchanged.
            if (axis.staging_osid && prestageAxisStagingNotHeld(state, def, axis.staging_osid)) continue;
            for (const brigadeId of axis.brigades) reserved.add(brigadeId);
        }
    }
    return reserved;
}

/**
 * ADR-0005 v2.2c (issue #40): brigade IDs reserved by pre-planned ops that have NOT yet
 * injected (`available_from > currentTurn`). These brigades are op-critical anchors/participants
 * referenced by hardcoded ID; excluding them from TG donor selection prevents donor consumption
 * from stranding a pre-planned op before it injects — e.g. Op Trnovo at w69, where the flag-on
 * 188w smoke showed `rs_trnovo_brigade` consumed/gone before injection, so the op failed with
 * `not found in formations` → axis_empty. A brigade is reserved only until its op's injection
 * turn; once injected (`available_from <= currentTurn`), the active op owns it and Hard Invariant
 * #1 (one-TG-per-brigade) governs any further TG membership.
 *
 * §455 (the catalog contract): an op dated by `available_from` reserves its whole roster from
 * TURN 0 until that turn, not from its prestage/enqueue turn. A "(Model)" calibration lever dated
 * this way also keeps its brigades out of 1992-93 emergent ops and task groups. New levers are
 * dated by `enqueue_from`/`prestage_from` with no `available_from` (§453), unless a t0
 * reservation is intended and §337-checked from t0.
 */
export function getReservedPrePlannedBrigadeIds(currentTurn: number): Set<FormationId> {
    const reserved = new Set<FormationId>();
    for (const def of ALL_PRE_PLANNED) {
        if ((def.available_from ?? 0) <= currentTurn) continue;
        for (const axis of def.axes) {
            for (const bid of axis.brigades) reserved.add(bid);
        }
    }
    return reserved;
}
