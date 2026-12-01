import { describe, it, expect } from 'vitest';
import { warPhases } from '../src/sim/turn_phases/war_phases.js';
import { warPhaseReconciliationSteps } from '../src/sim/turn_phases/war_phase_reconciliation_steps.js';
import { warPhaseNegotiationSteps } from '../src/sim/turn_phases/war_phase_negotiation_steps.js';
import { warPhaseBriefingSteps } from '../src/sim/turn_phases/war_phase_briefing_steps.js';

describe('war-phase step ordering', () => {
    const stepNames = warPhases.map(p => p.name);

    /** Assert step A comes before step B in the pipeline. */
    function assertBefore(a: string, b: string) {
        const idxA = stepNames.indexOf(a);
        const idxB = stepNames.indexOf(b);
        expect(idxA, `${a} not found in steps`).toBeGreaterThanOrEqual(0);
        expect(idxB, `${b} not found in steps`).toBeGreaterThanOrEqual(0);
        expect(idxA, `${a} (idx ${idxA}) must come before ${b} (idx ${idxB})`).toBeLessThan(idxB);
    }

    it('critical ordering invariants hold', () => {
        // Sectors must be partitioned before corps directives are generated
        assertBefore('partition-corps-front-sectors', 'generate-bot-corps-orders');

        // SE9: sector intel is re-keyed to this turn's sector ids right after the partition,
        // before any reader (the corps commanders, attack resolution) and before the end-of-turn derive.
        assertBefore('partition-corps-front-sectors', 'rekey-sector-intel');
        assertBefore('rekey-sector-intel', 'generate-bot-corps-orders');
        assertBefore('rekey-sector-intel', 'resolve-attack-orders');
        assertBefore('rekey-sector-intel', 'derive-sector-intel');

        // Corps directives must exist before brigade AI evaluates them
        assertBefore('generate-bot-corps-orders', 'generate-bot-brigade-orders');

        // Brigade orders must be generated before attacks are resolved
        assertBefore('generate-bot-brigade-orders', 'resolve-attack-orders');

        // Column movement must be processed before general brigade movement
        assertBefore('osid-column-movement', 'apply-brigade-movement');

        // Attacks must resolve before displacement from conquered territory
        assertBefore('resolve-attack-orders', 'displace-enemy-territory');

        // Attack results must feed back into sector offensive tracking
        assertBefore('resolve-attack-orders', 'update-sector-offensive-results');

        // Operation casualties must be attributed after attacks resolve
        assertBefore('resolve-attack-orders', 'attribute-operation-casualties');

        // ADR-0005 v3.0: Army HQ ops inject after queued ops and before triggered ops
        assertBefore('inject-queued-operations', 'inject-army-hq-operations');
        assertBefore('inject-army-hq-operations', 'check-triggered-operations');

        // STOP-OP presidential lever: player halts apply right after author-op injection
        // (one ordering neighbourhood). #106 step-order fix: apply-op-halts runs BEFORE
        // inject-op-directive so a same-turn STOP-OP frees brigades/slot the REQUEST-OP
        // directive can then reuse. Halts also apply before attacks resolve.
        assertBefore('inject-authored-operations', 'apply-op-halts');
        assertBefore('apply-op-halts', 'inject-op-directive');
        assertBefore('apply-op-halts', 'resolve-attack-orders');

        // REQUEST-OP presidential lever: player directives inject AFTER apply-op-halts
        // (#106) and BEFORE the commander loop so the engine-built directed op is live the
        // same turn.
        assertBefore('inject-op-directive', 'ai-corps-decisions');

        // REPLACE-CO presidential lever: CO replacements apply in the same player-lever
        // neighbourhood, after the op-injection steps and BEFORE the commander loop so the
        // new CO is in command the same turn.
        assertBefore('inject-op-directive', 'apply-co-replacements');
        assertBefore('apply-co-replacements', 'ai-corps-decisions');
        assertBefore('apply-autonomy-transition', 'generate-bot-corps-orders');
        // Posture model option 2: stance matters resolve after the autonomy transition
        // (so a level change is seen) and before the bot pass applies any hold.
        assertBefore('apply-autonomy-transition', 'resolve-stance-matters');
        assertBefore('resolve-stance-matters', 'generate-bot-corps-orders');
        // The level-1 stance order holds through the turn and is cleared last.
        assertBefore('clear-displacement-event-log', 'clear-player-ordered-stances');
        expect(stepNames[stepNames.length - 1]).toBe('clear-player-ordered-stances');
        assertBefore('generate-bot-corps-orders', 'generate-level1-op-proposals');

        // §6 phase order (ruling 2026-11-17): the one base owner (computeDimensionBaseValues,
        // through recomputeDimensionBases) runs at three fixed points. (a) at turn start, after
        // the store exists and before events read it; (b) mid-turn after evaluate-events;
        // (c) directly after compute-negotiation-capital, before the Dayton menu is priced.
        assertBefore('ensure-negotiation-state', 'refresh-dimension-bases-turn-start');
        assertBefore('refresh-dimension-bases-turn-start', 'update-event-readiness');
        assertBefore('update-event-readiness', 'evaluate-events');
        assertBefore('evaluate-events', 'compute-dimension-bases');
        assertBefore('compute-negotiation-capital', 'refresh-dimension-bases');
        assertBefore('refresh-dimension-bases', 'evaluate-dayton-trigger');
        expect(stepNames.indexOf('refresh-dimension-bases')).toBe(stepNames.indexOf('compute-negotiation-capital') + 1);

        // Event truth must update JNA lifecycle before phantom/operation reconciliation.
        assertBefore('evaluate-events', 'jna-transition');
        assertBefore('jna-transition', 'jna-phantom-withdrawals');

        // Live operation rosters must be reconciled before sector offensives advance
        assertBefore('jna-phantom-withdrawals', 'reconcile-live-operation-truth');
        assertBefore('reconcile-live-operation-truth', 'inject-player-pre-planned-operations');
        assertBefore('inject-player-pre-planned-operations', 'advance-sector-offensives');

        // Warlord friction and officer maturity run after officer succession
        assertBefore('officer-succession', 'check-warlord-friction');
        assertBefore('officer-succession', 'update-faction-officer-maturity');

        // SpatialContext: pre-combat after data load, post-combat after attack resolution
        assertBefore('supply-osid', 'compute-spatial-context-pre-combat');
        assertBefore('compute-spatial-context-pre-combat', 'enclave-resilience');
        assertBefore('resolve-attack-orders', 'compute-spatial-context-post-combat');
        assertBefore('compute-spatial-context-post-combat', 'attribute-operation-casualties');

        // Final sector truth must be rebuilt after late writers and final front refresh
        assertBefore('recruitment', 'reconcile-final-sector-truth');
        assertBefore('ongoing-mobilization', 'reconcile-final-sector-truth');
        assertBefore('tick-elite-loans', 'reconcile-final-sector-truth');
        assertBefore('rederive-osid-front-segments', 'reconcile-final-sector-truth');
        assertBefore('reconcile-final-operation-truth', 'reconcile-final-sector-truth-after-ops');
        assertBefore('reconcile-final-sector-truth-after-ops', 'repair-active-elite-deployment-after-final-topology');
        assertBefore('repair-active-elite-deployment-after-final-topology', 'final-distribute-brigades-to-front');
        assertBefore('final-distribute-brigades-to-front', 'seal-final-sector-truth-after-distribution');
        expect(stepNames.filter(name => name.startsWith('assert-'))).toEqual([]);
    });

    it('has no duplicate step names', () => {
        const seen = new Set<string>();
        for (const name of stepNames) {
            expect(seen.has(name), `duplicate step name: ${name}`).toBe(false);
            seen.add(name);
        }
    });

    it('reconciles elite-loan operation commitments before orders and combat', () => {
        assertBefore('generate-army-reserve-requests', 'generate-bot-brigade-orders');
        assertBefore('generate-army-reserve-requests', 'resolve-attack-orders');
        assertBefore('generate-bot-brigade-orders', 'resolve-attack-orders');
        assertBefore('resolve-attack-orders', 'tick-elite-loans');
    });

    it('reconciles elite-loan operation commitments without spatial context', () => {
        const step = warPhases.find(candidate => candidate.name === 'generate-army-reserve-requests');
        const state = {
            meta: { phase: 'war', turn: 10 },
            military: {
                formations: {
                    elite: {
                        id: 'elite',
                        elite_loan_state: { on_loan: true, loaned_to_corps: 'receiving_corps' },
                    },
                },
                corps_command: {
                    receiving_corps: {
                        active_operations: [{
                            name: 'Operation Test',
                            phase: 'execution',
                            participating_brigades: ['line'],
                            axes: [{ assigned_brigades: ['line'] }],
                        }],
                    },
                },
            },
        };

        step!.run({ state } as any);

        const operation = state.military.corps_command.receiving_corps.active_operations[0];
        expect(operation.participating_brigades).toEqual(['elite', 'line']);
        expect(operation.axes[0].assigned_brigades).toEqual(['elite', 'line']);
    });

    it('extracted helper families compose into contiguous ordered slices', () => {
        const helperFamilies = [
            warPhaseReconciliationSteps,
            warPhaseNegotiationSteps,
            warPhaseBriefingSteps,
        ];

        for (const family of helperFamilies) {
            const familyNames = family.map(step => step.name);
            const firstIdx = stepNames.indexOf(familyNames[0]);
            expect(firstIdx, `missing first family step ${familyNames[0]}`).toBeGreaterThanOrEqual(0);
            expect(stepNames.slice(firstIdx, firstIdx + familyNames.length)).toEqual(familyNames);
        }
    });

    it('step count is stable', () => {
        // The authoritative count is the assertion at the end of this test (196 at time of writing);
        // the "+1 from ..." history below is a partial log, not a running total. Update the assertion
        // and add a line here if steps are intentionally added/removed.
        // +1 from check-victory-conditions (war termination, 2026-03-15).
        // +1 from compute-negotiation-capital (negotiation system, 2026-03-15).
        // +1 from evaluate-peace-plans (peace plan events, 2026-03-15).
        // +1 from update-patron-pressure (patron pressure system, 2026-03-15).
        // +1 from hv-integration (Washington Agreement + HV brigades, 2026-03-15).
        // +1 from assign-brigades-to-subsegments (v0.3.3 AoR sub-segment assignment, 2026-03-16).
        // +1 from update-smuggling-routes (v0.4.3 economy & war production, 2026-03-16).
        // +1 from check-warlord-friction (v0.4.4 officer experience & weight of command, 2026-03-16).
        // +1 from update-faction-officer-maturity (v0.4.4 officer experience & weight of command, 2026-03-16).
        // +2 from ai-army-decisions + ai-corps-decisions (v0.4.5 AI command layer, 2026-03-16).
        // +1 from check-heroic-stand (v0.4.4 officer experience integration, 2026-03-16).
        // +1 from distribute-brigades-to-front (brigade front distribution, 2026-03-17).
        // +1 from evaluate-army-hq-gathering (v0.4.7 army HQ gathering, 2026-03-17).
        // +1 from return-displaced-brigades (periodic home return march, 2026-03-17).
        // +1 from ai-war-dispatches (war dispatches from outside perspectives, 2026-03-18).
        // +1 from ai-corps-dialogue (officers who talk back — cosmetic flavor, 2026-03-18).
        // +1 from rederive-osid-front-segments (refresh front edges after all control mutations, 2026-03-19).
        // +1 from activate-corps (war-phase corps activation for late-starting corps like hvo_central_bosnia)
        // +1 from recompute-sector-combat-ratings (refresh after bot corps rearranges/renumbers sectors)
        // +1 from assemble-command-briefing (sim-side briefing collector)
        // +1 from update-event-readiness (v0.6.0 pressure system readiness tick before evaluate-events)
        // +1 from compute-dimension-bases (strategic dimension base values after events)
        // +1 from offensive-paramilitary-detect (v0.6.5 Drina valley offensive sweep)
        // +1 from recall-drifted-brigades (prevent brigade drift far from home)
        // +1 from reroute-pool-surplus (transfer manpower from exhausted to deficit municipalities)
        // +1 from pool-war-weariness-decay (desertion/draft evasion/emigration drain on pool.available)
        // +1 from compute-spatial-context-pre-combat (SpatialContext Phase 0: cached spatial snapshot)
        // +1 from compute-spatial-context-post-combat (SpatialContext Phase 0: post-combat refresh)
        // +1 from reevaluate-weakened-operations (abort degenerate ops after brigade losses)
        // +1 from check-brigade-dissolution-post-combat (second pass after morale-drift catches post-combat threshold crossings)
        // +1 from commander-correct-march-orders (override wrong-destination march orders after bot corps orders)
        // 153 → 148: steps removed during v0.8 commander intelligence + sector truth overhaul
        // +1 from compute-combat-effective-brigades (v0.8.2 Phase 3 hardening, before evaluate-peace-plans)
        // +1 from decay-officer-interpretation-state (v0.8.3 Phase 3: cowed expiry + event cleanup)
        // +1 from apply-autonomy-transition (v0.8.4 Phase A: autonomy state + pending level commit)
        // +1 from generate-player-stance-recommendations (v0.8.4 Phase C: formula AI stance for player faction)
        // +1 from generate-level1-proposals (v0.8.4 Phase C: Level 1 Assisted stance proposals)
        // +1 from generate-level1-op-proposals (v0.8.4 Phase D: Level 1 Assisted op-planning proposals)
        // +1 from reconcile-final-sector-truth (final end-of-turn sector authority rebuild)
        // +1 from reconcile-live-operation-truth (live operation roster cleanup before sector offensives advance)
        // +1 from reconcile-final-operation-truth (final end-of-turn operation authority rebuild)
        // +1 from reconcile-final-sector-truth-after-ops (final sector authority refresh after op truth)
        // +1 from final-distribute-brigades-to-front (late physical dispersion plus serialization-only final sector seal)
        // +1 from seal-final-sector-truth-after-distribution (serialization-only sector seal even when distributor skips)
        // +1 from assert-final-operation-lifecycle (late lifecycle seal after final reconciliation)
        // +1 from evaluate-dayton-trigger (DG1: Dayton trigger ownership moved to pipeline, 2026-04-14)
        // +1 from update-stranded-brigade-lifecycle (DG2: stranded brigade lifecycle owner, 2026-04-14)
        // +1 from evaluate-rupture-consequences (DG5: sensitive-history rupture contract, 2026-04-14)
        // +1 from cleanup-expired-event-modifiers (v0.9.0 Consequence System, 2026-04-22)
        // +1 from apply-guerrilla-attrition (v0.9.0 Consequence System, 2026-04-22)
        // +1 from snapshot-alliance-at-turn-start (issue #13 zone posture inertia, 2026-04-23)
        // +1 from bilateral-flip-count-war (issue #23 fix A: war-phase bilateral counter, 2026-04-27)
        // +1 from apply-resolved-opportunity-decisions (LANE B Phase 2 Operation Opportunity MVP, 2026-05-01)
        // +1 from evaluate-operation-opportunities (LANE B Phase 1 substrate, 2026-05-01)
        // +1 from apply-bot-opportunity-decisions (LANE B Phase 2 deterministic bot decisions, 2026-05-01)
        // +1 from generate-level1-opportunity-proposals (LANE B Phase 2 player review surface, 2026-05-01)
        // +1 from evaluate-army-co-transitions (LANE-NIGHTSHIFT-A4-ARMY-CO-ROSTER-PERSONALITIES, 93c75b1d, 2026-05-06)
        // +1 from apply-army-directive-interpretation (LANE-NIGHTSHIFT-A3-ARMY-LEVEL-ORDER-INTERPRETATION, c8ff93d8, 2026-05-06)
        // +1 from produce-political-directive (LANE-NIGHTSHIFT-B1-POLITICAL-DIRECTIVE-PRODUCER-INFRA, 44053a32, 2026-05-06)
        // +1 from clear-displacement-event-log (LANE-NIGHTSHIFT-V093-LANE-D-CONTENT-V2-PATH-A, 834f59f9, 2026-05-08)
        // +1 from apply-siege-morale-drain (LANE-NIGHTSHIFT-SRK-SIEGE-DEFENDER-MORALE-PHASE-1, 2026-05-08; runs after morale-drift, default-off shadow flag SIEGE_MORALE_DRAIN_ENABLED)
        // +1 from resolve-counter-offers (B3 negotiation counter-offer docket, 2026-05-17)
        // -1 from consolidate-rear-pockets removed (2026-05-28; paramilitaries handle isolated pockets)
        // +1 from inject-army-hq-operations (ADR-0005 v3.0 Army HQ ops, flag-gated ENABLE_TG_ARMY_HQ_OPS, 2026-05-29)
        // +1 from promote-og-to-division (ADR-0006 ARBiH OG→Division promotion, flag-gated ENABLE_TG_OG_PROMOTION, 26ac5ada, 2026-05-29).
        //        Step is unconditionally present in the pipeline; the handler early-returns when the flag is off.
        // +1 from inject-authored-operations (Free War Phase 4 author-new-op, #67, 2026-06-01).
        //        Adjacent to inject-queued-operations; DETERMINISM EARLY-OUT — performs ZERO
        //        state mutation when no corps has a pending_authored_op (never set in headless
        //        scenarios), so the step is byte-identical-inert on all baselines.
        // +1 from apply-op-halts (STOP-OP presidential lever, Presidential Command Model 1/N, 2026-06-01).
        //        Adjacent to inject-authored-operations; DETERMINISM EARLY-OUT — performs ZERO
        //        state mutation when no corps has a pending_op_halt (never set in headless
        //        scenarios), so the step is byte-identical-inert on all baselines.
        // +1 from inject-op-directive (REQUEST-OP presidential lever, Presidential Command Model 2/N, 2026-06-01).
        //        After apply-op-halts (#106 step-order fix); DETERMINISM EARLY-OUT —
        //        performs ZERO state mutation when no corps has a pending_op_directive (never set
        //        in headless scenarios), so the step is byte-identical-inert on all baselines.
        // +1 from apply-co-replacements (REPLACE-CO presidential lever, Presidential Command Model 3/N, 2026-06-01).
        //        In the player-lever neighbourhood, after inject-op-directive and before the
        //        commander loop; DETERMINISM EARLY-OUT — performs ZERO state mutation when no
        //        corps has a pending_co_replacement (never set in headless scenarios), so the
        //        step is byte-identical-inert on all baselines.
        // +1 from observe-threshold-flags (observer-flag writer, decision #3, 2026-06-07).
        //        After evaluate-events; writes only informational observer flags, gated by the
        //        default-off ENABLE_OBSERVER_THRESHOLD_FLAGS — calibration-flat (OSID-identical).
        // +1 from refresh-sarajevo-lifeline-cache (#271 stale-cache fix, 2026-06-07).
        //        After supply resolution, before the first lifeline consumer; rewrites only
        //        sarajevo_state.lifeline, gated by default-off ENABLE_SARAJEVO_LIFELINE —
        //        byte-identical-inert on all flag-off baselines.
        // +1 from apply-force-launch-consequences (FORCE-LAUNCH presidential lever patron cost, #327, 2026-06-08).
        //        After advance-sector-offensives; charges the faction-asymmetric patron_confidence
        //        price for a force-launch over a SHOWN commander objection. DETERMINISM EARLY-OUT —
        //        performs ZERO state mutation when no active op carries an un-charged
        //        force-launch-over-objection (was_force_launched is never set on the bot/headless
        //        path), so the step is byte-identical-inert on all baselines.
        // +1 from formation-spawn (War-turn pool-to-formation directive executor, 2026-07-07).
        //        After reroute-pool-surplus and before brigade-reinforcement so stranded eligible
        //        pools can materialize deterministically before reinforcement consumes them.
        //        DETERMINISM EARLY-OUT: performs ZERO state mutation when no active
        //        formation_spawn_directive is present.
        // +1 from inject-player-pre-planned-operations, before operation lifecycle
        // advancement so accepted player operations share headless timing.
        // -4 assertion steps; Engine Invariants section 1 now runs one barrier after the pipeline.
        // +1 from jna-transition (event-backed JNA withdrawal lifecycle projection).
        // -1 from consolidating offensive paramilitary detection into the bounded sweep path.
        // -1 from removing rear-pocket-consolidation from the production pipeline.
        // +1 from apply-brcko-tactical-group-relocation (Brčko defense lever part 2,
        // flag-gated AWWV_BRCKO_TACTICAL_GROUP, default OFF, 2026-08-11).
        // +1 from repair-active-elite-deployment-after-final-topology: restores
        // movement ownership if final topology invalidates a live loan assignment.
        // +1 from admit-authored-pre-planned-reinforcements (bdc69939f, "restore Srebrenica
        // operation convergence"). That commit added the step and did not move this pin,
        // so 189 has been stale since. Named here rather than silently bumped: this
        // assertion's whole value is the changelog above it, and a bare re-bless would
        // have recorded a count without recording what changed. Verified the step is
        // pre-existing rather than introduced by the current lane — warPhases.length is
        // 190 at base commit e24ec2e15 as well.
        // +1 from prestage-deferred-historical-elites: emits the dated Main Staff
        // concentration march before column movement consumes it.
        // +1: current-turn-aware fatigue recovery runs after attack resolution.
        // +1 from ensure-negotiation-state (2026-11-06, live = headless): creates the
        //        negotiation/strategic-dimension store before update-event-readiness when a
        //        headless start has none, so turn-1 event dimension shifts are not dropped.
        // +1 from enforce-dayton-imposition (2026-11-07, owner: a declined Dayton is imposed
        //        after 4 weeks); no-op unless negotiation.dayton_decline exists.
        // +1 from resolve-stance-matters (2026-11-12, posture model option 2): resolves last
        //        turn's corps/OG stance matters before the bot pass; live president only.
        // +1 from clear-player-ordered-stances (2026-11-12, finding S4): turn-end clear of
        //        CorpsCommandState.player_ordered_stance; touches only corps that carry it.
        // +1 from apply-corps-reorganisation (2026-11-13, 7th Corps Phase A): dated brigade
        //        transfers / corps retirement after activate-corps; inert without events.
        // +1 from enforce-oct1995-ceasefire (2026-11-14, council fix 3): directly after
        //        evaluate-events; inert unless the October 1995 ceasefire was accepted.
        // -2 from retiring produce-political-directive and apply-army-directive-interpretation
        //        (2026-11-16, freeze cut B3: the political-directive chain).
        // -3 from retiring update-siege-counters, apply-siege-morale-drain and
        //        apply-siege-bombardment-attrition (2026-11-17, §6 panel: siege counters,
        //        siege defender morale drain and passive bombardment attrition).
        // -1 from retiring evaluate-humanitarian-convoys (2026-11-16, F1i §6 panel:
        //        humanitarian convoys are not modelled in 1.0).
        // +1 from refresh-dimension-bases-turn-start (2026-11-17, §6 phase-order ruling): the
        //        base owner at turn start, after ensure-negotiation-state and before
        //        update-event-readiness, so events see between-turn writes; skipped on the
        //        first war turn.
        // +1 from refresh-dimension-bases (2026-11-17, §6 phase-order ruling): the base owner
        //        directly after compute-negotiation-capital, before evaluate-dayton-trigger, so
        //        the Dayton menu and the turn boundary see the turn's plan, patron and capital writes.
        // -2 from retiring compute-supply-reserves and update-smuggling-routes (2026-11-17,
        //        Fable consult 6: the supply-reserve economy is not modelled in 1.0).
        // +1 from rekey-sector-intel (2026-11-15, SE9): directly after the partition; moves last
        //        turn's sector intel to this turn's sector ids by stable key.
        // -1 from retiring generate-player-stance-recommendations (2026-11-24, lane C s6): a second
        //        stance pass for the player at autonomy 1 that overwrote the staff stance computed in
        //        generate-bot-corps-orders (live RS a1 left the headless war at turn 1).
        // +1 from pocket-fall (2026-11-25, 8-seat §6 ruling D1): directly after update-displacement,
        //        after every control writer; records an enclave fall's civilian outcome (A9 P0-A).
        // -1 from retiring update-enclave-integrity (2026-11-30, F1i-1/2, rulings §6, §134.2a):
        //        its only reader was its own previous political.enclaves record (behaviour-neutral, §142.4).
        // -1 from retiring sync-front-segments (2026-12-01, SD2, rulings §151, schema 45): legacy
        //        computeFrontEdges found no edge on any campaign turn, so it only wrote an empty map.
        expect(stepNames.length).toBe(190);
        expect(stepNames).not.toContain('sync-front-segments');
        expect(stepNames).not.toContain('generate-player-stance-recommendations');
        expect(stepNames).not.toContain('compute-supply-reserves');
        expect(stepNames).not.toContain('update-smuggling-routes');
        expect(stepNames).not.toContain('produce-political-directive');
        expect(stepNames).not.toContain('apply-army-directive-interpretation');
        expect(stepNames).not.toContain('update-siege-counters');
        expect(stepNames).not.toContain('apply-siege-morale-drain');
        expect(stepNames).not.toContain('apply-siege-bombardment-attrition');
        expect(stepNames).not.toContain('evaluate-humanitarian-convoys');
    });
});
