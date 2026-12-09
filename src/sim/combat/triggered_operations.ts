/**
 * Time/condition-triggered VRS operations.
 *
 * These operations appear as offers when conditions are met:
 * - Posavina Corridor: after 1KK completes Op Corridor + EBK is idle (consolidation after Derventa)
 * - Kotor Varos: ~w10
 * - Jajce: ~w24
 * - Cerska-Kamenica: ~w40
 *
 * Bot auto-accepts all offers. Player can accept/decline (future IPC).
 * Declined ops are re-offered every 8 turns, up to 3 times.
 */

import type {
    CorpsOperation,
    FactionId,
    FormationId,
    GameState,
    OperationAxis,
    SettlementId, // LANE-2026-05-02-KRIVAJA: for prestageBrigadesForTriggeredOp brigade_movement_orders writes
    WatchedOperationBlocker,
    WatchedOperationDefenderPowerBreakdown,
    WatchedOperationTraceRow,
} from '../../state/game_state.js';
import { createSingleAxis } from './sector_offensive_axis_helpers.js';
import { getPoliticalControllerOSID } from '../../state/settlement_control.js';
import type { DefenderPowerBreakdown } from './combat_math.js';
import { strictCompare } from '../../state/validateGameState.js';
import { selectStaffControlledFactions } from '../bot/staff_control.js';
import { getFormationCorpsId } from './corps_sector_partition.js';
import { isSectorAssignmentExemptCorpsId } from './corps_front_sectors_constants.js';
import {
    deployEliteLoan,
    isEliteAvailableForLoan,
    retaskEliteLoan,
} from './army_reserve_system.js';
import { assignOperationCommander } from './officer_system.js';
import { isEligibleOperationFormation, MIN_ATTACK_PERSONNEL } from '../../state/formation_constants.js';
import {
    validateOpAtInjection,
    collectOpInjectionWarnings,
    hasBlockingOpInjectionWarnings,
} from './operation_validation.js';
import type { ValidatableOpDef } from './operation_validation.js';
import {
    buildCorpsOperation,
    derivePrimarySectorForBrigades,
    hasActiveOperation,
    hasAvailableSlot,
    hasAvailableSlotIgnoringRecovery,
} from './corps_operation_helpers.js';
import { ensureHistoricalOperationAuthorizationReview, peekHistoricalOperationAuthorizationStatus } from './historical_operation_authorization.js';
import { evaluateLaunchFeasibility, type LaunchDefenceEstimator, type LaunchFeasibilityResult } from './sector_offensive_launch_helpers.js';
import { estimateSectorDefensePower } from './operation_preparation.js';
// ADR-0005 v3.0 Army HQ Operations: faction-wide cross-corps offensives, frequency-gated.
import {
    ENABLE_TG_ARMY_HQ_OPS,
    MAX_ARMY_HQ_OPS_PER_FACTION_PER_YEAR,
    ARMY_HQ_OP_COOLDOWN_TURNS,
    getAnchorBrigade,
} from './tactical_group_config.js';
import type { ArmyHqOpId, ArmyHqOperation } from '../../state/game_state.js';
import { resolveOperationFormation } from './operation_formation_resolver.js';
import { isOperationObjectiveHostile } from './operation_objective_hostility.js';
import { isFactionBoundByOct1995Ceasefire } from './oct1995_ceasefire.js';
import { corpsHoldForbidsNewPlans } from './stance_matter_holds.js';

const MIN_OPERATION_PARTICIPANTS = 2;


// ═══════════════════════════════════════════════════════════════════════════
// Types
// ═══════════════════════════════════════════════════════════════════════════

interface TriggeredAxisDef {
    axis_id: string;
    name: string;
    corps: string; // which corps provides the brigades for this axis
    brigades: FormationId[];
    objectives: string[];
    staging_osid?: string;
    /** Physical approach assembly required before this axis may launch. */
    minimum_staged_brigades?: number;
    /** Physical assault group required before each successive objective attack. */
    minimum_forward_brigades?: number;
}

interface TriggeredOpDef {
    name: string;
    /** Faction that owns this operation. Used for objective filtering and validation. */
    faction: FactionId;
    /** Primary corps that "owns" the operation. For joint ops, axes may have different corps. */
    primary_corps: string;
    axes: TriggeredAxisDef[];
    staging_osid: string;
    /** Trigger condition check. */
    trigger: (state: GameState, turn: number) => boolean;
    /** Planning duration in turns. */
    planning_duration: number;
    /** Bot-only advance staging turn for explicitly rostered Army-HQ elites. */
    prestage_from?: number;
    /** Override minimum attack outcome for brigades in this operation. */
    min_attack_outcome?: CorpsOperation['min_attack_outcome'];
    /** Operation-specific striking-power concentration during execution. */
    execution_attack_power_mult?: number;
    /** Hold launch until every live authored axis can open its attack. */
    require_all_axes_ready?: boolean;
    /** ADR-0005 v3.0: when set, this triggered op is an Army HQ operation marker
     *  (faction-wide cross-corps donor pool, doubled cohesion bleed, frequency-capped).
     *  Marker slug (e.g. "krivaja_95"); the full ArmyHqOpId
     *  ("ahq:<faction>:<scenario_year>:<slug>") is composed at injection. Injected by the
     *  `inject-army-hq-operations` war-phase step (gated by ENABLE_TG_ARMY_HQ_OPS). */
    army_hq_op_id?: string;
    /** ADR-0005 v3.0: true for defs that exist ONLY for the Army HQ path (net-new ops like
     *  Vozuća-94 / Lukavac-93). These must NEVER fire via the legacy triggered path — flag-on
     *  they inject via the AHQ step; flag-off they stay fully inert (the AHQ step early-returns).
     *  PROMOTED pre-existing defs (Krivaja-95) leave this UNSET so they keep their legacy
     *  flag-off behavior (188w byte-identity) and only move to the AHQ path when the flag is on. */
    army_hq_only?: boolean;
}

// ═══════════════════════════════════════════════════════════════════════════
// Trigger helpers
// ═══════════════════════════════════════════════════════════════════════════

function corpsOpFinished(state: GameState, corpsId: string): boolean {
    const cmd = state.military.corps_command?.[corpsId];
    if (!cmd) return false;
    // Finished = no active op AND no queued ops remaining
    return !hasActiveOperation(cmd) && (!cmd.queued_operations || cmd.queued_operations.length === 0);
}

function activeCorpsBrigadeCount(state: GameState, corpsId: string): number {
    return Object.values(state.military.formations ?? {}).filter((formation) =>
        formation.corps_id === corpsId
        && formation.status === 'active'
        && ((formation.kind ?? 'brigade') === 'brigade' || formation.kind === 'hv_phantom')
    ).length;
}

/** Check whether a corps has completed a specific operation (by name) in the AAR history. */
function corpsCompletedOp(state: GameState, corpsId: string, opName: string): boolean {
    const history = state.operation_history;
    if (history?.some(aar => aar.corps_id === corpsId && aar.operation_name === opName)) return true;
    return (state.military.preplanned_operations_satisfied_by_start ?? []).some((entry) =>
        entry.corps_id === corpsId && entry.operation_name === opName
    );
}

function hasEnemyObjective(
    state: GameState,
    faction: FactionId,
    objectives: readonly string[],
): boolean {
    return objectives.some((osid) => {
        const controller = getPoliticalControllerOSID(state, osid, undefined);
        return isOperationObjectiveHostile(state, faction, controller);
    });
}

function opStillHasEnemyObjectives(state: GameState, def: TriggeredOpDef): boolean {
    return def.axes.some((axis) => hasEnemyObjective(state, def.faction, axis.objectives));
}

function eventReceiptFired(state: GameState, eventId: string): boolean {
    const military = state.military ?? {};
    const fired = military.fired_event_ids;
    if (Array.isArray(fired) && fired.includes(eventId)) return true;
    if ((military.event_fire_counts?.[eventId] ?? 0) > 0) return true;
    return military.event_last_fired_turn?.[eventId] != null;
}

function srebrenicaFallReceiptFired(state: GameState): boolean {
    return eventReceiptFired(state, 'srebrenica_falls_1995');
}

function zepaFallReceiptFired(state: GameState): boolean {
    return eventReceiptFired(state, 'zepa_falls_1995');
}

// ═══════════════════════════════════════════════════════════════════════════
// Definitions
// ═══════════════════════════════════════════════════════════════════════════

const TRIGGERED_OPS_RAW: TriggeredOpDef[] = [
    {
        // calib2 s11 (§206.2, §208.4, §211b): Obadi starts RS and is painted RBiH for
        // January 1993. Before the standing paramilitary order bound bots it fell to an
        // RBiH t1 sweep (ruled an engine artefact); the owner ruled it is taken by an
        // ordinary 1992 operation. The five Srebrenica brigades (lineage proxies for the
        // Osmače/Sućeska TOs) sit idle beside it once the Link-Up and Korak end (~t24);
        // date UNVERIFIED. Two axes, one per cell the brigades settle on, so each is
        // admitted at its own staging cell. Contingent: fires only while Obadi is
        // hostile; no control write; the outcome is the resolver's.
        // calib-oct95j O1 (§335): calibration assumption (owner directive 2026-11-05), not a sourced roster. Without it the RS task group defends Obadi
        // from Bratunac under the per-attacker cap and the light enclave brigades lose at
        // 0.36-0.54. §206.2/§208.4/§211b ask for an ordinary operation through the resolver
        // (no paramilitaries ignoring the standing order, no control write); they do not
        // forbid an authored execution quality, so this op carries one (cf. Cerska-Kamenica).
        name: 'Srebrenica Obadi Clearing',
        faction: 'RBiH',
        primary_corps: 'arbih_2nd_corps',
        staging_osid: 'op:srebrenica:ljeskovik_2',
        planning_duration: 3,
        min_attack_outcome: 'repulsed',
        execution_attack_power_mult: 2.8,
        trigger: (state, turn) => turn >= 26 && hasEnemyObjective(state, 'RBiH', [
            'op:srebrenica:obadi',
        ]),
        axes: [
            {
                axis_id: 'obadi_from_ljeskovik',
                name: 'Obadi from Ljeskovik',
                corps: 'arbih_2nd_corps',
                brigades: [
                    'arbih_283rd_east_bosnian_light' as FormationId,
                    'arbih_284th_east_bosnian_light' as FormationId,
                    'arbih_281st_east_bosnian_light' as FormationId,
                ],
                objectives: ['op:srebrenica:obadi'],
                // RBiH from t0; adjacent to Obadi (283rd/284th settle here t26; 281st 2 hops).
                staging_osid: 'op:srebrenica:ljeskovik_2',
            },
            {
                axis_id: 'obadi_from_potocari',
                name: 'Obadi from Potočari',
                corps: 'arbih_2nd_corps',
                brigades: [
                    'arbih_282nd_east_bosnian_light' as FormationId,
                    'arbih_280th_east_bosnian_light' as FormationId,
                ],
                objectives: ['op:srebrenica:obadi'],
                // RBiH from t0; adjacent to Obadi (282nd settles here; 280th 1 hop at Milačevići).
                staging_osid: 'op:srebrenica:donji_potocari_2',
            },
        ],
    },
    {
        // calib2 s8 (§208-§210): Operation Srbobran. The SJB took the town of Donji Vakuf on
        // 17 April 1992 and Korenići on 21 May; "the 19th Infantry Brigade of the VRS and Serb
        // police ... took control of the territory of Donji Vakuf" (ICTY Stanišić & Župljanin TJ
        // Vol I §238, §242; Krajišnik TJ §438-9; BB2 p.330 "the 19th at Donji Vakuf"). The sim
        // starts both cells RBiH (initial control is never overridden), so the local organic
        // brigades take them by an ordinary operation. Neither brigade is on another 1KK roster.
        // Contingent: fires only while an objective is hostile; the outcome is the resolver's.
        name: 'Operation Srbobran',
        faction: 'RS',
        primary_corps: 'vrs_1st_krajina',
        staging_osid: 'op:donji_vakuf:komar_2',
        planning_duration: 2,
        min_attack_outcome: 'repulsed',
        trigger: (state, turn) => turn >= 2 && hasEnemyObjective(state, 'RS', [
            'op:donji_vakuf:donji_vakuf_2',
            'op:donji_vakuf:korenici',
        ]),
        axes: [
            {
                axis_id: 'srbobran_town',
                name: 'Donji Vakuf Town',
                corps: 'vrs_1st_krajina',
                brigades: [
                    'rs_19th_krajina_light_infantry' as FormationId,
                    'rs_31st_light_infantry' as FormationId,
                ],
                objectives: [
                    'op:donji_vakuf:donji_vakuf_2',
                    'op:donji_vakuf:korenici',
                ],
                // RS from t0; adjacent to the town and Korenići.
                staging_osid: 'op:donji_vakuf:komar_2',
            },
        ],
    },
    {
        // Operation Posavina Corridor — 1KK contracts the surviving HVO Orašje
        // bridgehead without overrunning its two-cell core (~w31+; BB1 pp.182-184).
        // The painted Jan-1993 perimeter is the operational-cell authority here:
        // Domaljevac and Oštra Luka aggregate Serb-held settlements beyond the compact
        // Donja Mahala–Orašje core. Named HVO positions in those localities do not imply
        // control of their entire aggregate OSIDs.
        name: 'Operation Posavina Corridor',
        faction: 'RS',
        primary_corps: 'vrs_1st_krajina',
        staging_osid: 'op:bosanski_samac:tisina',
        planning_duration: 9,
        min_attack_outcome: 'repulsed',
        trigger: (state, _turn) => {
            // 1KK must have completed Op Corridor
            return corpsCompletedOp(state, 'vrs_1st_krajina', 'Operation Corridor');
        },
        axes: [
            {
                axis_id: 'orasje_pocket',
                name: 'Orašje Pocket',
                corps: 'vrs_1st_krajina',
                brigades: [
                    'rs_27th_derventa_motorized' as FormationId,
                    'rs_1st_trebava_infantry' as FormationId,
                    'rs_1st_vujak_light_infantry' as FormationId,
                    // Corridor veterans retained for the immediate Posavina follow-on.
                    'rs_1st_doboj_light_infantry' as FormationId,
                    'rs_1st_prnjavor_light_infantry' as FormationId,
                ],
                // Tišina is the RS approach. The objectives narrow the inherited
                // municipality-derived frontage while deliberately excluding the
                // Donja Mahala–Orašje enclave core.
                objectives: [
                    'op:bosanski_samac:domaljevac_2',
                    'op:orasje:ostra_luka',
                ],
                staging_osid: 'op:bosanski_samac:tisina',
            },
        ],
    },
    {
        // Herzegovina Consolidation — VRS secures Mostar hills + southern Konjic
        // after Op Višegrad + Op Foča complete. Historical control of the Mostar
        // hills is contested (Mt. Velež changed hands on 16 and 24 June 1992;
        // BB1 printed pp.156–157, BB2 printed pp.360–361) and is under review —
        // see docs/40_reports/20260917_VRANJEVICI_MOSTAR_JANUARY_DIAGNOSIS.md.
        // Glavatičevo: BB2 p.514. Two separate axes with dedicated brigades
        // (no sharing with Op Foča brigades).
        name: 'Operation Herzegovina Consolidation',
        faction: 'RS',
        primary_corps: 'vrs_herzegovina',
        staging_osid: 'op:nevesinje:sopilja',
        // planning_duration=3: rs_nevesinje_brigade (home krekovi_2, 1 hop from sopilja) needs
        // time to disengage from sector duties and march to staging. Previous value of 1 was
        // too tight — the brigade was often still at the front when execution began.
        // rs_bilea_brigade (home bileca_2) needs time to disengage and march into the southern Konjic staging area.
        planning_duration: 3,
        min_attack_outcome: 'repulsed' as const,
        trigger: (state, _turn) => {
            return corpsCompletedOp(state, 'vrs_herzegovina', 'Operation Visegrad')
                && corpsCompletedOp(state, 'vrs_herzegovina', 'Operation Foca')
                && corpsOpFinished(state, 'vrs_herzegovina');
        },
        axes: [
            {
                axis_id: 'mostar_heights',
                name: 'Mostar Heights',
                corps: 'vrs_herzegovina',
                // sopilja is adjacent to vranjevici_2 (RS, march waypoint via osid_control_overrides).
                // vranjevici_2 is adjacent to blagaj_2 (RBiH) and hodbina_2 follows.
                // vranjevici_2 and kruzanj_2 are RS from turn 0 (painted overrides) so they are
                // stripped by buildAxesFromDef; blagaj_2 is the actual first enemy objective.
                // Historical: VRS pushed into the Neretva valley south of Mostar throughout 1992-93.
                brigades: [
                    'rs_nevesinje_brigade' as FormationId,
                ],
                objectives: [
                    'op:mostar:vranjevici_2',   // RS waypoint (sopilja-adjacent); stripped at execution
                    'op:mostar:blagaj_2',        // RBiH — first real target, Neretva valley approach
                    'op:mostar:hodbina_2',       // RBiH — follow-on objective south of Blagaj
                ],
                staging_osid: 'op:nevesinje:hrusta_2',
            },
            {
                axis_id: 'konjic_south',
                name: 'Konjic South',
                corps: 'vrs_herzegovina',
                // bijela_2 (RS, staging) is adjacent to glavaticevo_2 (RS, march waypoint).
                // glavaticevo_2 is adjacent to dzepi_2 (RBiH); dzepi_2 is adjacent to konjic_2 (RBiH).
                // glavaticevo_2 and ljuta are RS from turn 0 so stripped at execution.
                // Historical: VRS Herzegovina maintained pressure on southern Konjic throughout 1992-93.
                brigades: [
                    'rs_bilea_brigade' as FormationId,
                ],
                objectives: [
                    'op:konjic:glavaticevo_2',  // RS waypoint (bijela_2-adjacent); stripped at execution
                    'op:konjic:dzepi_2',         // RBiH — first real target, southern Konjic valley
                    'op:konjic:konjic_2',        // RBiH — follow-on, Konjic town axis
                ],
                staging_osid: 'op:konjic:bijela_2',
            },
        ],
    },
    {
        name: 'Operation Kotor Varos',
        faction: 'RS',
        primary_corps: 'vrs_1st_krajina',
        staging_osid: 'op:kotor_varos:kotor_varos_2',
        planning_duration: 2,
        trigger: (state, turn) => turn >= 10 && hasEnemyObjective(state, 'RS', [
            'op:kotor_varos:kotor_varos_2',
            'op:kotor_varos:vrbanjci_2',
            'op:kotor_varos:prisocka_2',
        ]),
        axes: [
            {
                axis_id: 'kotor_varos_siege',
                name: 'Kotor Varos Siege',
                corps: 'vrs_1st_krajina',
                brigades: [
                    'rs_1st_kotor_varo_light_infantry' as FormationId,
                    'rs_12th_kotorsko_light_infantry' as FormationId,
                    'rs_22nd_krajina_infantry' as FormationId,
                ],
                objectives: [
                    'op:kotor_varos:kotor_varos_2',
                    'op:kotor_varos:vrbanjci_2',
                    'op:kotor_varos:prisocka_2',
                ],
                staging_osid: 'op:kotor_varos:kotor_varos_2',
            },
        ],
    },
    {
        name: 'Operation Cerska-Kamenica',
        faction: 'RS',
        primary_corps: 'vrs_drina',
        staging_osid: 'op:vlasenica:grabovica',
        // Main Staff planning began before the February assault. Keep the
        // operation in preparation while its dispersed elite columns assemble,
        // and do not permit a local unsupported probe to start the offensive.
        planning_duration: 20,
        prestage_from: 28,
        // The Main Staff commitment is allowed to keep occupying ground after
        // costly/locally checked assaults instead of terminating the Kamenica
        // axis after its opening success. Every cell still requires a resolved
        // battle; this is the operation's exploitation threshold, not a flip.
        min_attack_outcome: 'repulsed',
        // BB1 p.220 and BB2 p.415 describe a Main Staff effort built around
        // crack formations and outside armoured/fire support. Preserve that
        // operational concentration as the columns advance beyond staging.
        execution_attack_power_mult: 2.5,
        require_all_axes_ready: true,
        trigger: (_state, turn) => turn >= 40,
        axes: [
            {
                axis_id: 'cerska_pocket',
                name: 'Cerska Pocket',
                corps: 'vrs_drina',
                brigades: [
                    'rs_1st_birac' as FormationId,
                    'rs_1st_milii' as FormationId,
                ],
                // Continue the historical pocket reduction along the live
                // operational graph: Cerska -> Pobudje -> Jezestica. The
                // January ARBiH link-up took the latter two through combat;
                // this February counteroffensive must retake them the same way.
                objectives: [
                    'op:vlasenica:cerska_2',
                    'op:bratunac:pobudje_2',
                    'op:bratunac:jezestica_2',
                ],
                staging_osid: 'op:vlasenica:grabovica',
                minimum_staged_brigades: 2,
            },
            {
                axis_id: 'kamenica',
                name: 'Kamenica',
                corps: 'vrs_drina',
                brigades: [
                    'rs_1st_zvornik' as FormationId,
                    'rs_1st_bratunac' as FormationId,
                    'rs_1st_podrinje' as FormationId,
                    'rs_5th_podrinje' as FormationId,
                    'rs_visegrad_brigade' as FormationId,
                ],
                objectives: [
                    'op:srebrenica:osmace_2',
                    'op:srebrenica:radovcici',
                    'op:srebrenica:sulice_2',
                    'op:srebrenica:obadi',
                ],
                staging_osid: 'op:srebrenica:brezovice_2',
                minimum_staged_brigades: 3,
            },
            {
                axis_id: 'skelani_cutoff',
                name: 'Skelani Cutoff',
                corps: 'vrs_drina',
                brigades: [
                    'rs_1st_guards_motorized' as FormationId,
                    'rs_65th_protection_motorized_regiment' as FormationId,
                ],
                objectives: [
                    'op:vlasenica:sebiocina',
                    'op:vlasenica:pomol_2',
                    'op:srebrenica:luka_2',
                    'op:srebrenica:ljeskovik_2',
                ],
                // BB1 p.220: after the Konjević Polje breakthrough the Main
                // Staff shifted its weight toward Skelani. From RS-held Milići,
                // the graph-valid contraction is Sebiočina -> Pomol -> Luka;
                // each objective still requires its own resolved battle.
                staging_osid: 'op:vlasenica:milici_2',
                minimum_staged_brigades: 2,
                minimum_forward_brigades: 2,
            },
        ],
    },
    // ═════════════════════════════════════════════════════════════════════════
    // Late-1995 historical reversal operation-context rows.
    //
    // Current contract: Srebrenica/Zepa fall receipts are event-owned by
    // `srebrenica_falls_1995` / `zepa_falls_1995`. Krivaja/Stupcanica are
    // chronology/AAR context only and must not become alternate fall-delivery
    // mechanics if the event path misses.
    //
    // Source: docs/40_reports/implemented/20260501_TARGET_AWARE_SCENARIO_HEALTH_BASELINE.md
    // identified four missing scripted ops as the dominant Family-1 (missing
    // scenario content) gap at oct1995. These four operations close those gaps
    // by adding turn-gated triggered ops at week >= 170 (Krivaja-95) through
    // week >= 175 (Sana). They do not affect early-war runs (104w n1588, 156w
    // n1589 hashes preserved by gate ≥ 170).
    //
    // LANE-NIGHTSHIFT-KRIVAJA-95-T168-FLOOR-FIX (2026-05-06): Krivaja-95 +
    // Stupčanica-95 trigger floors enforce the §6 sensitive-history canonical
    // floor of t≥170 (Engine_Invariants_v0_9_0.md §6 + SENSITIVE_HISTORY_
    // DESIGN_GATE.md). Prior threshold of t≥168 was a pre-existing canon
    // violation surfaced by 188w A/B (n1705 + n1707). Sign-off precedent:
    // Stupčanica SHAPE B b03333af; Krivaja Phase 1 bc44ddec. Mechanism is
    // faction-symmetric (a generic numeric-turn-gate predicate); only the
    // canon Krivaja-95 data row threshold is bumped. 40w window (t≤40)
    // unaffected; 188w first-fire shifts t168→t170 by design.
    //
    // Date math (Apr 1 1992 = w0):
    //   w170 ≈ July 8 1995   → Krivaja-95 (Srebrenica fall, July 6–11 1995)
    //   w172 ≈ July 22 1995  → Stupčanica-95 (Žepa fall, July 14–25 1995)
    //   w175 ≈ Aug 12 1995   → Mistral 2 (Drvar/Šipovo/Mrkonjić push, Sep 8–15)
    //   w175 ≈ Aug 12 1995   → Operation Sana (5th Corps liberation, Sep–Oct 1995)
    //
    // Objective OSIDs are constrained to the 712-OSID universe and are validated
    // against `data/source/calibration/painted_control_oct1995.json` so that
    // each objective is painted = the operation's faction at oct1995. OSID
    // adjacency was verified against `data/derived/operational/operational_contact_graph.json`.
    //
    // Sensitive-history note: Krivaja-95 and Stupčanica-95 are TERRITORIAL
    // representations of the operations that captured the Srebrenica and Žepa
    // safe areas in July 1995. They require event-owned fall receipts first.
    // Atrocity, narrative, and consequence mechanics are explicitly out of
    // scope for this packet and require a separate /historian + /game-designer
    // sign-off (see docs/10_canon/SENSITIVE_HISTORY_DESIGN_GATE.md).
    //
    // Known scope limitation: `checkTriggeredOperations` calls
    // `assignOperationCommander(..., 'RS')` with a hardcoded faction. For RS
    // ops (Krivaja-95, Stupčanica-95) this is correct. For RBiH (Sana) and
    // HRHB (Mistral 2) the commander assignment returns no candidate (no RS
    // officer matches a Federation corps), so those ops fire without an
    // assigned named commander — territorial behavior is unaffected; officer
    // effects default to neutral. Repairing this hardcode is engine code,
    // explicitly out of this packet's scope.
    // ═════════════════════════════════════════════════════════════════════════
    {
        // Operation Krivaja-95 — VRS Drina Corps captures the Srebrenica
        // safe area, July 6–11 1995. Territorial outcome: srebrenica_2 town
        // + Potočari + surrounding enclave OSIDs flip RBiH→RS.
        //
        // LANE-2026-05-02-KRIVAJA (REVISED 2026-05-02 follow-up after Codex
        // review found the prior catalog comment cited Krstić §123 for a
        // brigade attack-axis claim that paragraph does not actually make,
        // and asserted a Zvornik-LIB-not-in-opening-assault claim that
        // contradicts Popović §245 fn 757 + §247):
        //
        // The Drina Corps preparatory order for Krivaja-95 (issued 2 July
        // 1995 in the name of Drina Corps Commander Živanović) was addressed
        // to "the Zvornik, Birac, Romanija, Vlasenica, Podrinje, Bratunac,
        // Milici and Skelani brigades of the Drina Corps" — ICTY Popović
        // IT-05-88-T Trial Judgment §244 (verbatim), citing Ex. 5DP00106
        // "Drina Corps Order No. 01/04-156-1 Preparatory Order No. 1, 2 July
        // 1995". Specific opening-assault tasks per the combat order
        // (Ex. P00107 "Operations Order No. 1 Krivaja-95, 2 July 1995"),
        // ICTY Popović §245 fn 757 verbatim: "a part of the Bratunac Brigade
        // was given the task to prevent the intervention of the ABiH from
        // Potočari towards Srebrenica, and the Battalion of the Zvornik
        // Brigade was given the task to attack ABiH forces along the axis
        // of three wooded hills (500 metres north of Zeleni Jadar) –
        // Pusmulići village – Bojna – Srebrenica." Tactical Group 1, the
        // principal opening-assault tactical group, was commanded by
        // Pandurević, Commander of the Zvornik Brigade; TG-1 left the
        // Standard Barracks in Zvornik 4 July and arrived in Zeleni Jadar
        // 5 July; opening assault commenced 6 July 0400 hrs (ICTY Popović
        // §247 + §249 verbatim). The Zvornik Brigade is therefore
        // documented as an opening-assault participant — at battalion
        // level along the southern Zeleni Jadar–Pusmulići–Bojna axis, and
        // through TG-1 command at brigade level.
        //
        // Catalog brigades reflect a defensible Drina Corps subset of
        // Popović §244's eight named brigades, mapped to existing OOB
        // formation_ids: rs_1st_zvornik (Battalion-of-Zvornik per §245 fn
        // 757; Pandurević / TG-1 per §247), rs_1st_bratunac (Bratunac
        // Brigade Potočari-blocking task per §245 fn 757), rs_1st_milii
        // (Milici brigade per §244), rs_5th_podrinje (Podrinje brigade per
        // §244), rs_skelani_battalion (Skelani brigade per §244). 1st Birac
        // and Romanija Brigade (also in §244) are not added: 1st Birac was
        // in the Krivaja-95 preparatory list but engine integration would
        // require a separate Birac OOB cross-corps audit; the Romanija
        // Brigade (TG-2 commander Trivić per §247) belongs to
        // vrs_sarajevo_romanija corps and is out of vrs_drina scope.
        //
        // NOTE: ICTY Krstić IT-98-33-T §§122–123, contrary to a prior
        // version of this comment, do NOT name brigades or assign attack
        // axes — those paragraphs discuss only Krivaja-95's STRATEGIC
        // OBJECTIVES (split the enclaves; reduce them to urban cores).
        // Brigade-granularity citations are in Popović, not Krstić §123.
        //
        // Objectives are the five srebrenica:* OSIDs that flipped RBiH→RS
        // between apr1995 and oct1995 painted truth (donji_potocari_2,
        // srebrenica_2, bostahovine_2, milacevici, suceska). Other srebrenica
        // OSIDs (luka_2, ljeskovik_2, obadi) were already RS-painted at apr1995
        // — already captured under earlier ops (Cerska-Kamenica) or never RBiH.
        //
        // Staging at op:bratunac:bratunac_2 (RS-painted at all dates; physical
        // VRS Drina Corps HQ proximity for the operation; 1 hop from
        // donji_potocari_2). Adjacency: bratunac_2 ↔ donji_potocari_2 ↔
        // srebrenica_2 ↔ {luka_2, ljeskovik_2, obadi, suceska, milacevici} ↔
        // bostahovine_2.
        name: 'Operation Krivaja-95',
        faction: 'RS',
        // ADR-0005 v3.0 D1: PROMOTE the existing Krivaja-95 triggered def to an Army HQ
        // operation (do NOT add a parallel def — that would double-fire vrs_drina). The
        // promotion marker spans the donor pool to all same-faction (RS) corps; the existing
        // t>=170 §6 canonical floor + objectives are unchanged. The full ArmyHqOpId (with
        // scenario_year) is composed at injection by the inject-army-hq-operations step.
        army_hq_op_id: 'krivaja_95',
        primary_corps: 'vrs_drina',
        staging_osid: 'op:bratunac:bratunac_2',
        planning_duration: 3,
        min_attack_outcome: 'repulsed',
        // LANE-NIGHTSHIFT-KRIVAJA-95-T168-FLOOR-FIX (2026-05-06): bumped 168→170
        // to enforce §6 canonical floor (Engine_Invariants_v0_9_0.md §6 +
        // SENSITIVE_HISTORY_DESIGN_GATE.md). Sign-off precedent: b03333af / bc44ddec.
        trigger: (state, turn) => turn >= 170 && srebrenicaFallReceiptFired(state),
        axes: [
            {
                axis_id: 'srebrenica_enclave',
                name: 'Srebrenica Enclave',
                corps: 'vrs_drina',
                brigades: [
                    // LANE-2026-05-02-KRIVAJA: per Popović §244 + §245 fn 757 + §247.
                    'rs_1st_zvornik' as FormationId,
                    'rs_1st_bratunac' as FormationId,
                    'rs_1st_milii' as FormationId,
                    'rs_5th_podrinje' as FormationId,
                    'rs_skelani_battalion' as FormationId,
                ],
                objectives: [
                    'op:srebrenica:donji_potocari_2',
                    'op:srebrenica:srebrenica_2',
                    'op:srebrenica:bostahovine_2',
                    'op:srebrenica:milacevici',
                    'op:srebrenica:suceska',
                ],
                staging_osid: 'op:bratunac:bratunac_2',
            },
        ],
    },
    {
        // Operation Farz 95 — ADR-0005 v3.0 D4. ARBiH Army HQ-conducted offensive
        // (codename "Farz", Sept 1995) against the VRS-held Vozuća pocket (Zavidovići),
        // the documented BH Army HQ op with cross-corps donors from 2nd + 3rd Corps
        // (BB2 pp.508-509: "directly conducted by BH Army HQ"). Modeled as an Army HQ
        // operation (faction-wide RBiH donor pool) with a SINGLE anchor + faction-wide
        // donors per D4 (multi-TG deferred). Capture was 1995, not 1994 (historian-
        // confirmed: vozuca_2 = RS through apr1995, RBiH by oct1995 in painted truth).
        //
        // Objectives (the 3 OSIDs in the salient that flipped RS→RBiH between
        // apr1995 and oct1995 painted truth, in attack order):
        //   1. op:zavidovici:vozuca_2     — Vozuća pocket tip
        //   2. op:maglaj:gornja_bocinja   — Gornja Bočinja
        //   3. op:maglaj:donja_bocinja_2  — Donja Bočinja
        // All three verified RS @apr1995 and RBiH @oct1995 in painted truth.
        // Staging at op:zavidovici:hajderovici_2 (RBiH-painted at all dates; home of
        // the 351st). Adjacency chain hajderovici_2 ↔ vozuca_2 ↔ gornja_bocinja ↔
        // donja_bocinja_2 confirmed reachable (single contiguous Zavidovići/Maglaj
        // salient). Anchor arbih_351st_liberation (resident at staging). Seed brigades
        // are all arbih_3rd_corps: 351st + 328th (pocket) + 327th Vitezka Mountain
        // (Maglaj-home, near the Bočinja objectives) + 7th Vitezka Muslim Liberation.
        //
        // ADR-0005 Phase 4 (Fix 3) OOB resolution: the 7th Vitezka Muslim Liberation
        // (`arbih_7th_vitezka_muslim_liberation`) is a REAL OOB brigade — present in
        // data/source/oob_brigades.json (corps arbih_3rd_corps, available_from 0,
        // mandatory, motorized). It serves as the 3rd Corps shock-brigade stand-in for the
        // El Mujahid Detachment (the *Detachment itself* has no OOB id, but this seed does
        // NOT inject a phantom — it references an existing brigade). The triggered-op
        // injection resolves every authored id through the shared operation-formation
        // resolver. Recruitment-generated live keys therefore participate through their
        // unique `oob:<authored id>` tag; truly missing or ambiguous references are dropped.
        // Donor candidates beyond these are pulled faction-wide by the Army HQ Phase-A
        // selection; the brigades list only seeds the participant set for injection — the
        // cross-corps donor pool is NOT pinned.
        name: 'Operation Farz 95',
        faction: 'RBiH',
        army_hq_op_id: 'farz_95',
        army_hq_only: true, // net-new: never fires via legacy triggered path (inert flag-off)
        primary_corps: 'arbih_3rd_corps',
        staging_osid: 'op:zavidovici:hajderovici_2',
        planning_duration: 3,
        min_attack_outcome: 'repulsed',
        // ICTY Delić trial judgment §285 dates Farz/Uragan combat from 10 Sep 1995;
        // the planning order was 25 Aug 1995. This is a weekly approximation, not a
        // guaranteed historical day. Completed turn 179 covers 4-10 Sep, so earliest
        // eligibility begins at 178 and ordinary lifecycle gates execute no earlier
        // than turn 179. planning_duration=3 is a preparation budget, not a mandatory
        // three-turn delay.
        trigger: (_state, turn) => turn >= 178,
        axes: [
            {
                axis_id: 'vozuca_pocket',
                name: 'Vozuća Pocket',
                corps: 'arbih_3rd_corps',
                brigades: [
                    'arbih_351st_liberation' as FormationId,
                    'arbih_328th_mountain' as FormationId,
                    'arbih_327th_vitezka_mountain' as FormationId,
                    'arbih_7th_vitezka_muslim_liberation' as FormationId,
                ],
                objectives: [
                    'op:zavidovici:vozuca_2',
                    'op:maglaj:gornja_bocinja',
                    'op:maglaj:donja_bocinja_2',
                    // PR-3 western/endgame anchor extension: brijesnica_donja_2 is the
                    // chronic last-failing 188w anchor (op:lukavac:brijesnica_donja_2,
                    // Spreča pocket). Painted RS@apr1995 → RBiH@oct1995. It is directly
                    // adjacent to BOTH vozuca_2 and gornja_bocinja (verified via
                    // buildOsidAdjacency), so it is the natural follow-on objective once
                    // the Vozuća pocket collapses — no new staging or brigade donation
                    // required. Goal: 188w 29/30 → 30/30 anchors.
                    'op:lukavac:brijesnica_donja_2',
                ],
                staging_osid: 'op:zavidovici:hajderovici_2',
            },
        ],
    },
    {
        // Operation Stupčanica-95 — VRS Drina Corps captures the Žepa safe
        // area, July 14–25 1995, immediately after Krivaja-95. Historical
        // force: VRS 1st Bircac/Milici/Vlasenica brigades + Drina Corps
        // detachments. Territorial outcome: zepa_2 (the only Žepa-area
        // OSID that flipped RBiH→RS in this op per painted truth).
        // (BB2 p.611, ICTY Krstić verdict.)
        //
        // Single-objective op (zepa_2 was apr1995=RBiH, oct1995=RS). Other
        // rogatica OSIDs were already RS at apr1995.
        //
        // Staging at op:vlasenica:grabovica (RS-painted at all dates;
        // rs_1st_milii home; adjacent to vlasenica:bacici → pomol_2 → zepa_2).
        // Adjacency chain verified: grabovica ↔ bacici ↔ pomol_2 ↔ zepa_2.
        name: 'Operation Stupčanica-95',
        faction: 'RS',
        primary_corps: 'vrs_drina',
        staging_osid: 'op:vlasenica:grabovica',
        planning_duration: 3,
        min_attack_outcome: 'repulsed',
        trigger: (state, turn) => turn >= 172 && zepaFallReceiptFired(state),
        axes: [
            {
                axis_id: 'zepa_pocket',
                name: 'Žepa Pocket',
                corps: 'vrs_drina',
                brigades: [
                    'rs_1st_vlasenica' as FormationId,
                    'rs_1st_milii' as FormationId,
                    'rs_1st_podrinje' as FormationId,
                ],
                objectives: [
                    'op:rogatica:zepa_2',
                ],
                staging_osid: 'op:vlasenica:grabovica',
            },
        ],
    },
    {
        // Operation Mistral 2 — HV-HVO joint offensive, September 8–15 1995.
        // Historical thrust: Croatian Army (HV) crossed into western Bosnia
        // and joined HVO 1st Guard + Tomislavgrad-area brigades to capture
        // Drvar, Glamoč rear, Bosansko Grahovo, Šipovo, and approach
        // Mrkonjić Grad. (BB2 p.629–642.)
        //
        // SCOPE NOTE: Glamoč proper (glamoc_2/kovacevci_2/pribelja/vidimlije_2)
        // is painted=HRHB at apr1995, indicating Cincar 1994 capture. Per
        // packet scope the Mistral 2 op only includes Glamoč OSIDs that
        // flipped between apr1995 and oct1995 (halapic, stekerovci_2). A
        // separate Cincar 1994 op packet would close the apr1995 Glamoč gap
        // — out of scope here per user prompt.
        //
        // Two axes from Livno area (HRHB-held throughout the war):
        //
        // Axis 1 (Drvar/Grahovo): hvo_main_staff 1st Guard mechanized push
        //   north through Glamoč rear into Drvar, Bosansko Grahovo. Staging
        //   at op:livno:misi_2 (1st Guard home).
        //
        // Axis 2 (Šipovo/Mrkonjić Grad): hvo_tomislavgrad mountain brigades
        //   push northeast through Glamoč rear and Šipovo into Mrkonjić Grad.
        //   Staging at op:livno:livno_2 (HRHB town center).
        //
        // Cross-corps op (primary hvo_main_staff, secondary hvo_tomislavgrad).
        // No HV (Croatian Army) brigades in OOB, so HV's contribution is
        // implicitly absorbed into the HVO axes (historical accuracy is
        // preserved at the territorial level).
        name: 'Operation Mistral 2',
        faction: 'HRHB',
        primary_corps: 'hvo_main_staff',
        staging_osid: 'op:livno:misi_2',
        planning_duration: 4,
        min_attack_outcome: 'repulsed',
        trigger: (_state, turn) => turn >= 175,
        axes: [
            {
                axis_id: 'mistral_drvar',
                name: 'Drvar–Grahovo Axis',
                corps: 'hvo_main_staff',
                brigades: [
                    'hvo_1st_guard_abb' as FormationId,
                ],
                objectives: [
                    'op:glamoc:halapic',
                    'op:glamoc:stekerovci_2',
                    'op:titov_drvar:prekaja_2',
                    'op:titov_drvar:drvar_2',
                    'op:titov_drvar:sipovljani_2',
                    'op:bosansko_grahovo:crni_lug',
                    'op:bosansko_grahovo:bosansko_grahovo_2',
                    'op:bosansko_grahovo:malesevci',
                    'op:bosansko_grahovo:ugarci',
                ],
                staging_osid: 'op:livno:misi_2',
            },
            {
                axis_id: 'mistral_sipovo',
                name: 'Šipovo–Mrkonjić Axis',
                corps: 'hvo_tomislavgrad',
                brigades: [
                    'hrhb_kralj_petar_kreimir_iv_brigade' as FormationId,
                    'hrhb_kralj_tomislav_brigade' as FormationId,
                ],
                objectives: [
                    'op:sipovo:brdjani',
                    'op:sipovo:gornji_mujdzici_2',
                    'op:sipovo:sipovo_2',
                    'op:sipovo:volari_2',
                    'op:sipovo:pribeljci_2',
                    'op:mrkonjic_grad:gerzovo_2',
                    'op:mrkonjic_grad:mrkonjic_grad_2',
                    'op:mrkonjic_grad:bjelajce_2',
                    'op:mrkonjic_grad:baljvine_2',
                    'op:mrkonjic_grad:majdan_2',
                    'op:mrkonjic_grad:podrasnica_2',
                ],
                staging_osid: 'op:livno:livno_2',
            },
        ],
    },
    {
        // calib-oct95bp L-GL (part 68, lever; §230 op data, calibration assumption (owner directive
        // 2026-11-05), not a sourced roster). Konjic Glavatičevo and Ljuta (painted RBiH at April
        // 1995) fall in h to the Konjic September Offensive at t132-133, after Bijela. In i the
        // offensive meets an RS that fired csq_patron_equipment_delivery_confirmed at t112 (RS
        // equipment quality x1.04 to t137): Bijela opens costly at 1.48 against 1.54 in h, the
        // offensive ends axis_failure_cap at t138 and never reaches Glavatičevo or Ljuta. Both cells
        // stand with no RS brigade on them t136-142, and the 447th and 441st, idle at Džepi and
        // Čelebići from t131 in i, are in no operation to t161. This op is theirs alone: it touches
        // no attacking op's roster, dates or gates (§337). It fires only while Glavatičevo is still
        // RS from t138, after the offensive ends and after the Glavatičevo Attack (Model) stands
        // down (t136), so in h, where both cells are RBiH from t133, it never fires. Bijela is left
        // to the Bijela Attack (Model), which holds it as a live objective to t161. No execution
        // multiplier (§457: brigades, not a multiplier). Ordinary combat; no control write.
        name: 'Glavatičevo–Ljuta Support 1994 (Model)',
        faction: 'RBiH',
        primary_corps: 'arbih_4th_corps',
        staging_osid: 'op:konjic:dzepi_2',
        planning_duration: 1,
        min_attack_outcome: 'repulsed',
        trigger: (state, turn) => turn >= 138 && hasEnemyObjective(state, 'RBiH', [
            'op:konjic:glavaticevo_2',
        ]),
        axes: [
            {
                axis_id: 'dzepi_glavaticevo_ljuta',
                name: 'Džepi–Glavatičevo–Ljuta',
                corps: 'arbih_4th_corps',
                brigades: [
                    'arbih_447th_liberation' as FormationId,
                    'arbih_441st_vitezka_mountain' as FormationId,
                ],
                objectives: ['op:konjic:glavaticevo_2', 'op:konjic:ljuta'],
                staging_osid: 'op:konjic:dzepi_2',
            },
        ],
    },
    // Operation Sana — MIGRATED to opportunity catalog (LANE B Phase 3, 2026-05-01).
    // Single owner is now `src/sim/combat/operation_opportunity_catalog_5th_corps.ts`
    // (`SANA_95_OPPORTUNITY`). The opportunity layer evaluates pocket survival,
    // Storm/Oluja theater opening, corps readiness, staging access, and live
    // enemy posture — none of which the calendar-only `turn >= 175` trigger
    // could express. Player/bot decision routes through
    // `applyOpportunityDecision` -> `buildCorpsOperation`, producing a
    // CorpsOperation with the same brigade roster, axis layout, and objective
    // set this entry shipped — but only when the opportunity preconditions
    // are satisfied. Removal is the single-owner enforcement.
];

// Operation Mistral 2 is migrated to the Federation / Western Bosnia
// opportunity catalog. Keep the legacy definition inert as historical footprint
// source text only; the active triggered catalog must not dual-own it.
const TRIGGERED_OPS: TriggeredOpDef[] = TRIGGERED_OPS_RAW.filter(
    (def) => def.name !== 'Operation Mistral 2',
);

// ═══════════════════════════════════════════════════════════════════════════
// Re-offer constants
// ═══════════════════════════════════════════════════════════════════════════

const REOFFER_COOLDOWN_TURNS = 8;
const MAX_DECLINE_COUNT = 3;

function canonicalWindowForTriggeredOp(def: TriggeredOpDef, turn: number): string {
    switch (def.name) {
        case 'Operation Kotor Varos':
            return '10';
        case 'Operation Cerska-Kamenica':
            return '40';
        case 'Operation Krivaja-95':
            return '170-178';
        case 'Operation Stupčanica-95':
            return '172-180';
        default:
            return String(turn);
    }
}

function triggeredOpWindowReached(def: TriggeredOpDef, state: GameState, turn: number): boolean {
    switch (def.name) {
        case 'Operation Kotor Varos':
            return turn >= 10;
        case 'Operation Cerska-Kamenica':
            return turn >= 40;
        case 'Operation Krivaja-95':
            return turn >= 170;
        case 'Operation Stupčanica-95':
            return turn >= 172;
        default:
            return def.trigger(state, turn);
    }
}

function recordWatchedOperationTrace(
    state: GameState,
    def: TriggeredOpDef,
    turn: number,
    outcome: {
        launch_status: WatchedOperationTraceRow['launch_status'];
        eligibility_status?: WatchedOperationTraceRow['eligibility_status'];
        delivery_status?: WatchedOperationTraceRow['delivery_status'];
        blocker_code?: WatchedOperationBlocker | string;
        operation_id?: string;
        launch_feasibility?: LaunchFeasibilityResult;
    },
): void {
    const blocker = outcome.blocker_code ?? '';
    const row: WatchedOperationTraceRow = {
        operation_id: outcome.operation_id ?? '',
        operation_name: def.name,
        canonical_window: canonicalWindowForTriggeredOp(def, turn),
        catalog_status: 'present',
        eligibility_status: outcome.eligibility_status ?? 'unknown',
        launch_status: outcome.launch_status,
        delivery_status: outcome.delivery_status ?? (outcome.launch_status === 'blocked' ? 'blocked' : 'unknown'),
        blocker_code: blocker,
        typed_blocker: blocker,
        turn,
    };
    if (outcome.launch_feasibility) {
        if (outcome.launch_feasibility.objectiveOsid) row.launch_objective_osid = outcome.launch_feasibility.objectiveOsid;
        if (outcome.launch_feasibility.primaryDefenderId) row.launch_primary_defender_id = outcome.launch_feasibility.primaryDefenderId;
        if (outcome.launch_feasibility.defenderIds) {
            row.launch_defender_ids = [...outcome.launch_feasibility.defenderIds].sort(strictCompare);
            row.launch_defender_count = row.launch_defender_ids.length;
        }
        if (outcome.launch_feasibility.defenderPowerById) {
            row.launch_defender_power_by_id = outcome.launch_feasibility.defenderPowerById
                .map((entry) => ({
                    formation_id: entry.formationId,
                    power: roundTraceNumber(entry.power),
                    stacked_power: roundTraceNumber(entry.stackedPower),
                    breakdown: roundDefenderPowerBreakdown(entry.breakdown),
                }))
                .sort((a, b) =>
                    (b.stacked_power - a.stacked_power)
                    || strictCompare(a.formation_id, b.formation_id)
                );
        }
        row.launch_feasibility_ratio = roundTraceNumber(outcome.launch_feasibility.ratio);
        row.launch_attacker_power = roundTraceNumber(outcome.launch_feasibility.attackerPower);
        row.launch_defender_power = roundTraceNumber(outcome.launch_feasibility.defenderPower);
    }

    if (!state.military.watched_operations) state.military.watched_operations = [];
    const existingIndex = state.military.watched_operations.findIndex((existing) =>
        existing.operation_name === row.operation_name
        && existing.launch_status === row.launch_status
        && existing.blocker_code === row.blocker_code
    );
    if (existingIndex >= 0) {
        state.military.watched_operations[existingIndex] = row;
        return;
    }
    state.military.watched_operations.push(row);
    state.military.watched_operations.sort((a, b) =>
        (a.turn - b.turn)
        || strictCompare(a.operation_name, b.operation_name)
        || strictCompare(a.launch_status, b.launch_status)
        || strictCompare(a.blocker_code, b.blocker_code)
    );
}

function roundTraceNumber(value: number): number {
    if (!Number.isFinite(value)) return value;
    return Number(value.toFixed(3));
}

function roundDefenderPowerBreakdown(
    breakdown: DefenderPowerBreakdown,
): WatchedOperationDefenderPowerBreakdown {
    return {
        base: roundTraceNumber(breakdown.base),
        posture_mult: roundTraceNumber(breakdown.postureMult),
        entrenchment_mult: roundTraceNumber(breakdown.entrenchmentMult),
        supply_mult: roundTraceNumber(breakdown.supplyMult),
        terrain_mult: roundTraceNumber(breakdown.terrainMult),
        terrain_class_mult: roundTraceNumber(breakdown.terrainClassMult),
        to_terrain_mult: roundTraceNumber(breakdown.toTerrainMult),
        per_brigade_terrain_bonus: roundTraceNumber(breakdown.perBrigadeTerrainBonus),
        corps_def_mult: roundTraceNumber(breakdown.corpsDefMult),
        resilience_mult: roundTraceNumber(breakdown.resilienceMult),
        front_density_mult: roundTraceNumber(breakdown.frontDensityMult),
        ethnic_mult: roundTraceNumber(breakdown.ethnicMult),
        final_env_mult: roundTraceNumber(breakdown.finalEnvMult),
        disruption_mult: roundTraceNumber(breakdown.disruptionMult),
        officer_mult: roundTraceNumber(breakdown.officerMult),
        fatigue_mult: roundTraceNumber(breakdown.fatigueMult),
        home_mult: roundTraceNumber(breakdown.homeMult),
        morale_mult: roundTraceNumber(breakdown.moraleMult),
        equipment_quality_mult: roundTraceNumber(breakdown.equipmentQualityMult),
    };
}

// ═══════════════════════════════════════════════════════════════════════════
// Core logic
// ═══════════════════════════════════════════════════════════════════════════

// Use shared isEligibleOperationFormation from formation_constants

function buildOperation(
    def: TriggeredOpDef,
    state: GameState,
    turn: number,
    adjacency?: ReadonlyMap<string, readonly string[]>,
): {
    op: CorpsOperation;
    corpsAxes: Map<string, OperationAxis[]>;
    eliteLoans: Array<{ brigadeId: FormationId; corpsId: string }>;
    eliteRetasks: Array<{ brigadeId: FormationId; corpsId: string }>;
    eliteRestages: FormationId[];
} | { failure: string; launch_feasibility?: LaunchFeasibilityResult } {
    const formations = state.military.formations ?? {};
    const movementState = state.military.brigade_movement_state ?? {};

    const builtAxes: OperationAxis[] = [];
    const allParticipating: FormationId[] = [];
    const corpsAxes = new Map<string, OperationAxis[]>();
    const eliteLoans: Array<{ brigadeId: FormationId; corpsId: string }> = [];
    const eliteRetasks: Array<{ brigadeId: FormationId; corpsId: string }> = [];
    const eliteRestages: FormationId[] = [];
    const committedFormations = new Set<FormationId>();
    for (const corpsId of Object.keys(state.military.corps_command ?? {}).sort(strictCompare)) {
        for (const operation of state.military.corps_command?.[corpsId]?.active_operations ?? []) {
            for (const brigadeId of operation.participating_brigades ?? []) committedFormations.add(brigadeId);
        }
    }

    for (const axisDef of def.axes) {
        const axisBrigades = axisDef.brigades.flatMap((authoredFormationId) => {
            const resolved = resolveOperationFormation(formations, authoredFormationId);
            const fid = resolved.formation_id;
            const formation = resolved.formation;
            if (!fid || !formation) return [];
            const authoredCorpsId = formation.corps_id;
            const isArmyHqElite = isSectorAssignmentExemptCorpsId(authoredCorpsId);
            // An Army-HQ reserve may be retasked from an idle loan, but it may
            // never be admitted to two simultaneous operations merely because
            // its live loan makes it appear to belong to the receiving corps.
            if (isArmyHqElite && committedFormations.has(fid)) return [];

            const corpsId = getFormationCorpsId(formation);
            let retaskIdleElite = false;
            let deployAvailableElite = false;
            let restageIdleElite = false;
            if (corpsId !== axisDef.corps) {
                const loanState = formation.elite_loan_state;
                if (!loanState) return [];
                if (!isArmyHqElite) return [];
                if (loanState.on_loan) {
                    if (loanState.loaned_to_corps === axisDef.corps) restageIdleElite = true;
                    else retaskIdleElite = true;
                } else {
                    if (!isEliteAvailableForLoan(formation, turn)) return [];
                    deployAvailableElite = true;
                }
            } else if (isArmyHqElite && formation.elite_loan_state?.on_loan) {
                // The elite is already loaned to the right corps but may still
                // carry a generic reserve march. Explicit historical operation
                // orders supersede that idle same-corps routing.
                restageIdleElite = true;
            }
            if (!isEligibleOperationFormation(formation)) return [];
            if ((formation.personnel ?? 0) < MIN_ATTACK_PERSONNEL) return [];
            if ((formation.disrupted_turns ?? 0) > 0) return [];
            // Retasking closes the old loan and clears its superseded movement
            // state, so an idle elite already marching for the old host remains
            // eligible for its explicitly authored axis.
            if (
                movementState[fid]?.status === 'in_transit'
                && !retaskIdleElite
                && !restageIdleElite
                && !deployAvailableElite
            ) return [];
            if (retaskIdleElite) eliteRetasks.push({ brigadeId: fid, corpsId: axisDef.corps });
            if (deployAvailableElite) eliteLoans.push({ brigadeId: fid, corpsId: axisDef.corps });
            if (restageIdleElite) eliteRestages.push(fid);
            return [fid];
        }).sort(strictCompare);

        if (axisBrigades.length === 0) continue;

        const axisObjectives = axisDef.objectives.filter((osid) => {
            const controller = getPoliticalControllerOSID(state, osid, undefined);
            return isOperationObjectiveHostile(state, def.faction, controller);
        });

        if (axisObjectives.length === 0) continue;

        const axis = createSingleAxis(
            axisBrigades,
            axisObjectives,
            axisDef.staging_osid ?? def.staging_osid,
            formations,
        );
        axis.axis_id = axisDef.axis_id;
        axis.name = axisDef.name;
        if (axisDef.minimum_staged_brigades != null) {
            axis.minimum_staged_brigades = Math.max(1, Math.trunc(axisDef.minimum_staged_brigades));
        }
        if (axisDef.minimum_forward_brigades != null) {
            axis.minimum_forward_brigades = Math.max(1, Math.trunc(axisDef.minimum_forward_brigades));
        }

        builtAxes.push(axis);
        allParticipating.push(...axisBrigades);

        // Track which axes belong to which corps (for joint ops)
        if (!corpsAxes.has(axisDef.corps)) corpsAxes.set(axisDef.corps, []);
        corpsAxes.get(axisDef.corps)!.push(axis);
    }

    if (builtAxes.length === 0) return { failure: 'build_no_built_axes' };
    if (allParticipating.length < MIN_OPERATION_PARTICIPANTS) return { failure: 'build_insufficient_participants' };

    const allObjectives = builtAxes.flatMap(a => a.objectives);

    const primarySectorId = derivePrimarySectorForBrigades(
        Object.values(state.military.corps_front_sectors ?? {}),
        def.primary_corps,
        allParticipating,
        state.military.formations ?? {},
    );
    // PERMITTED CREATION ENTRY POINT — triggered (condition/time-gated) operations.
    // Not pre-planned (no is_pre_planned flag) — does not occupy the slot-0 queue.
    // Sector anchoring now derives from the primary corps brigade set.
    const op = buildCorpsOperation(def, builtAxes, allParticipating, turn, false, primarySectorId);
    op.preserve_objective_sequence = true;
    // calib2 s11 (TRIGGERED-GATE-DEFENCE): with the turn's adjacency, the gate reads the
    // defence the battle will meet (P3-EST `estimateSectorDefensePower`). Without it (unit
    // tests, legacy callers) the gate keeps its legacy stacked-roster estimate.
    const defenceEstimator: LaunchDefenceEstimator | undefined = adjacency
        ? (objectiveOsid, attackerCount, artSuppression, terrainMultByOsid, supplyByOsid) =>
            estimateSectorDefensePower(
                state,
                objectiveOsid,
                def.faction,
                attackerCount,
                adjacency,
                terrainMultByOsid,
                artSuppression,
                supplyByOsid,
                () => 0,
            )
        : undefined;
    const feasibility = evaluateLaunchFeasibility(
        state,
        op.participating_brigades,
        op.objectives ?? [],
        def.faction,
        undefined,
        undefined,
        defenceEstimator,
    );
    if (!feasibility.feasible) return { failure: `build_${feasibility.blocker || 'launch_feasibility'}`, launch_feasibility: feasibility };

    return { op, corpsAxes, eliteLoans, eliteRetasks, eliteRestages };
}

/** Release stale generic routing for idle same-corps elites on an authored axis. */
function restageTriggeredEliteLoans(state: GameState, eliteRestages: ReadonlyArray<FormationId>): void {
    for (const brigadeId of [...new Set(eliteRestages)].sort(strictCompare)) {
        delete state.military.brigade_movement_orders?.[brigadeId];
        delete state.military.brigade_movement_state?.[brigadeId];
    }
}

/** Retask idle, already-loaned Army-HQ elites named by a historical operation. */
function retaskTriggeredEliteLoans(
    state: GameState,
    eliteRetasks: ReadonlyArray<{ brigadeId: FormationId; corpsId: string }>,
    def: TriggeredOpDef,
    turn: number,
): void {
    const orderedRetasks = [...eliteRetasks].sort((a, b) =>
        strictCompare(a.brigadeId, b.brigadeId) || strictCompare(a.corpsId, b.corpsId));
    for (const retask of orderedRetasks) {
        retaskEliteLoan(
            state,
            retask.brigadeId,
            retask.corpsId,
            'offensive_support',
            0,
            turn,
            undefined,
            {
                approvalBy: 'army_ai',
                approvalReason: `Army Main Staff assigned ${retask.brigadeId} to ${def.name}.`,
                requestDialogue: {
                    purpose: 'offensive',
                    why_needed: `Historical operation roster requires ${retask.brigadeId} on ${def.name}`,
                    how_to_use: `Assault reserve on an authored axis of ${def.name}`,
                },
                autoJoinOperation: false,
            },
        );
    }
}

/** Deploy explicitly rostered Army-HQ elites through the canonical reserve lifecycle. */
function deployTriggeredEliteLoans(
    state: GameState,
    eliteLoans: ReadonlyArray<{ brigadeId: FormationId; corpsId: string }>,
    def: TriggeredOpDef,
    turn: number,
): void {
    const orderedLoans = [...eliteLoans].sort((a, b) =>
        strictCompare(a.brigadeId, b.brigadeId) || strictCompare(a.corpsId, b.corpsId));
    for (const loan of orderedLoans) {
        deployEliteLoan(
            state,
            loan.brigadeId,
            loan.corpsId,
            'offensive_support',
            0,
            turn,
            {
                purpose: 'offensive',
                why_needed: `Triggered deployment: ${loan.brigadeId} assigned to ${def.name}`,
                how_to_use: `Assault reserve on an authored axis of ${def.name}`,
            },
            `Triggered elite loan for ${def.name}`,
            'army_ai',
            undefined,
            { auto_join_operation: false },
        );
    }
}

// LANE-2026-05-02-KRIVAJA: trigger-turn pre-stage helper.
/**
 * LANE-2026-05-02-KRIVAJA: Trigger-turn pre-stage helper.
 *
 * Triggered ops historically relied on bot AI + `planning_duration` grace to
 * drift participant brigades to the staging OSID, but Phase B distribution
 * (`brigade_assignment.ts:1809/1876/1992`) is blind to op participation —
 * see PROJECT_LEDGER 20260502 DRINA PARTIAL handoff #5. This helper emits
 * column-march `brigade_movement_orders` for any participant whose
 * `location_osid` is not the axis `staging_osid`, allowing brigades to march
 * during the planning window. Faction-agnostic; deterministic via
 * `strictCompare`-sorted participant iteration. Mirrors the planning_duration
 * design intent of `pre_planned_operations.ts:69`. Skips inactive / destroyed
 * formations (filtered by `isEligibleOperationFormation` already, but enforced
 * here too for defense-in-depth — also filters `kind` to brigade/og/phantom).
 *
 * Overwrite contract (REVISED 2026-05-02 follow-up after Codex review):
 * The helper NEVER overwrites existing movement plans. Specifically:
 *   1. Brigade already at staging → SKIP (no-op).
 *   2. Brigade `brigade_movement_state[id].status === 'in_transit'` → SKIP
 *      regardless of current `destination_sids`. This preserves accumulated
 *      transit progress (`turns_remaining`, `path`) and respects whatever
 *      system originally set the brigade in motion (Phase B distribution,
 *      column-march, commander correction). Re-issuing an order at trigger
 *      turn would reset transit state per architecture lesson 2026-04-01
 *      (Phase B re-orders in-transit brigades unless guarded).
 *   3. Brigade has an existing `brigade_movement_orders[id]` entry → SKIP
 *      regardless of destination. The triggered-op pre-stage does NOT have
 *      priority over other movement-order owners; if the engine has already
 *      written an order, that owner has reason for it (e.g. emergency
 *      defensive deployment, commander correction of a wrong march, army-
 *      reserve recall). Silent overwrite would corrupt those owners.
 *   4. Otherwise (no transit, no order, not at staging) → write the column-
 *      march order toward the axis `staging_osid`.
 *
 * Net effect: triggered-op pre-stage fills the GAP for participants the
 * engine has not given a movement plan to yet. Brigades already with a plan
 * keep theirs. This is the conservative shape that does not regress
 * `estimateForceRatio` numerator bookkeeping for already-in-transit brigades
 * (predecessor handoff #7 still applies for participants who become
 * in_transit AFTER pre-stage fires).
 *
 * Mutates `state.military.brigade_movement_orders` in place. Returns void.
 */
export function prestageBrigadesForTriggeredOp(
    state: GameState,
    def: TriggeredOpDef,
): void {
    for (const axis of def.axes) { // LANE-2026-05-02-KRIVAJA: axes order is the catalog-declared order, deterministic
        // LANE-2026-05-02-KRIVAJA: sort participant brigade IDs for deterministic write order
        const sortedBrigades = [...axis.brigades].sort(strictCompare);
        const stagingOsid = axis.staging_osid; // LANE-2026-05-02-KRIVAJA
        if (!stagingOsid) continue; // LANE-2026-05-02-KRIVAJA: no staging means nothing to march toward
        for (const brigadeId of sortedBrigades) { // LANE-2026-05-02-KRIVAJA
            issueTriggeredStagingMarch(state, brigadeId, stagingOsid);
        }
    }
}

/**
 * The one writer of a triggered operation's staging column-march order for one brigade, under the
 * LANE-2026-05-02-KRIVAJA overwrite contract above (rules 1-4). Used by
 * `prestageBrigadesForTriggeredOp` at injection and by `admitCancelledTransitsToTriggeredOps`
 * (TRIGGERED_ROSTER_ADMITS_CANCELLED_TRANSIT, rulings §433.2, §434, §436) at ph80.
 */
function issueTriggeredStagingMarch(state: GameState, brigadeId: FormationId, stagingOsid: string): void {
    const formation = state.military.formations?.[brigadeId]; // LANE-2026-05-02-KRIVAJA
    if (!formation) return; // LANE-2026-05-02-KRIVAJA: roster lists brigade absent from OOB at this turn
    if (!isEligibleOperationFormation(formation)) return; // LANE-2026-05-02-KRIVAJA: skip inactive / non-brigade kinds
    if (formation.location_osid === stagingOsid) return; // LANE-2026-05-02-KRIVAJA: already at staging
    // LANE-2026-05-02-KRIVAJA contract rule 2: do not reset in_transit brigades.
    // Re-issuing a movement order resets transit state per architecture lesson 2026-04-01.
    if (state.military.brigade_movement_state?.[brigadeId]?.status === 'in_transit') return;
    // LANE-2026-05-02-KRIVAJA contract rule 3: do not silently stomp an existing order.
    // Other owners (commander correction, emergency defense, army reserve recall) have priority.
    if (state.military.brigade_movement_orders?.[brigadeId]) return;
    if (!state.military.brigade_movement_orders) { // LANE-2026-05-02-KRIVAJA
        state.military.brigade_movement_orders = {}; // LANE-2026-05-02-KRIVAJA
    }
    // LANE-2026-05-02-KRIVAJA: stance:'column' is mandatory for multi-hop destinations
    // (architecture lesson 2026-04-04: omitting stance routes to wrong movement system).
    // Cast mirrors brigade_front_distribution.ts:255-257 / commander_march_correction.ts:113-116.
    state.military.brigade_movement_orders[brigadeId] = {
        destination_sids: [stagingOsid as SettlementId], // LANE-2026-05-02-KRIVAJA
        stance: 'column', // LANE-2026-05-02-KRIVAJA
    } as { destination_sids: SettlementId[] };
}

/** Begin the historical concentration march while elites remain at Army HQ. */
function prestageReservedTriggeredElites(state: GameState, def: TriggeredOpDef, turn: number): void {
    if (def.prestage_from == null || turn < def.prestage_from) return;
    if (!selectStaffControlledFactions(state).includes(def.faction)) return;
    const formations = state.military.formations ?? {};
    const movementState = state.military.brigade_movement_state ?? {};
    for (const axis of def.axes) {
        if (!axis.staging_osid) continue;
        for (const brigadeId of [...axis.brigades].sort(strictCompare)) {
            const formation = formations[brigadeId];
            if (!formation || !isSectorAssignmentExemptCorpsId(formation.corps_id)) continue;
            if (formation.elite_loan_state?.on_loan) continue;
            if (formation.location_osid === axis.staging_osid) continue;
            if (movementState[brigadeId]?.status === 'in_transit') continue;
            if (state.military.brigade_movement_orders?.[brigadeId]) continue;
            if (!state.military.brigade_movement_orders) state.military.brigade_movement_orders = {};
            state.military.brigade_movement_orders[brigadeId] = {
                destination_sids: [axis.staging_osid as SettlementId],
                stance: 'column',
            };
        }
    }
}

/**
 * Check triggered operation conditions and auto-inject for bot factions.
 * Called each turn from the pipeline. Returns names of newly injected ops.
 */
export function checkTriggeredOperations(state: GameState, adjacency?: ReadonlyMap<string, readonly string[]>): string[] {
    const turn = state.meta?.turn ?? 0;
    const cc = state.military.corps_command;
    if (!cc) return [];

    const injected: string[] = [];

    for (const def of TRIGGERED_OPS) {
        // ADR-0005 v3.0 — legacy-path exclusion for Army HQ defs:
        //  (a) army_hq_only defs (net-new Vozuća-94 / Lukavac-93) NEVER fire here, in either
        //      flag state. Flag-on they inject via the AHQ step; flag-off the AHQ step early-
        //      returns so they stay fully inert. This keeps 188w flag-off byte-identical.
        //  (b) PROMOTED pre-existing defs (Krivaja-95: army_hq_op_id set, army_hq_only UNSET)
        //      are skipped here ONLY when the flag is on (then the AHQ step owns them). Flag-off
        //      they keep firing via this legacy path exactly as before (188w 940251e4acaff3d4).
        if (def.army_hq_only) continue;
        if (ENABLE_TG_ARMY_HQ_OPS && def.army_hq_op_id != null) continue;
        // October 1995 general ceasefire (council fix 3): the operation channel is closed for a
        // bound faction; the definition is skipped, not declined or consumed.
        if (isFactionBoundByOct1995Ceasefire(state, def.faction)) continue;
        prestageReservedTriggeredElites(state, def, turn);
        // Already accepted?
        if (state.military.triggered_operations_accepted?.[def.name]) continue;

        // Permanently declined (3 strikes)?
        const declineInfo = state.military.declined_operations?.[def.name];
        if (declineInfo && declineInfo.decline_count >= MAX_DECLINE_COUNT) {
            if (def.trigger(state, turn)) {
                recordWatchedOperationTrace(state, def, turn, {
                    launch_status: 'not_launched',
                    blocker_code: 'cooldown_decline_state',
                });
            }
            continue;
        }

        // In re-offer cooldown?
        if (declineInfo && (turn - declineInfo.declined_turn) < REOFFER_COOLDOWN_TURNS) {
            if (def.trigger(state, turn)) {
                recordWatchedOperationTrace(state, def, turn, {
                    launch_status: 'not_launched',
                    blocker_code: 'cooldown_decline_state',
                });
            }
            continue;
        }

        // Check trigger condition
        if (!def.trigger(state, turn)) {
            if (triggeredOpWindowReached(def, state, turn) && !opStillHasEnemyObjectives(state, def)) {
                recordWatchedOperationTrace(state, def, turn, {
                    launch_status: 'not_launched',
                    blocker_code: 'already_owned_objectives',
                });
            }
            continue;
        }

        // Engine Invariants §14.10c (override ruling Q5): a standing-authorization op waits,
        // not consumed, while the President's explicit hold forbids new plans. Inert without a hold.
        if (corpsHoldForbidsNewPlans(state, def.primary_corps, turn)) {
            recordWatchedOperationTrace(state, def, turn, { launch_status: 'not_launched', blocker_code: 'presidential_stance_hold' });
            continue;
        }

        // Triggered operations use ordinary concurrent corps capacity. They are
        // explicitly non-slot-0 operations, so an unrelated probe or queued campaign
        // must not suppress them when the corps still has another operation slot.
        const primaryCmd = cc[def.primary_corps];
        if (!primaryCmd || !hasAvailableSlot(primaryCmd, activeCorpsBrigadeCount(state, def.primary_corps))) {
            recordWatchedOperationTrace(state, def, turn, {
                launch_status: 'not_launched',
                blocker_code: 'active_primary_corps',
            });
            continue;
        }

        // For joint ops, check secondary corps too
        const secondaryCorps = new Set(def.axes.map(a => a.corps).filter(c => c !== def.primary_corps));
        let secondaryBlocked = false;
        for (const secCorpsId of secondaryCorps) {
            const secCmd = cc[secCorpsId];
            if (secCmd && !hasAvailableSlot(secCmd, activeCorpsBrigadeCount(state, secCorpsId))) {
                secondaryBlocked = true;
                break;
            }
        }
        if (secondaryBlocked) {
            recordWatchedOperationTrace(state, def, turn, {
                launch_status: 'not_launched',
                blocker_code: 'active_secondary_corps',
            });
            continue;
        }

        // Skip stale offers that no longer have any enemy objectives to pursue.
        // This keeps historical-op orchestration honest when the map state has
        // already made an offer moot before its trigger date.
        if (!opStillHasEnemyObjectives(state, def)) {
            recordWatchedOperationTrace(state, def, turn, {
                launch_status: 'not_launched',
                blocker_code: 'already_owned_objectives',
            });
            continue;
        }

        // Validate before building
        const liveAxes = def.axes
            .map((axis) => ({
                ...axis,
                objectives: axis.objectives.filter((osid) => {
                    const controller = getPoliticalControllerOSID(state, osid, undefined);
                    return isOperationObjectiveHostile(state, def.faction, controller);
                }),
            }))
            .filter((axis) => axis.objectives.length > 0);
        if (liveAxes.length === 0) {
            recordWatchedOperationTrace(state, def, turn, {
                launch_status: 'not_launched',
                blocker_code: 'empty_live_axes',
            });
            continue;
        }
        const effectiveDef = { ...def, axes: liveAxes };

        const validatable: ValidatableOpDef = {
            name: effectiveDef.name,
            faction: effectiveDef.faction,
            axes: liveAxes.map(a => ({ axis_id: a.axis_id, brigades: a.brigades, objectives: a.objectives, staging_osid: a.staging_osid })),
            staging_osid: effectiveDef.staging_osid,
        };
        const trigWarnings = validateOpAtInjection(validatable, state, undefined, primaryCmd);
        collectOpInjectionWarnings(state, trigWarnings);
        for (const warning of trigWarnings) {
            if (warning.severity !== 'warning') continue;
            recordWatchedOperationTrace(state, def, turn, {
                launch_status: 'unknown',
                eligibility_status: 'unknown',
                blocker_code: warning.check || 'validation_warning',
            });
        }
        if (hasBlockingOpInjectionWarnings(trigWarnings)) {
            const blocker = trigWarnings.find((warning) => warning.severity === 'error')?.check ?? 'validation_blocker';
            recordWatchedOperationTrace(state, def, turn, {
                launch_status: 'blocked',
                eligibility_status: 'not_eligible',
                blocker_code: blocker,
                delivery_status: 'blocked',
            });
            continue;
        }

        const authorization = ensureHistoricalOperationAuthorizationReview(state, {
            kind: 'triggered',
            faction: effectiveDef.faction,
            corpsId: effectiveDef.primary_corps,
            operationName: effectiveDef.name,
        });
        if (authorization === 'pending' || authorization === 'declined') {
            recordWatchedOperationTrace(state, def, turn, {
                launch_status: 'not_launched',
                blocker_code: authorization === 'pending' ? 'pending_player_authorization' : 'declined_player_authorization',
            });
            continue;
        }

        // Bot auto-accept: build and inject the operation
        const result = buildOperation(effectiveDef, state, turn, adjacency);
        if ('failure' in result) {
            recordWatchedOperationTrace(state, def, turn, {
                launch_status: 'not_launched',
                blocker_code: result.failure,
                launch_feasibility: result.launch_feasibility,
            });
            continue;
        }

        retaskTriggeredEliteLoans(state, result.eliteRetasks, effectiveDef, turn);
        deployTriggeredEliteLoans(state, result.eliteLoans, effectiveDef, turn);
        restageTriggeredEliteLoans(state, result.eliteRestages);

        // LANE-2026-05-02-KRIVAJA: emit column-march orders for any participant
        // whose location_osid is not the axis staging_osid. Phase B distribution
        // (brigade_assignment.ts:1809/1876/1992) treats existing
        // brigade_movement_orders as exclusion gates, so this prevents Phase B
        // drift from re-tasking participants away from the operation during the
        // planning_duration grace window. Triggered_operations_accepted (set
        // below) ensures this fires once per def.
        prestageBrigadesForTriggeredOp(state, effectiveDef); // LANE-2026-05-02-KRIVAJA

        // For single-corps ops: inject directly
        // For joint ops: inject into primary corps (all axes), set participating brigades
        primaryCmd.active_operations.push(result.op);
        // ADR-0006 Phase 3A: use the op def's own faction (was hardcoded 'RS' — broke
        // commander assignment for RBiH/HRHB triggered ops in the regular path).
        assignOperationCommander(state, result.op, def.primary_corps, def.faction);
        primaryCmd.stance = 'offensive';

        // Track acceptance
        if (!state.military.triggered_operations_accepted) state.military.triggered_operations_accepted = {};
        state.military.triggered_operations_accepted[def.name] = turn;
        recordWatchedOperationTrace(state, def, turn, {
            launch_status: 'launched',
            eligibility_status: 'eligible',
            blocker_code: '',
            operation_id: result.op.name,
        });

        injected.push(def.name);
    }

    return injected;
}

/**
 * TRIGGERED-ROSTER-ADMITS-CANCELLED-TRANSIT (rulings §433.2, §434, §436). Runs inside
 * commander-correct-march-orders (ph80), right after `correctTransitStates`, with the ids whose
 * transit that call just cancelled. check-triggered-operations (ph63) dropped an authored member
 * from the roster because it was in_transit; when ph80 then cancels that transit (cancel_hold or
 * cancel_reroute), the brigade never marched, so the operation built THIS turn admits it as if it
 * had stood still at ph63. The verdict is ph80's own: nothing here predicts it.
 *
 * Admitted only to a legacy triggered operation (the def `checkTriggeredOperations` fires: not
 * army_hq_only, not Army-HQ-owned) that this corps accepted this turn (started_turn and
 * triggered_operations_accepted both equal the current turn), is not pre-planned and is still in
 * planning, on an authored axis that was built. The brigade must pass the plain same-corps path
 * of the ph63 roster gate (its corps is the axis corps, not an Army-HQ elite, eligible, at least
 * MIN_ATTACK_PERSONNEL, not disrupted), must not be in another active operation, and must no
 * longer be in transit. Admission mirrors `admitAuthoredPrePlannedReinforcements` (roster, axis,
 * support brigades, initial_strength), deletes any reroute order ph80 just wrote, and issues the
 * staging column-march order through the same writer the ph63 injection uses.
 *
 * Returns the admitted ids, sorted. Deterministic: corps, operations, def axes and authored ids
 * are walked in sorted or catalog order; no randomness, no wall-clock reads.
 */
export function admitCancelledTransitsToTriggeredOps(
    state: GameState,
    cancelledIds: ReadonlyArray<FormationId>,
): FormationId[] {
    const admittedIds: FormationId[] = [];
    if (cancelledIds.length === 0) return admittedIds;
    const cancelled = new Set<FormationId>(cancelledIds);
    const turn = state.meta?.turn ?? 0;
    const formations = state.military.formations ?? {};
    const commands = state.military.corps_command ?? {};

    for (const corpsId of Object.keys(commands).sort(strictCompare)) {
        const operations = [...(commands[corpsId]?.active_operations ?? [])]
            .sort((a, b) => strictCompare(a.name, b.name) || a.started_turn - b.started_turn);
        for (const operation of operations) {
            if (operation.is_pre_planned) continue;
            if (operation.phase !== 'planning') continue;
            if (operation.started_turn !== turn) continue;
            const def = TRIGGERED_OPS.find((candidate) => (
                candidate.name === operation.name
                && candidate.primary_corps === corpsId
                && !candidate.army_hq_only
                && !(ENABLE_TG_ARMY_HQ_OPS && candidate.army_hq_op_id != null)
            ));
            if (!def) continue;
            if (state.military.triggered_operations_accepted?.[def.name] !== turn) continue;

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
                const operationAxis = operation.axes?.find((axis) => axis.axis_id === axisDef.axis_id);
                if (!operationAxis) continue;
                for (const authoredId of axisDef.brigades) {
                    const resolved = resolveOperationFormation(formations, authoredId);
                    const brigadeId = resolved.formation_id;
                    const formation = resolved.formation;
                    if (!brigadeId || !formation) continue;
                    if (!cancelled.has(brigadeId)) continue;
                    if (operation.participating_brigades.includes(brigadeId)) continue;
                    if (committedElsewhere.has(brigadeId)) continue;
                    if (isSectorAssignmentExemptCorpsId(formation.corps_id)) continue;
                    if (getFormationCorpsId(formation) !== axisDef.corps) continue;
                    if (!isEligibleOperationFormation(formation)) continue;
                    if ((formation.personnel ?? 0) < MIN_ATTACK_PERSONNEL) continue;
                    if ((formation.disrupted_turns ?? 0) !== 0) continue;
                    if (state.military.brigade_movement_state?.[brigadeId]?.status === 'in_transit') continue;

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
                        .filter((id) => id !== operationAxis.main_brigade)
                        .sort(strictCompare);
                    operation.initial_strength = strengthBeforeAdmission + (formation.personnel ?? 0);

                    // cancel_reroute: ph80 just wrote a march back to the front; the operation
                    // now owns the brigade, so only its staging order may move it.
                    delete state.military.brigade_movement_orders?.[brigadeId];
                    if (axisDef.staging_osid) issueTriggeredStagingMarch(state, brigadeId, axisDef.staging_osid);
                    admittedIds.push(brigadeId);
                }
            }
        }
    }

    return admittedIds.sort(strictCompare);
}

// ═══════════════════════════════════════════════════════════════════════════
// ADR-0005 v3.0 — Army HQ Operations injection
// ═══════════════════════════════════════════════════════════════════════════

/** Scenario-year bucket for the once/twice-per-year gate: floor((turn - 1) / 52). */
function armyHqScenarioYear(turn: number): number {
    return Math.floor((Math.max(1, turn) - 1) / 52);
}

/**
 * ADR-0005 v3.0 Phase C — frequency gate for an Army HQ op for `faction`.
 *
 * Both conditions must pass:
 *   1. Cooldown: turn - army_hq_last_op_turn[faction] >= ARMY_HQ_OP_COOLDOWN_TURNS (52),
 *      or no prior op for the faction.
 *   2. Year ceiling: army_hq_op_count_by_year[faction][year] < MAX_ARMY_HQ_OPS_PER_
 *      FACTION_PER_YEAR (2). Year-boundary defense uses the same floor((turn-1)/52) bucket.
 *
 * Pure read; no mutation. Caller increments both trackers at injection.
 */
function armyHqFrequencyGateOpen(state: GameState, faction: FactionId, turn: number): boolean {
    const last = state.military.army_hq_last_op_turn?.[faction];
    if (last != null && turn - last < ARMY_HQ_OP_COOLDOWN_TURNS) return false;
    const year = armyHqScenarioYear(turn);
    const count = state.military.army_hq_op_count_by_year?.[faction]?.[year] ?? 0;
    if (count >= MAX_ARMY_HQ_OPS_PER_FACTION_PER_YEAR) return false;
    return true;
}

/** Turns after an Army HQ op's trigger first holds that its reservation lapses if it has not launched (S2). */
const ARMY_HQ_RESERVATION_EXPIRY_TURNS = 3;

/**
 * Authored-op precedence S2: is a dated Army HQ operation due for this corps, so that the corps
 * should not open a new generic offensive that would still hold its slot when the operation is
 * ordered? (The corps "knows" a General Staff operation is scheduled.) True when, for some Army HQ
 * def whose primary corps this is, every injection gate except the slot passes:
 *   - not bound by the October 1995 ceasefire; not accepted; not declined or cooling down;
 *   - the trigger holds now or within the def's own planning_duration (the lead), and has not held
 *     for more than ARMY_HQ_RESERVATION_EXPIRY_TURNS turns already (stateless expiry);
 *   - the frequency gate is open; enemy objectives and live axes remain;
 *   - a dry-run validation finds no blocking warning; authorization is not declined.
 * Pure: it writes nothing (no warnings collected, no review created). Faction-blind; keyed only on
 * def fields. Panel: operations-expert, corps-army-commander, historian, scenario-tester, integrator.
 */
export function corpsHasDueArmyHqReservation(state: GameState, corpsId: string, turn: number, adjacency?: ReadonlyMap<string, readonly string[]>): boolean {
    if (!ENABLE_TG_ARMY_HQ_OPS) return false;
    const cc = state.military.corps_command;
    const cmd = cc?.[corpsId];
    if (!cmd) return false;
    const defs = TRIGGERED_OPS
        .filter((d): d is TriggeredOpDef & { army_hq_op_id: string } => !!d.army_hq_op_id && d.primary_corps === corpsId)
        .sort((a, b) => strictCompare(a.army_hq_op_id, b.army_hq_op_id));
    for (const def of defs) {
        if (isFactionBoundByOct1995Ceasefire(state, def.faction)) continue;
        if (state.military.triggered_operations_accepted?.[def.name]) continue;
        const declineInfo = state.military.declined_operations?.[def.name];
        if (declineInfo && declineInfo.decline_count >= MAX_DECLINE_COUNT) continue;
        if (declineInfo && (turn - declineInfo.declined_turn) < REOFFER_COOLDOWN_TURNS) continue;
        const lead = Math.max(0, def.planning_duration ?? 0);
        let dueTurn: number | undefined;
        for (let k = 0; k <= lead; k++) {
            if (def.trigger(state, turn + k)) { dueTurn = turn + k; break; }
        }
        if (dueTurn === undefined) continue;
        if (def.trigger(state, turn - ARMY_HQ_RESERVATION_EXPIRY_TURNS)) continue;
        if (!armyHqFrequencyGateOpen(state, def.faction, dueTurn)) continue;
        if (!opStillHasEnemyObjectives(state, def)) continue;
        const liveAxes = def.axes
            .map((axis) => ({
                ...axis,
                objectives: axis.objectives.filter((osid) => {
                    const controller = getPoliticalControllerOSID(state, osid, undefined);
                    return isOperationObjectiveHostile(state, def.faction, controller);
                }),
            }))
            .filter((axis) => axis.objectives.length > 0);
        if (liveAxes.length === 0) continue;
        const warnings = validateOpAtInjection({
            name: def.name,
            faction: def.faction,
            axes: liveAxes.map((a) => ({ axis_id: a.axis_id, brigades: a.brigades, objectives: a.objectives, staging_osid: a.staging_osid })),
            staging_osid: def.staging_osid,
        }, state, undefined, cmd);
        if (hasBlockingOpInjectionWarnings(warnings)) continue;
        const authorization = peekHistoricalOperationAuthorizationStatus(state, {
            kind: 'army_hq',
            faction: def.faction,
            corpsId: def.primary_corps,
            operationName: def.name,
        });
        if (authorization === 'declined') continue;
        // Codex P2 on #776: the op must be buildable now (roster able to meet the attack floor and
        // launch feasibility), or the reservation would hold the corps' generic offensives for a
        // window in which nothing can launch, freezing that front. buildOperation writes no state;
        // its elite loans and restages are applied only by the injection path after it succeeds.
        const built = buildOperation({ ...def, axes: liveAxes }, state, turn, adjacency);
        if ('failure' in built) continue;
        return true;
    }
    return false;
}

/**
 * ADR-0005 v3.0 Phase B — inject eligible Army HQ operations.
 *
 * Runs as the `inject-army-hq-operations` war-phase step, immediately AFTER
 * `inject-queued-operations` and BEFORE `check-triggered-operations`. Iterates the
 * Army-HQ-promoted defs (Krivaja-95, Farz 95) in sorted army_hq_op_id
 * order; injects the FIRST def that clears the frequency gate (Phase C) and the same
 * launch gates the regular triggered path uses. On injection it:
 *   - builds the op via the shared buildOperation machinery,
 *   - composes the full ArmyHqOpId ("ahq:<faction>:<year>:<marker>") and sets
 *     op.army_hq_op_id + a state.military.army_hq_operations entry,
 *   - assigns the commander via def.faction (D5 — NOT hardcoded 'RS'),
 *   - increments army_hq_last_op_turn[faction] + army_hq_op_count_by_year[faction][year]
 *     (Phase C),
 *   - applies Phase D recovery-suppression to the anchor + participants.
 *
 * Fully gated by ENABLE_TG_ARMY_HQ_OPS — early-returns (no read/write) when off, so the
 * flag-off path is byte-identical. Returns names of newly injected ops.
 */
export function injectArmyHqOperations(state: GameState, adjacency?: ReadonlyMap<string, readonly string[]>): string[] {
    if (!ENABLE_TG_ARMY_HQ_OPS) return [];
    const turn = state.meta?.turn ?? 0;
    const cc = state.military.corps_command;
    if (!cc) return [];

    const injected: string[] = [];

    // Sorted by army_hq_op_id marker for deterministic injection order; inject first eligible.
    const armyHqDefs = TRIGGERED_OPS
        .filter((d): d is TriggeredOpDef & { army_hq_op_id: string } => !!d.army_hq_op_id)
        .sort((a, b) => strictCompare(a.army_hq_op_id, b.army_hq_op_id));

    for (const def of armyHqDefs) {
        // October 1995 general ceasefire (council fix 3): closed channel, definition kept.
        if (isFactionBoundByOct1995Ceasefire(state, def.faction)) continue;
        // Already accepted (one shot per def)?
        if (state.military.triggered_operations_accepted?.[def.name]) continue;

        // Permanently declined (3 strikes)?
        const declineInfo = state.military.declined_operations?.[def.name];
        if (declineInfo && declineInfo.decline_count >= MAX_DECLINE_COUNT) continue;
        if (declineInfo && (turn - declineInfo.declined_turn) < REOFFER_COOLDOWN_TURNS) continue;

        // Trigger condition (existing canonical floor preserved by promotion).
        if (!def.trigger(state, turn)) continue;

        // Phase C frequency gate: 52-turn cooldown + once-per-year-bucket ceiling.
        if (!armyHqFrequencyGateOpen(state, def.faction, turn)) continue;

        // Authored-op precedence S1: the objective checks come before the slot check, so the trace
        // records the true blocker (an op whose objectives were already taken is not "blocked by
        // the corps").
        // Stale offer with no enemy objectives left?
        if (!opStillHasEnemyObjectives(state, def)) {
            recordWatchedOperationTrace(state, def, turn, {
                launch_status: 'not_launched',
                blocker_code: 'already_owned_objectives',
            });
            continue;
        }

        // Resolve live axes (objectives still enemy-held).
        const liveAxes = def.axes
            .map((axis) => ({
                ...axis,
                objectives: axis.objectives.filter((osid) => {
                    const controller = getPoliticalControllerOSID(state, osid, undefined);
                    return isOperationObjectiveHostile(state, def.faction, controller);
                }),
            }))
            .filter((axis) => axis.objectives.length > 0);
        if (liveAxes.length === 0) {
            recordWatchedOperationTrace(state, def, turn, {
                launch_status: 'not_launched',
                blocker_code: 'already_owned_objectives',
            });
            continue;
        }
        const effectiveDef = { ...def, axes: liveAxes };

        // Primary corps must have a free concurrent operation slot. Like the ordinary
        // triggered path, an unrelated probe in another slot does not suppress the op.
        // S1: an op already in recovery does not hold the slot, the same rule the commander
        // loop uses when it starts generic operations.
        // §14.10c (override ruling Q5): waits while the President's explicit hold forbids new plans.
        if (corpsHoldForbidsNewPlans(state, def.primary_corps, turn)) {
            recordWatchedOperationTrace(state, def, turn, { launch_status: 'not_launched', blocker_code: 'presidential_stance_hold' });
            continue;
        }
        const primaryCmd = cc[def.primary_corps];
        if (!primaryCmd || !hasAvailableSlotIgnoringRecovery(primaryCmd, activeCorpsBrigadeCount(state, def.primary_corps))) {
            recordWatchedOperationTrace(state, def, turn, {
                launch_status: 'not_launched',
                blocker_code: 'active_primary_corps',
            });
            continue;
        }

        // Validate before building (mirror regular path's blocking checks).
        const validatable: ValidatableOpDef = {
            name: effectiveDef.name,
            faction: effectiveDef.faction,
            axes: liveAxes.map(a => ({ axis_id: a.axis_id, brigades: a.brigades, objectives: a.objectives, staging_osid: a.staging_osid })),
            staging_osid: effectiveDef.staging_osid,
        };
        const trigWarnings = validateOpAtInjection(validatable, state, undefined, primaryCmd);
        collectOpInjectionWarnings(state, trigWarnings);
        if (hasBlockingOpInjectionWarnings(trigWarnings)) continue;

        const authorization = ensureHistoricalOperationAuthorizationReview(state, {
            kind: 'army_hq',
            faction: effectiveDef.faction,
            corpsId: effectiveDef.primary_corps,
            operationName: effectiveDef.name,
        });
        if (authorization === 'pending' || authorization === 'declined') continue;

        const result = buildOperation(effectiveDef, state, turn, adjacency);
        if ('failure' in result) continue;

        retaskTriggeredEliteLoans(state, result.eliteRetasks, effectiveDef, turn);
        deployTriggeredEliteLoans(state, result.eliteLoans, effectiveDef, turn);
        restageTriggeredEliteLoans(state, result.eliteRestages);

        // Compose the canonical ArmyHqOpId and tag the op.
        const year = armyHqScenarioYear(turn);
        const ahqId: ArmyHqOpId = `ahq:${def.faction}:${year}:${def.army_hq_op_id}`;
        result.op.army_hq_op_id = ahqId;

        // Pre-stage participants toward staging (shared with regular path).
        prestageBrigadesForTriggeredOp(state, effectiveDef);

        // Inject into the anchor's (primary) corps; corps slot bookkeeping unaffected
        // beyond the active op push, per ADR §Army HQ Operations storage note.
        primaryCmd.active_operations.push(result.op);
        // D5: commander assigned via def.faction (NOT hardcoded 'RS') — unblocks ARBiH ops.
        assignOperationCommander(state, result.op, def.primary_corps, def.faction);
        primaryCmd.stance = 'offensive';

        // Record the Army HQ operation entity (separate from corps slot bookkeeping).
        const anchorBrigade = result.op.axes?.[0]
            ? getAnchorBrigade(result.op.axes[0])
            : result.op.participating_brigades[0];
        const ahqOp: ArmyHqOperation = {
            id: ahqId,
            faction_id: def.faction,
            name: def.name,
            anchor_corps_id: def.primary_corps as FormationId,
            donor_corps_ids: [],
            status: 'planning',
            formed_on_turn: turn,
            scenario_year: year,
        };
        if (!state.military.army_hq_operations) state.military.army_hq_operations = {};
        state.military.army_hq_operations[ahqId] = ahqOp;

        // Phase C: increment both frequency trackers at injection.
        if (!state.military.army_hq_last_op_turn) state.military.army_hq_last_op_turn = {};
        state.military.army_hq_last_op_turn[def.faction] = turn;
        if (!state.military.army_hq_op_count_by_year) state.military.army_hq_op_count_by_year = {};
        if (!state.military.army_hq_op_count_by_year[def.faction]) state.military.army_hq_op_count_by_year[def.faction] = {};
        state.military.army_hq_op_count_by_year[def.faction][year] =
            (state.military.army_hq_op_count_by_year[def.faction][year] ?? 0) + 1;

        // Phase D: mark anchor + participants for cohesion-recovery suppression while the
        // Army HQ op is active. Cohesion drift zeroes only POSITIVE drift for these brigades
        // (never clamps below the faction floor — see cohesion_drift.ts). Suppress for the
        // op's planning + max lifecycle window.
        const formations = state.military.formations ?? {};
        const suppressUntil = turn + ARMY_HQ_OP_COOLDOWN_TURNS; // conservative: bounded by 1-year window
        const participantIds = new Set<FormationId>(result.op.participating_brigades);
        if (anchorBrigade) participantIds.add(anchorBrigade as FormationId);
        for (const bid of [...participantIds].sort(strictCompare)) {
            const f = formations[bid];
            if (!f) continue;
            (f as { tg_recovery_suppressed_until_turn?: number }).tg_recovery_suppressed_until_turn = suppressUntil;
        }

        // Track acceptance (also keeps the regular triggered path from re-considering).
        if (!state.military.triggered_operations_accepted) state.military.triggered_operations_accepted = {};
        state.military.triggered_operations_accepted[def.name] = turn;

        injected.push(def.name);
        // ADR §Army HQ Operations frequency cap: at most one Army HQ op injected per faction
        // per gate window — break after the first eligible injection (anchor corps now busy,
        // trackers updated; subsequent same-faction defs fail the gate next turn).
        break;
    }

    return injected;
}

/** Exported for testing. */
export const _TRIGGERED_OPS = TRIGGERED_OPS;

export function isTriggeredHistoricalOperationForFaction(
    operationName: string,
    faction: FactionId,
): boolean {
    return TRIGGERED_OPS.some((def) =>
        def.name === operationName
        && def.faction === faction,
    );
}
