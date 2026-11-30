/** Early-war pipeline steps (militia emergence, JNA dissolution, pool population, etc.). Extracted from turn_pipeline.ts (R7). */

import { loadSettlementGraph } from '../../map/settlements.js';
import { buildSidToMunFromSettlements, buildOsidToMunFromReverseMap } from '../../scenario/oob_early_war_entry.js';
import { updateCapabilityProfiles } from '../../state/capability_progression.js';
import { GameState, type FactionId } from '../../state/game_state.js';
import { strictCompare } from '../../state/validateGameState.js';
import { evaluateEvents } from '../events/evaluate_events.js';
import {
    getActiveFormationSpawnDirective,
    isFormationSpawnDirectiveActive,
    reinforceBrigadesFromPools,
    spawnFormationsFromPools
} from '../formation_spawn.js';
import {
    countBilateralFlips,
    countTerritorialIncidents,
    ensureRbihHrhbState,
    updateAllianceValue
} from '../early_war/alliance_update.js';
import { runAuthorityDegradation } from '../early_war/authority_degradation.js';
import { checkAndApplyCeasefire } from '../early_war/bilateral_ceasefire.js';
import { buildSettlementsByMun, runControlStrain } from '../early_war/control_strain.js';
import { runDisplacementHooks } from '../early_war/displacement_hooks.js';
import { runJNATransition } from '../early_war/jna_transition.js';
import { updateMilitiaEmergence } from '../early_war/militia_emergence.js';
import { updateMixedMunicipalitiesList } from '../early_war/mixed_municipality.js';
import { runPoolPopulation } from '../early_war/pool_population.js';
import { checkAndApplyWashington } from '../early_war/washington_agreement.js';
import { activateCorpsForTurn } from '../early_war/activate_corps.js';
import { computeSiegeState } from '../early_war/compute_siege_state.js';
import { promoteFormations } from '../early_war/promote_formations.js';
import type { NamedPhase, TurnContext } from '../turn_pipeline_types.js';
import {
    getOrLoadOperationalEdges,
    getOrLoadOperationalMapping,
    getSiegeStateCache,
    setSiegeStateCache,
    loadRecruitmentCatalog,
} from '../turn_pipeline_types.js';

/**
 * Phase C: Peace phase entry gating (former Phase I Specification, retired when War_Specification_v0_9_0.md replaced it; ROADMAP Phase C).
 * Peace phase execution occurs only when referendum_held and current_turn >= war_start_turn.
 * Phase 0 must remain the only runner before war_start_turn; use state pipeline for phase_0.
 */
export function isEarlyWarAllowed(state: GameState): boolean {
    const meta = state.meta;
    if (!meta.referendum_held) return false;
    const warStart = meta.war_start_turn;
    if (warStart === undefined || warStart === null) return false;
    return meta.turn >= warStart;
}

export function assertNoAoRInEarlyWar(state: GameState): void {
    const factions = state.factions ?? [];
    for (const faction of factions) {
        if (faction.areasOfResponsibility && faction.areasOfResponsibility.length > 0) {
            throw new Error(`Peace phase forbids AoR assignment; faction ${faction.id} has AoR entries`);
        }
    }
}

/** Pre-war and early-war turn steps. */
export const earlyWarPhases: NamedPhase[] = [
    {
        name: 'evaluate-events',
        run: (context) => {
            const turn = context.state.meta.turn;
            const result = evaluateEvents(context.state, context.rng, turn, context.input.eventDefinitions ?? []);
            context.report.events_fired = result.fired;
        }
    },
    {
        name: 'militia-emergence',
        run: (context) => {
            context.report.militia_emergence = updateMilitiaEmergence(context.state);
        }
    },
    {
        name: 'compute-siege-state',
        run: async (context) => {
            const _phase = context.state.meta.phase;
            if (_phase !== 'war') return;
            if (context.state.meta.recruitment_mode !== 'bottom_up') return;
            try {
                const [opData, edges] = await Promise.all([
                    getOrLoadOperationalMapping(context),
                    getOrLoadOperationalEdges(context),
                ]);
                if (!opData?.operationalToCanonical || !edges?.length) return;
                // Build adjacency map from operational edges
                const { buildOsidAdjacency } = await import('../combat/osid_adjacency.js');
                const adjacency = buildOsidAdjacency(edges);
                // Build osidToMun: first build sidToMun from the settlement graph
                const graph = context.input.settlementGraph ?? (await loadSettlementGraph());
                const sidToMun = buildSidToMunFromSettlements(graph.settlements);
                const osidToMun = buildOsidToMunFromReverseMap(opData.operationalToCanonical, sidToMun);
                const siegeRatios = computeSiegeState(context.state, adjacency, osidToMun);
                setSiegeStateCache(context, { siegeRatios });
            } catch {
                // Operational data optional — skip siege computation when unavailable
            }
        }
    },
    {
        name: 'pool-population',
        run: async (context) => {
            const graph = context.input.settlementGraph ?? (await loadSettlementGraph());
            context.report.pool_population = runPoolPopulation(
                context.state,
                graph.settlements,
                context.input.municipalityPopulation1991,
                getSiegeStateCache(context)?.siegeRatios
            );
        }
    },
    // S4 (rulings §1, §134.2a): `minority-militia-decay`, `early-war-bot-posture` and
    // `minority-erosion` are retired. turn_pipeline.ts runs only the six bottom-up steps
    // of this list, so they never ran.
    {
        name: 'early-brigade-reinforcement',
        run: (context) => {
            if (!isFormationSpawnDirectiveActive(context.state)) return;
            context.report.early_brigade_reinforcement = reinforceBrigadesFromPools(context.state);
        }
    },
    {
        name: 'formation-spawn',
        run: async (context) => {
            const directive = getActiveFormationSpawnDirective(context.state);
            if (!directive) return;
            const kind = directive.kind === 'both' || directive.kind === 'militia' ? 'brigade' : (directive.kind ?? 'brigade');
            let canonicalToOperational: import('../../data/operational_data.js').CanonicalToOperationalMap | undefined;
            try {
                const opData = await getOrLoadOperationalMapping(context);
                canonicalToOperational = opData.canonicalToOperational;
            } catch {
                // Operational data missing; spawn without location_osid (legacy)
            }
            context.report.formation_spawn = spawnFormationsFromPools(context.state, {
                factionFilter: null,
                munFilter: null,
                maxPerMun: null,
                customTags: [],
                applyChanges: true,
                formationKind: kind,
                municipalityHqSettlement: context.input.municipalityHqSettlement ?? undefined,
                historicalNameLookup: context.input.historicalNameLookup ?? undefined,
                historicalCorpsLookup: context.input.historicalCorpsLookup ?? undefined,
                historicalOobIdLookup: context.input.historicalOobIdLookup ?? undefined,
                historicalEquipmentClassLookup: context.input.historicalEquipmentClassLookup ?? undefined,
                population1991ByMun: context.input.municipalityPopulation1991 ?? undefined,
                canonicalToOperational
            }, getSiegeStateCache(context)?.siegeRatios);
        }
    },
    {
        name: 'activate-corps',
        run: async (context) => {
            const _phase2 = context.state.meta.phase;
            if (_phase2 !== 'war') return;
            if (context.state.meta.recruitment_mode !== 'bottom_up') return;
            const currentTurn = context.state.meta.turn ?? 0;
            const catalog = await loadRecruitmentCatalog(context.input.dataBaseDir);
            if (!catalog) return;
            activateCorpsForTurn(
                context.state,
                catalog.corps,
                currentTurn,
                undefined, // sidToMun: skip presence check in pipeline (RS already exists; RBiH/HRHB create regardless)
                catalog.municipality_hq_settlement
            );
        },
    },
    {
        name: 'promote-formations',
        run: async (context) => {
            const _phase3 = context.state.meta.phase;
            if (_phase3 !== 'war') return;
            if (context.state.meta.recruitment_mode !== 'bottom_up') return;
            const currentTurn = context.state.meta.turn ?? 0;
            const catalog = await loadRecruitmentCatalog(context.input.dataBaseDir);
            if (!catalog) return;
            promoteFormations(context.state, currentTurn, catalog.brigades);
        },
    },
    {
        name: 'early-alliance-update',
        run: (context) => {
            // Peace-phase §4.8: Initialize rbih_hrhb_state if not present (backward compatible)
            ensureRbihHrhbState(context.state);
            // Update mixed municipalities list
            updateMixedMunicipalitiesList(context.state);
            // Per-turn alliance value update (skip when scenario set enable_rbih_hrhb_dynamics: false)
            if (context.state.meta.enable_rbih_hrhb_dynamics !== false) {
                context.report.alliance_update = updateAllianceValue(context.state);
            }
        }
    },
    {
        name: 'early-ceasefire-check',
        run: (context) => {
            // Peace-phase §4.8: Evaluate bilateral ceasefire preconditions
            context.report.ceasefire_check = checkAndApplyCeasefire(context.state);
        }
    },
    {
        name: 'early-washington-check',
        run: (context) => {
            // Peace-phase §4.8: Evaluate Washington Agreement preconditions (requires ceasefire state)
            context.report.washington_check = checkAndApplyWashington(context.state);
        }
    },
    {
        name: 'capability-update',
        run: (context) => {
            // System 10: Update capability profiles by year so control flip can use capability-weighted effectiveness
            updateCapabilityProfiles(context.state);
        }
    },
    {
        name: 'early-control-flip',
        run: (context) => {
            // Canonical path: Peace phase no longer performs control flips.
            // Political control changes are resolved in War phase attack resolution only.
            if (context.state.meta.phase !== 'war') return;
            context.report.control_flip = {
                flips: [],
                municipalities_evaluated: 0,
                control_events: []
            };
        }
    },
    {
        name: 'bilateral-flip-count',
        run: (context) => {
            // Peace-phase §4.8: Count bilateral RBiH–HRHB flips (feeds next turn's alliance update)
            const flips = context.report.control_flip?.flips ?? [];
            context.report.bilateral_flip_count = countBilateralFlips(context.state, flips);
            context.report.territorial_incident_count = countTerritorialIncidents(context.state, flips);
        }
    },
    {
        name: 'displacement-hooks',
        run: (context) => {
            const controlFlipReport = context.report.control_flip ?? {
                flips: [],
                municipalities_evaluated: 0,
                control_events: []
            };
            context.report.displacement_hooks = runDisplacementHooks(
                context.state,
                context.state.meta.turn,
                controlFlipReport,
                context.input.municipalityPopulation1991
            );
        }
    },
    {
        name: 'control-strain',
        run: async (context) => {
            const graph = context.input.settlementGraph ?? (await loadSettlementGraph());
            const byMun = buildSettlementsByMun(graph.settlements);
            context.report.war_control_strain = runControlStrain(context.state, context.state.meta.turn, byMun);
        }
    },
    {
        name: 'authority-update',
        run: (context) => {
            context.report.authority_degradation = runAuthorityDegradation(context.state);
        }
    },
    {
        name: 'jna-transition',
        run: (context) => {
            context.report.war_jna_transition = runJNATransition(context.state);
        }
    }
];
