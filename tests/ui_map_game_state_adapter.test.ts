import assert from 'node:assert';
import { test } from 'vitest';

import {
    buildFactionStrategicObjectiveViews,
    parseGameState,
} from '../src/ui/map/data/GameStateAdapter.js';
import type { LoadedGameState } from '../src/ui/map/data/types.js';
import { deriveInboxItems } from '../src/ui/map/data/inboxItems.js';
import {
    buildPresidentialDecisionRoomView,
    buildReserveRequestPresentation,
} from '../src/ui/map/data/presidentialDecisionRoom.js';
import { buildReserveRequestSummary } from '../src/ui/map/data/reserveRequestPresentation.js';
import { setLocale } from '../src/ui/map/i18n/index.js';
import { isHeldOg } from '../src/ui/map/utils/heldOg.js';
import { extractWarData } from '../src/ui/warroom/data/war_data_extractor.js';
import { getOperationalSitrepView } from '../src/ui/shared/operational_sitrep_views.js';
import { setOpsecFromOpsOverride } from '../src/sim/combat/opsec_from_ops.js';
import { readFileSync } from 'node:fs';

test('B4 defines canonical strategic-objective and reserve-request read models', () => {
    const adapterSource = readFileSync(
        new URL('../src/ui/map/data/GameStateAdapter.ts', import.meta.url),
        'utf8',
    );
    const reservePresentationSource = readFileSync(
        new URL('../src/ui/map/data/reserveRequestPresentation.ts', import.meta.url),
        'utf8',
    );

    assert.ok(adapterSource.includes('export function buildFactionStrategicObjectiveViews'));
    assert.ok(reservePresentationSource.includes('export function buildReserveRequestPresentation'));
});

test('B4 exposes four RBiH strategic objectives with command ownership and sparse truth', () => {
    const state = {
        player_faction: 'RBiH',
        turn: 20,
        formations: [
            { id: 'arbih_1st_corps', faction: 'RBiH', name: '1st Corps', kind: 'corps' },
        ],
        strategicDimensions: {
            RBiH: {
                territorial_legitimacy: { base_value: 40, event_modifier: -5, effective_value: 35 },
                military_credibility: { base_value: 64, event_modifier: 8, effective_value: 72 },
                internal_cohesion: { base_value: 55, event_modifier: 0, effective_value: 55 },
            },
        },
        operationalSitrep: { front: { engagedCount: 2, exposedCount: 1 } },
        operations: [{
            corps_id: 'arbih_1st_corps', corps_name: '1st Corps', faction: 'RBiH',
            name: 'operation_sarajevo_relief', display_name: 'Sarajevo Relief', phase: 'execution',
            participating_brigade_count: 3,
        }],
        pendingReserveRequests: [{
            request_id: 'reserve_alpha', corps_id: 'arbih_1st_corps', faction: 'RBiH',
            reason: 'defensive_gap', priority: 82, severityBand: 'critical', travel_hops: 2,
            description: 'Thin line', suggested_brigade_id: 'arbih_guards', turn_requested: 20,
        }],
        allControlEvents: [
            { turn: 20, settlementId: 'op:test:lost', from: 'RBiH', to: 'RS', mechanism: 'combat' },
        ],
        war_alliance_rbih_hrhb: 0.42,
    } as unknown as LoadedGameState;

    const objectives = buildFactionStrategicObjectiveViews(state);

    assert.equal(objectives.length, 4);
    assert.deepEqual(objectives[0], {
        id: 'state_survival',
        title: 'Protect state survival',
        status: 'critical',
        trend: 'worsening',
        responsibleCommand: '1st Corps',
        currentCommitment: '2 front contacts / 1 thinly held',
        nextLever: {
            owner: 'decision_room',
            label: 'Review reserve commitment',
            available: true,
            navigationTarget: {
                kind: 'decision-room',
                lens: 'command',
                cardId: 'command:elite-deploy:reserve_alpha',
            },
        },
        lastConsequence: 'Week 20: territorial control was lost.',
    });
    assert.deepEqual(objectives[1], {
        id: 'military_credibility',
        title: 'Build military credibility',
        status: 'secure',
        trend: 'improving',
        responsibleCommand: '1st Corps',
        currentCommitment: '1 active operation committing 3 brigades',
        nextLever: {
            owner: 'army_hq',
            label: 'Review Army HQ briefing',
            available: true,
            navigationTarget: { kind: 'army-hq-corps-briefing', corpsId: 'arbih_1st_corps' },
        },
        lastConsequence: null,
    });
    assert.deepEqual(objectives[2], {
        id: 'international_standing',
        title: 'Preserve international standing',
        status: 'unreported',
        trend: 'unreported',
        responsibleCommand: 'Presidency',
        currentCommitment: null,
        nextLever: {
            owner: 'decision_room',
            label: 'No international-standing decision due',
            available: false,
            navigationTarget: { kind: 'decision-room', lens: 'decision' },
        },
        lastConsequence: null,
    });
    assert.equal(objectives[3]?.id, 'internal_cohesion');
    assert.equal(objectives[3]?.currentCommitment, 'RBiH-HRHB alliance at 42%');
});

test('war-summary commitment pluralizes brigade count independently of operation count', () => {
    const state = {
        player_faction: 'RBiH',
        turn: 20,
        formations: [{ id: 'arbih_1st_corps', faction: 'RBiH', name: '1st Corps', kind: 'corps' }],
        strategicDimensions: {
            RBiH: {
                military_credibility: { base_value: 64, event_modifier: 0, effective_value: 64 },
            },
        },
        operations: [{
            corps_id: 'arbih_1st_corps', corps_name: '1st Corps', faction: 'RBiH',
            name: 'operation_test', display_name: 'Test Operation', phase: 'execution',
            participating_brigade_count: 1,
        }],
    } as unknown as LoadedGameState;

    const objective = buildFactionStrategicObjectiveViews(state)
        .find((view) => view.id === 'military_credibility');

    assert.equal(objective?.currentCommitment, '1 active operation committing 1 brigade');
});

test('strategic-objective levers route only decisions that affect their political dimension', () => {
    const state = {
        player_faction: 'RBiH',
        turn: 20,
        formations: [],
        strategicDimensions: { RBiH: {} },
        pendingEventDecisions: [{
            event_id: 'coalition_zulu',
            event_title: 'Coalition choice',
            faction: 'RBiH',
            turn_fired: 20,
            requires_player_response: false,
            response_options: [{
                id: 'answer',
                label: 'Answer',
                effects: [],
                dimension_shifts: [{ faction: 'RBiH', dimension: 'internal_cohesion', delta: 5 }],
            }],
        }, {
            event_id: 'coalition_alpha',
            event_title: 'Earlier coalition choice',
            faction: 'RBiH',
            turn_fired: 20,
            requires_player_response: false,
            response_options: [{
                id: 'answer',
                label: 'Answer',
                effects: [],
                dimension_shifts: [{ faction: 'RBiH', dimension: 'internal_cohesion', delta: -2 }],
            }],
        }],
    } as unknown as LoadedGameState;

    const objectives = buildFactionStrategicObjectiveViews(state);
    const international = objectives.find((objective) => objective.id === 'international_standing');
    const cohesion = objectives.find((objective) => objective.id === 'internal_cohesion');

    assert.deepEqual(international?.nextLever, {
        owner: 'decision_room',
        label: 'No international-standing decision due',
        available: false,
        navigationTarget: { kind: 'decision-room', lens: 'decision' },
    });
    assert.deepEqual(cohesion?.nextLever, {
        owner: 'presidential_inbox',
        label: 'Review internal-cohesion decision',
        available: true,
        navigationTarget: { kind: 'inbox', itemId: 'event:coalition_alpha' },
    });
});

test('strategic-objective levers do not claim unrelated pending decisions can affect an objective', () => {
    const state = {
        player_faction: 'RS',
        turn: 20,
        formations: [],
        strategicDimensions: { RS: {} },
        pendingEventDecisions: [{
            event_id: 'unrelated_choice',
            event_title: 'Unrelated choice',
            faction: 'RS',
            turn_fired: 20,
            response_options: [{ id: 'answer', label: 'Answer', effects: [{ kind: 'alliance_change', delta: -0.1 }] }],
        }],
    } as unknown as LoadedGameState;

    const patron = buildFactionStrategicObjectiveViews(state)
        .find((objective) => objective.id === 'patron_confidence');
    const cohesion = buildFactionStrategicObjectiveViews(state)
        .find((objective) => objective.id === 'internal_cohesion');

    assert.deepEqual(patron?.nextLever, {
        owner: 'decision_room',
        label: 'No patron-confidence decision due',
        available: false,
        navigationTarget: { kind: 'decision-room', lens: 'decision' },
    });
    assert.deepEqual(cohesion?.nextLever, {
        owner: 'decision_room',
        label: 'No internal-cohesion decision due',
        available: false,
        navigationTarget: { kind: 'decision-room', lens: 'decision' },
    });
});

test('B4 reserve presentation names the command, sector, candidate, effect, and opportunity cost', () => {
    const request = {
        request_id: 'reserve_alpha', corps_id: 'arbih_1st_corps', faction: 'RBiH',
        reason: 'defensive_gap', priority: 82, severityBand: 'critical', travel_hops: 2,
        description: 'Thin line', suggested_brigade_id: 'arbih_guards', turn_requested: 20,
    } as NonNullable<LoadedGameState['pendingReserveRequests']>[number];
    const state = {
        formations: [
            { id: 'arbih_1st_corps', faction: 'RBiH', name: '1st Corps', kind: 'corps' },
            {
                id: 'arbih_guards', faction: 'RBiH', name: 'Guards Brigade', kind: 'brigade',
                readiness: 'ready', location_osid: 'op:visoko:visoko_2',
                eliteLoanState: {
                    on_loan: false, loaned_to_corps: null, loan_start_turn: null,
                    turns_deployed: 0, in_cooldown: false, permanently_degraded: false,
                    current_episode_id: null,
                },
            },
        ],
        corpsFrontSectors: [{
            sector_id: 'sector:sarajevo:north', corps_id: 'arbih_1st_corps',
            corps_name: '1st Corps', display_name: 'Sarajevo North', faction: 'RBiH',
        }],
    } as unknown as LoadedGameState;

    assert.deepEqual(
        buildReserveRequestPresentation(state, request, { 'op:visoko:visoko_2': 'Visoko' }),
        {
            requestingCommand: '1st Corps',
            recipientSector: 'Sarajevo North',
            recipient: '1st Corps - Sarajevo North',
            candidateForce: 'Guards Brigade',
            donorCommand: 'No staff report',
            sourcePosition: 'Visoko',
            readiness: 'Ready',
            travelTime: 'about 1 week travel',
            expectedEffect: 'Anchor the thinnest OG-front line and stabilize local defensive depth.',
            weakenedPosition: 'No staff report',
            opportunityCost: '0 ready reserve formations remain; Visoko loses this immediate strategic-reserve fallback.',
            severity: 'Immediate Army Need',
        },
    );
});

test('B4 reserve presentation keeps genuinely absent request details unreported', () => {
    const request = {
        request_id: 'reserve_sparse', corps_id: 'missing_corps', faction: 'RBiH',
        reason: 'unknown', priority: 40, severityBand: 'routine', travel_hops: -1,
        description: '', suggested_brigade_id: null, turn_requested: 20,
    } as NonNullable<LoadedGameState['pendingReserveRequests']>[number];
    const state = { formations: [], corpsFrontSectors: [] } as unknown as LoadedGameState;

    assert.deepEqual(buildReserveRequestPresentation(state, request), {
        requestingCommand: 'No staff report',
        recipientSector: 'No staff report',
        recipient: 'No staff report',
        candidateForce: 'No staff report',
        donorCommand: 'No staff report',
        sourcePosition: 'No staff report',
        readiness: 'No staff report',
        travelTime: 'No staff report',
        expectedEffect: 'No staff report',
        weakenedPosition: 'No staff report',
        opportunityCost: 'No staff report',
        severity: 'Reserve Review',
    });
});

test('reserve transfer sentences respect the active BCS locale', () => {
    const request = {
        request_id: 'reserve_bcs', corps_id: 'arbih_1st_corps', faction: 'RBiH',
        reason: 'defensive_gap', priority: 82, severityBand: 'critical', travel_hops: 2,
        description: 'Thin line', suggested_brigade_id: 'arbih_guards', turn_requested: 20,
    } as NonNullable<LoadedGameState['pendingReserveRequests']>[number];
    const state = {
        formations: [
            { id: 'arbih_1st_corps', faction: 'RBiH', name: '1st Corps', kind: 'corps' },
            { id: 'arbih_2nd_corps', faction: 'RBiH', name: '2nd Corps', kind: 'corps' },
            {
                id: 'arbih_guards', faction: 'RBiH', name: 'Guards Brigade', kind: 'brigade',
                corps_id: 'arbih_2nd_corps', readiness: 'ready', location_osid: 'op:visoko:visoko_2',
                eliteLoanState: {
                    on_loan: false, loaned_to_corps: null, loan_start_turn: null,
                    turns_deployed: 0, in_cooldown: false, permanently_degraded: false,
                    current_episode_id: null,
                },
            },
        ],
        corpsFrontSectors: [{
            sector_id: 'sector:sarajevo:north', corps_id: 'arbih_1st_corps',
            corps_name: '1st Corps', display_name: 'Sarajevo North', faction: 'RBiH',
        }],
    } as unknown as LoadedGameState;

    setLocale('bcs', undefined);
    try {
        const presentation = buildReserveRequestPresentation(
            state,
            request,
            { 'op:visoko:visoko_2': 'Visoko' },
        );
        const summary = buildReserveRequestSummary(presentation);

        assert.match(presentation.weakenedPosition, /na položaju Visoko/);
        assert.doesNotMatch(presentation.weakenedPosition, /\sat\s/);
        assert.doesNotMatch(summary, /\b(?:from|to|Weakened position)\b|\sat\s/);
    } finally {
        setLocale('en', undefined);
    }
});

test('parseGameState extracts deterministic order lists and events', () => {
    const parsed = parseGameState({
  meta: { turn: 7, phase: 'war' },
  military: {
    formations: {
            b2: { faction: 'RS', name: 'B2', kind: 'brigade', readiness: 'active', cohesion: 60, status: 'active', created_turn: 1, tags: [] },
            b1: { faction: 'RBiH', name: 'B1', kind: 'brigade', readiness: 'active', cohesion: 70, status: 'active', created_turn: 1, tags: [] }
        },
    brigade_attack_orders: [
            { brigade_id: 'b2', target_settlement_id: 'S3' },
            { brigade_id: 'b1', target_settlement_id: 'S1' }
        ],
    brigade_movement_orders: {
            b2: { destination_sids: ['S4', 'S3'] },
            b1: { destination_sids: ['S2'] }
        }
  } as any,
  political: {
    control_events: [
            { turn: 7, settlement_id: 'S2', from: 'RS', to: 'RBiH', mechanism: 'phase_ii_attack', mun_id: 'foo' },
            { turn: 6, settlement_id: 'S1', from: null, to: 'RS', mechanism: 'war', mun_id: 'bar' }
        ],
    political_controllers: { S1: 'RBiH' }
  } as any,
});

    assert.strictEqual(parsed.attackOrders.length, 2);
    assert.strictEqual(parsed.attackOrders[0].brigadeId, 'b1');
    assert.strictEqual(parsed.movementOrdersSettlement?.[0]?.brigadeId, 'b1');
    assert.deepStrictEqual(parsed.movementOrdersSettlement?.[0]?.targetSettlementIds, ['S2']);
    assert.strictEqual(parsed.recentControlEvents.length, 2);
    assert.strictEqual(parsed.recentControlEvents[0].turn, 6);
});

test('parseGameState preserves meta.player_faction in LoadedGameState', () => {
    const parsed = parseGameState({
  meta: { turn: 1, phase: 'war', player_faction: 'RS' },
  military: {
    formations: {}
  } as any,
  political: {
    political_controllers: {}
  } as any,
});
    assert.strictEqual(parsed.player_faction, 'RS');
});

test('parseGameState preserves absent formation condition fields as unreported', () => {
    const parsed = parseGameState({
        meta: { turn: 1, phase: 'war' },
        military: {
            formations: {
                sparse: { faction: 'RBiH', name: 'Sparse Brigade', kind: 'brigade', readiness: 'active', status: 'active', created_turn: 1, tags: [] },
            },
        },
        political: {
            political_controllers: {},
        },
    });

    const sparse = parsed.formations.find((formation) => formation.id === 'sparse');
    assert.strictEqual(sparse?.cohesion, undefined);
    assert.strictEqual(sparse?.fatigue, undefined);
});

test('parseGameState preserves explicit empty officer roster source', () => {
    const parsedEmpty = parseGameState({
        meta: { turn: 1, phase: 'war' },
        military: {
            formations: {},
            named_officer_data: [],
            named_officers: {},
        } as any,
        political: {
            political_controllers: {},
        } as any,
    });
    const parsedMissing = parseGameState({
        meta: { turn: 1, phase: 'war' },
        military: {
            formations: {},
        } as any,
        political: {
            political_controllers: {},
        } as any,
    });

    assert.deepStrictEqual(parsedEmpty.namedOfficerData, []);
    assert.strictEqual(parsedMissing.namedOfficerData, undefined);
});

test('parseGameState records which combat summary fields were source-reported', () => {
    const parsed = parseGameState({
        meta: { turn: 4, phase: 'war' },
        military: {
            formations: {
                corps_1: {
                    faction: 'RBiH',
                    name: '1st Corps',
                    kind: 'corps',
                    readiness: 'active',
                    status: 'active',
                    created_turn: 1,
                    tags: [],
                    combat_summary: { battles_fought: 2 },
                },
            },
        },
        political: {
            political_controllers: {},
        },
    });

    const corps = parsed.formations.find((formation) => formation.id === 'corps_1');
    assert.deepStrictEqual(corps?.combatSummary?.reportedFields, ['battles_fought']);
    assert.strictEqual(corps?.combatSummary?.total_casualties_taken, 0);
});

test('parseGameState keeps sparse brigade history combat fields unreported', () => {
    const parsed = parseGameState({
        meta: { turn: 4, phase: 'war' },
        military: {
            formations: {
                sparse_brigade: {
                    faction: 'RBiH',
                    name: 'Sparse Brigade',
                    kind: 'brigade',
                    readiness: 'active',
                    status: 'active',
                    created_turn: 1,
                    tags: [],
                    brigade_history: { battles_fought: 3 },
                },
            },
        },
        political: {
            political_controllers: {},
        },
    });

    const brigade = parsed.formations.find((formation) => formation.id === 'sparse_brigade');
    assert.deepStrictEqual(brigade?.combatSummary?.reportedFields, ['battles_fought']);
    assert.strictEqual(brigade?.combatSummary?.total_casualties_taken, 0);
    assert.strictEqual(brigade?.combatSummary?.win_rate, 0);
});

test('parseGameState marks formation casualty split provenance', () => {
    const parsed = parseGameState({
        meta: { turn: 4, phase: 'war' },
        military: {
            casualty_ledger: {
                RBiH: {
                    per_formation: {
                        ledger_brigade: { killed: 3, wounded: 8, missing_captured: 1 },
                    },
                },
            },
            formations: {
                ledger_brigade: {
                    faction: 'RBiH',
                    name: 'Ledger Brigade',
                    kind: 'brigade',
                    readiness: 'active',
                    status: 'active',
                    created_turn: 1,
                    tags: [],
                },
                derived_brigade: {
                    faction: 'RBiH',
                    name: 'Derived Brigade',
                    kind: 'brigade',
                    readiness: 'active',
                    status: 'active',
                    created_turn: 1,
                    tags: [],
                    brigade_history: { battles_fought: 1, total_casualties_taken: 100 },
                },
                unreported_brigade: {
                    faction: 'RBiH',
                    name: 'Unreported Brigade',
                    kind: 'brigade',
                    readiness: 'active',
                    status: 'active',
                    created_turn: 1,
                    tags: [],
                },
            },
        },
        political: {
            political_controllers: {},
        },
    });

    const ledger = parsed.formations.find((formation) => formation.id === 'ledger_brigade');
    const derived = parsed.formations.find((formation) => formation.id === 'derived_brigade');
    const unreported = parsed.formations.find((formation) => formation.id === 'unreported_brigade');

    assert.strictEqual(ledger?.campaignCasualtySplitProvenance, 'exact_ledger');
    assert.deepStrictEqual([ledger?.campaignKia, ledger?.campaignWia, ledger?.campaignMia], [3, 8, 1]);
    assert.strictEqual(derived?.campaignCasualtySplitProvenance, 'derived_from_total');
    assert.deepStrictEqual([derived?.campaignKia, derived?.campaignWia, derived?.campaignMia], [22, 76, 2]);
    assert.strictEqual(unreported?.campaignCasualtySplitProvenance, 'unreported');
    assert.deepStrictEqual([unreported?.campaignKia, unreported?.campaignWia, unreported?.campaignMia], [undefined, undefined, undefined]);
});

test('parseGameState preserves partial formation casualty ledger fields as unreported', () => {
    const parsed = parseGameState({
        meta: { turn: 4, phase: 'war' },
        military: {
            casualty_ledger: {
                RBiH: {
                    per_formation: {
                        partial_ledger_brigade: { killed: 7 },
                    },
                },
            },
            formations: {
                partial_ledger_brigade: {
                    faction: 'RBiH',
                    name: 'Partial Ledger Brigade',
                    kind: 'brigade',
                    readiness: 'active',
                    status: 'active',
                    created_turn: 1,
                    tags: [],
                },
            },
        },
        political: {
            political_controllers: {},
        },
    });

    const brigade = parsed.formations.find((formation) => formation.id === 'partial_ledger_brigade');
    assert.strictEqual(brigade?.campaignCasualtySplitProvenance, 'exact_ledger');
    assert.deepStrictEqual([brigade?.campaignKia, brigade?.campaignWia, brigade?.campaignMia], [7, undefined, undefined]);
});

test('parseGameState preserves missing battle casualties as unreported in settlement history', () => {
    const parsed = parseGameState({
        meta: { turn: 5, phase: 'war', player_faction: 'RBiH' },
        military: {
            formations: {},
        },
        political: {
            political_controllers: {},
        },
        turn_summaries: [{
            turn: 5,
            battles: [{
                osid: 'op:test:a',
                attacker_faction: 'RS',
                defender_faction: 'RBiH',
                outcome: 'stalemate',
                territory_flipped: false,
            }],
        }],
    } as any);

    assert.deepStrictEqual(parsed.battlesByOsid['op:test:a']?.[0], {
        turn: 5,
        osid: 'op:test:a',
        attacker_faction: 'RS',
        defender_faction: 'RBiH',
        outcome: 'stalemate',
        attacker_casualties: null,
        defender_casualties: null,
        casualties_reported: false,
        territory_flipped: false,
    });
});

test('parseGameState suppresses setup-control battle rows from settlement battle history', () => {
    const parsed = parseGameState({
        meta: { turn: 0, phase: 'war', player_faction: 'RBiH' },
        military: {
            formations: {},
        },
        political: {
            political_controllers: {},
        },
        turn_summaries: [{
            turn: 0,
            mechanism: 'setup_control',
            battles: [{
                osid: 'op:test:setup',
                attacker_faction: 'RS',
                defender_faction: 'RBiH',
                outcome: 'victory',
                territory_flipped: true,
                attacker_casualties: 0,
                defender_casualties: 0,
            }],
        }, {
            turn: 1,
            battles: [{
                osid: 'op:test:combat',
                attacker_faction: 'RS',
                defender_faction: 'RBiH',
                outcome: 'victory',
                territory_flipped: true,
                attacker_casualties: 4,
                defender_casualties: 2,
            }],
        }],
    } as any);

    assert.strictEqual(parsed.battlesByOsid['op:test:setup'], undefined);
    assert.strictEqual(parsed.battlesByOsid['op:test:combat']?.[0]?.turn, 1);
});

test('parseGameState suppresses setup movement and supply rows from settlement history', () => {
    const parsed = parseGameState({
        meta: { turn: 3, phase: 'war', player_faction: 'RBiH' },
        military: {
            formations: {},
        },
        political: {
            political_controllers: {},
        },
        turn_summaries: [{
            turn: 1,
            mechanism: 'setup_control',
            movements: [{
                formation_id: 'setup_bde',
                formation_name: 'setup_bde',
                from_osid: 'op:test:setup_from',
                to_osid: 'op:test:setup_to',
            }],
            supply_transitions: [{
                osid: 'op:test:setup_supply',
                from: 'adequate',
                to: 'critical',
            }],
        }, {
            turn: 2,
            movements: [{
                formation_id: 'live_bde',
                formation_name: 'Live Brigade',
                from_osid: 'op:test:live_from',
                to_osid: 'op:test:live_to',
            }],
            supply_transitions: [{
                osid: 'op:test:live_supply',
                from: 'adequate',
                to: 'strained',
            }],
        }],
    } as any);

    assert.strictEqual(parsed.movementsByOsid['op:test:setup_from'], undefined);
    assert.strictEqual(parsed.movementsByOsid['op:test:setup_to'], undefined);
    assert.strictEqual(parsed.supplyTransitionsByOsid['op:test:setup_supply'], undefined);
    assert.strictEqual(parsed.movementsByOsid['op:test:live_from']?.[0]?.formation_name, 'Live Brigade');
    assert.strictEqual(parsed.movementsByOsid['op:test:live_to']?.[0]?.type, 'arrived');
    assert.deepStrictEqual(parsed.supplyTransitionsByOsid['op:test:live_supply']?.[0], {
        turn: 2,
        from: 'adequate',
        to: 'strained',
    });
});

test('parseGameState does not promote sparse brigade engagements to displayed battle history', () => {
    const parsed = parseGameState({
        meta: { turn: 4, phase: 'war' },
        military: {
            formations: {
                sparse_engagement_brigade: {
                    faction: 'RBiH',
                    name: 'Sparse Engagement Brigade',
                    kind: 'brigade',
                    readiness: 'active',
                    status: 'active',
                    created_turn: 1,
                    tags: [],
                    brigade_history: {
                        engagements: [{ osid: 'op:test:sparse' }],
                    },
                },
                complete_engagement_brigade: {
                    faction: 'RBiH',
                    name: 'Complete Engagement Brigade',
                    kind: 'brigade',
                    readiness: 'active',
                    status: 'active',
                    created_turn: 1,
                    tags: [],
                    brigade_history: {
                        engagements: [{
                            turn: 3,
                            osid: 'op:test:complete',
                            role: 'attacker',
                            outcome: 'victory',
                            casualties_taken: 5,
                            territory_flipped: true,
                        }],
                    },
                },
            },
        },
        political: {
            political_controllers: {},
        },
    });

    const sparse = parsed.formations.find((formation) => formation.id === 'sparse_engagement_brigade');
    const complete = parsed.formations.find((formation) => formation.id === 'complete_engagement_brigade');
    assert.strictEqual(sparse?.recent_engagements, undefined);
    assert.deepStrictEqual(complete?.recent_engagements, [{
        turn: 3,
        osid: 'op:test:complete',
        role: 'attacker',
        outcome: 'victory',
        casualties_taken: 5,
        territory_flipped: true,
    }]);
});

test('parseGameState does not synthesize zero condition metrics for compatibility Army HQ rows', () => {
    const parsed = parseGameState({
        meta: { turn: 4, phase: 'war', player_faction: 'RBiH' },
        military: {
            formations: {
                arbih_1st_corps: {
                    faction: 'RBiH',
                    name: '1st Corps',
                    kind: 'corps',
                    readiness: 'active',
                    status: 'active',
                    created_turn: 1,
                    tags: [],
                },
            },
        },
        political: {
            political_controllers: {},
        },
    });

    const hq = parsed.formations.find((formation) => formation.id === 'arbih_general_staff');
    assert.strictEqual(hq?.kind, 'army_hq');
    assert.strictEqual(hq?.cohesion, undefined);
    assert.strictEqual(hq?.fatigue, undefined);
});

test('parseGameState keeps missing corps_command rows unreported while preserving reported zero strain', () => {
    const parsed = parseGameState({
        meta: { turn: 4, phase: 'war', player_faction: 'RBiH' },
        military: {
            formations: {
                reported_corps: {
                    faction: 'RBiH',
                    name: 'Reported Corps',
                    kind: 'corps',
                    readiness: 'active',
                    status: 'active',
                    created_turn: 1,
                    tags: [],
                },
                missing_corps: {
                    faction: 'RBiH',
                    name: 'Missing Corps',
                    kind: 'corps',
                    readiness: 'active',
                    status: 'active',
                    created_turn: 1,
                    tags: [],
                },
            },
            corps_command: {
                reported_corps: {
                    stance: 'balanced',
                    corps_exhaustion: 0,
                },
            },
        } as any,
        political: {
            political_controllers: {},
        } as any,
    });

    const reported = parsed.formations.find((formation) => formation.id === 'reported_corps');
    const missing = parsed.formations.find((formation) => formation.id === 'missing_corps');

    assert.strictEqual(reported?.commandStrain, 0);
    assert.strictEqual(reported?.commandStrainLabel, 'healthy');
    assert.strictEqual(reported?.corpsExhaustion, 0);
    assert.strictEqual(missing?.commandStrain, undefined);
    assert.strictEqual(missing?.commandStrainLabel, undefined);
    assert.strictEqual(missing?.corpsExhaustion, undefined);
});

test('parseGameState keeps absent officer ratings unreported instead of inventing poor traits', () => {
    const parsed = parseGameState({
        meta: { turn: 1, phase: 'war', player_faction: 'RS' },
        military: {
            formations: {},
            named_officer_data: [
                { id: 'off_unrated', name: 'Unrated Officer', faction: 'RS', rank: 'corps_commander', origin: 'jna' },
            ],
            named_officers: {
                off_unrated: { status: 'active' },
            },
        } as any,
        political: {
            political_controllers: {},
        } as any,
    });

    const officer = parsed.namedOfficerData?.find((entry) => entry.id === 'off_unrated');
    assert.ok(officer);
    assert.ok(Number.isNaN(officer.competence));
    assert.ok(Number.isNaN(officer.aggressiveness));
    assert.ok(Number.isNaN(officer.defensive_skill));
    assert.ok(Number.isNaN(officer.political_reliability));
    assert.strictEqual(officer.effective_compliance_modifier, undefined);
});

test('parseGameState scopes pending event decisions and review queue to player faction', () => {
    const parsed = parseGameState({
        meta: { turn: 1, phase: 'war', player_faction: 'RBiH' },
        military: {
            formations: {},
            pending_event_decisions: [
                { event_id: 'rs_only', event_title: 'RS Only', turn_fired: 1, faction: 'RS', requires_player_response: true, response_options: [{ id: 'a', label: 'A', effects: [] }] },
                { event_id: 'rbih_required', event_title: 'RBiH Required', turn_fired: 1, faction: 'RBiH', requires_player_response: true, response_options: [{ id: 'b', label: 'B', effects: [] }] },
                { event_id: 'rbih_advisory', event_title: 'RBiH Advisory', turn_fired: 1, faction: 'RBiH', requires_player_response: false, response_options: [] },
            ],
        } as any,
        political: {
            political_controllers: {},
        } as any,
    });

    assert.deepStrictEqual(parsed.pendingEventDecisions?.map((decision) => decision.event_id), ['rbih_required', 'rbih_advisory']);
    assert.strictEqual(parsed.presidentialReviewQueue?.eventDecisionCount, 1);
    assert.deepStrictEqual(
        deriveInboxItems(parsed, null)
            .map((item) => item.id)
            .filter((id) => id.startsWith('event:')),
        ['event:rbih_required', 'event:rbih_advisory'],
    );

    const foreignOnly = parseGameState({
        meta: { turn: 1, phase: 'war', player_faction: 'RBiH' },
        military: {
            formations: {},
            pending_event_decisions: [
                { event_id: 'rs_only', event_title: 'RS Only', turn_fired: 1, faction: 'RS', response_options: [{ id: 'a', label: 'A', effects: [] }] },
            ],
        } as any,
        political: {
            political_controllers: {},
        } as any,
    });
    assert.strictEqual(foreignOnly.pendingEventDecisions, undefined);
    assert.strictEqual(foreignOnly.presidentialReviewQueue, undefined);
    assert.ok(!buildPresidentialDecisionRoomView({ state: foreignOnly }).cards.some((card) => card.id === 'review:pending'));
});

test('parseGameState projects only the player faction command-interpretation record', () => {
    const parsed = parseGameState({
        meta: { turn: 12, phase: 'war', player_faction: 'RBiH' },
        military: {
            formations: {
                arbih_1st_corps: { id: 'arbih_1st_corps', name: '1st Corps', faction: 'RBiH', kind: 'corps' },
                vrs_drina_corps: { id: 'vrs_drina_corps', name: 'Drina Corps', faction: 'RS', kind: 'corps' },
            },
            army_co_decision_traces: {
                RBiH: [
                    { turn: 12, campaign_role: 'PRESS_OFFENSIVE', rationale: 'The Main Staff accepted the offensive intent.' },
                    { turn: 11, campaign_role: 'BALANCE_FRONTS', rationale: 'The Main Staff balanced the fronts.' },
                ],
                RS: [{ turn: 12, campaign_role: 'HOLD_AT_ALL_COSTS', rationale: 'Foreign command rationale.' }],
            },
            army_corps_directives_by_faction: {
                RBiH: {
                    arbih_1st_corps: {
                        corps_id: 'arbih_1st_corps', role: 'secondary', deviated: true,
                        deviation_reason: 'cautious_preference',
                    },
                },
                RS: {
                    vrs_drina_corps: { corps_id: 'vrs_drina_corps', role: 'primary', deviated: false },
                },
            },
            corps_command: {
                arbih_1st_corps: {
                    commander_state: {
                        last_assessment_turn: 12,
                        last_plan_action: 'launched',
                        last_plan_reason: 'Plan ready; operation launched.',
                        decision_trace: { turn: 12, winning_intent_id: 'plan_internal_12', hard_constraints: [] },
                    },
                },
                vrs_drina_corps: {
                    commander_state: {
                        last_assessment_turn: 12,
                        last_plan_action: 'advanced',
                        last_plan_reason: 'Foreign action.',
                    },
                },
            },
        } as any,
        political: { political_controllers: {} } as any,
    });

    assert.deepStrictEqual(parsed.armyCoDecisionTraces, {
        RBiH: [
            { turn: 11, campaign_role: 'BALANCE_FRONTS', rationale: 'The Main Staff balanced the fronts.' },
            { turn: 12, campaign_role: 'PRESS_OFFENSIVE', rationale: 'The Main Staff accepted the offensive intent.' },
        ],
    });
    assert.deepStrictEqual(parsed.armyCorpsDirectives, [{
        corpsId: 'arbih_1st_corps', role: 'secondary', deviated: true,
        deviationReason: 'cautious_preference',
    }]);
    assert.deepStrictEqual(parsed.corpsCommanderActions, [{
        corpsId: 'arbih_1st_corps', turn: 12, action: 'launched',
        reason: 'Plan ready; operation launched.',
    }]);
    assert.ok(!JSON.stringify(parsed.armyCoDecisionTraces).includes('Foreign'));
    assert.ok(!JSON.stringify(parsed.armyCorpsDirectives).includes('vrs_drina_corps'));
    assert.ok(!JSON.stringify(parsed.corpsCommanderActions).includes('vrs_drina_corps'));
});

test('parseGameState extracts canonical front edge and pressure views', () => {
    const parsed = parseGameState({
  meta: { turn: 11, phase: 'war' },
  military: {
    formations: {},
    front_edges: [
            { a: 'S2', b: 'S1', side_a: 'RS', side_b: 'RBiH' },
            { edge_id: 'S3__S4', a: 'S3', b: 'S4', side_a: 'RBiH', side_b: 'HRHB' }
        ],
    war_front_edges_osid: [
            { a: 'op:a', b: 'op:b', side_a: 'RS', side_b: 'RBiH' }
        ],
    front_pressure: {
            S1__S2: { edge_id: 'S1__S2', value: -3, max_abs: 9, last_updated_turn: 11 }
        },
    brigade_front_assignment: {
            b1: 'RBiH__RS__S1__S2',
            b2: null,
        }
  } as any,
  political: {
    political_controllers: {}
  } as any,
});
    assert.ok(parsed.frontEdges && parsed.frontEdges.length === 2);
    assert.strictEqual(parsed.frontEdges?.[0]?.edge_id, 'S1__S2');
    assert.ok(parsed.frontEdgesOsid && parsed.frontEdgesOsid.length === 1);
    assert.strictEqual(parsed.frontEdgesOsid?.[0]?.edge_id, 'op:a__op:b');
    assert.strictEqual(parsed.frontPressureByEdge?.S1__S2?.value, -3);
    assert.strictEqual((parsed as any).brigadeFrontAssignment, undefined);
});

test('parseGameState treats phase_ii as war for formation location_osid', () => { // legacy-phase-term-ok
    const parsed = parseGameState({
  meta: { turn: 5, phase: 'phase_ii' }, // legacy-phase-term-ok
  military: {
    formations: {
            b1: { id: 'b1', faction: 'RS', name: 'B1', kind: 'brigade', location_osid: 'op:mun:xyz', tags: [] },
        }
  } as any,
  political: {
    political_controllers: {}
  } as any,
});
    assert.strictEqual(parsed.phase, 'phase_ii'); // legacy-phase-term-ok
    assert.strictEqual(parsed.formations.length, 1);
    assert.strictEqual(parsed.formations[0].location_osid, 'op:mun:xyz');
    assert.deepStrictEqual(parsed.formations[0].aorSettlementIds, ['op:mun:xyz']);
});

test('parseGameState derives formation home municipality from authoritative origin and home fields before tags', () => {
    const parsed = parseGameState({
        meta: { turn: 5, phase: 'war' },
        military: {
            formations: {
                origin_first: {
                    faction: 'RBiH',
                    name: 'Origin First',
                    kind: 'brigade',
                    tags: ['mun:stale_tag'],
                    origin_mun: 'actual_origin',
                    home_osid: 'op:home_from_osid:cell',
                },
                home_osid_first: {
                    faction: 'RBiH',
                    name: 'Home Osid First',
                    kind: 'brigade',
                    tags: ['mun:stale_tag'],
                    home_osid: 'op:home_from_osid:cell',
                },
                tag_fallback: {
                    faction: 'RBiH',
                    name: 'Tag Fallback',
                    kind: 'brigade',
                    tags: ['mun:tag_home'],
                },
            },
        } as any,
        political: {
            political_controllers: {},
        } as any,
    });

    const byId = new Map(parsed.formations.map((formation) => [formation.id, formation]));
    assert.strictEqual(byId.get('origin_first')?.municipalityId, 'actual_origin');
    assert.strictEqual(byId.get('home_osid_first')?.municipalityId, 'home_from_osid');
    assert.strictEqual(byId.get('tag_fallback')?.municipalityId, 'tag_home');
});

test('parseGameState accepts formations as array', () => {
    const parsed = parseGameState({
  meta: { turn: 1, phase: 'war' },
  military: {
    formations: [
            { id: 'f1', faction: 'RBiH', name: 'F1', kind: 'brigade', tags: [] },
            { id: 'f2', faction: 'RS', name: 'F2', kind: 'brigade', tags: [] },
        ]
  } as any,
  political: {
    political_controllers: {}
  } as any,
});
    assert.strictEqual(parsed.formations.length, 2);
    assert.strictEqual(parsed.formations[0].id, 'f1');
    assert.strictEqual(parsed.formations[1].id, 'f2');
});

test('parseGameState unwraps { state: GameState } wrapper', () => {
    const parsed = parseGameState({
        state: {
  meta: { turn: 3, phase: 'war' },
  military: {
    formations: {}
  } as any,
  political: {
    political_controllers: {}
  } as any,
},
    });
    assert.strictEqual(parsed.turn, 3);
    assert.strictEqual(parsed.phase, 'war');
});

test('parseGameState throws clear error when meta.turn is missing', () => {
    assert.throws(
        () => parseGameState({
  meta: {},
  military: {
    formations: {}
  } as any,
  political: {
    political_controllers: {}
  } as any,
}),
        /meta\.turn must be a number/
    );
});

test('parseGameState derives enclave, mobilization, and sector entrenchment summaries', () => {
    const parsed = parseGameState({
  meta: { turn: 16, phase: 'war', player_faction: 'RBiH' },
  supply_state_by_osid: {
            factions: [
                {
                    faction_id: 'RBiH',
                    by_osid: [
                        { osid: 'op:gorazde:gorazde_2', state: 'critical' },
                        { osid: 'op:gorazde:gorazde_3', state: 'strained' },
                        { osid: 'op:centar_sarajevo:centar_1', state: 'strained' },
                    ],
                },
            ],
        },
  military: {
    formations: {
            rbih_corps: { id: 'rbih_corps', faction: 'RBiH', name: '1st Corps', kind: 'corps', tags: [] },
            b1: {
                id: 'b1',
                faction: 'RBiH',
                corps_id: 'rbih_corps',
                name: '1st Brigade',
                kind: 'brigade',
                status: 'active',
                readiness: 'ready',
                location_osid: 'op:gorazde:gorazde_2',
                entrenchment_turns: 4,
                dig_in_progress: 0.6,
                posture: 'dig_in',
                tags: ['mun:gorazde'],
            },
            b2: {
                id: 'b2',
                faction: 'RBiH',
                corps_id: 'rbih_corps',
                name: '2nd Brigade',
                kind: 'brigade',
                status: 'active',
                readiness: 'ready',
                location_osid: 'op:gorazde:gorazde_3',
                entrenchment_turns: 2,
                dig_in_progress: 0.2,
                posture: 'hold',
                tags: ['mun:gorazde'],
            },
        },
    militia_pools: {
            gorazde: { faction: 'RBiH', available: 1200, committed: 300, exhausted: 100, fatigue: 0 },
            'gorazde:HRHB': { faction: 'HRHB', available: 50, committed: 20, exhausted: 10, fatigue: 0 },
            sarajevo: { faction: 'RBiH', available: 2000, committed: 500, exhausted: 250, fatigue: 0 },
        },
    strategic_reserves: {
            RBiH: 9000,
            HRHB: 1200,
        },
    corps_front_sectors: {
            rbih_sector_1: {
                sector_id: 'rbih_sector_1',
                corps_id: 'rbih_corps',
                faction: 'RBiH',
                opposing_factions: ['RS'],
                edge_ids: ['op:gorazde:gorazde_2__op:rs:foe_1'],
                sub_segments: [{ friendly_osids: ['op:gorazde:gorazde_2', 'op:gorazde:gorazde_3'], enemy_osids: ['op:rs:foe_1'] }],
                assigned_brigade_ids: ['b1', 'b2'],
                reserve_brigade_ids: [],
                density: 1.1,
                threat_ratio: 0.9,
                defensive_power: 500,
            },
        }
  } as any,
  political: {
    political_controllers: {
            'op:gorazde:gorazde_2': 'RBiH',
            'op:gorazde:gorazde_3': 'RBiH',
        },
    enclave_resilience: {
            gorazde: { resilience: 9, isolation_turns: 5, hardening_active: false },
            sarajevo: { resilience: 12, isolation_turns: 9, hardening_active: true },
            zepce: { resilience: 7, isolation_turns: 6, hardening_active: false },
        }
  } as any,
});

    assert.equal(parsed.enclaveResilience?.gorazde?.supply_state, 'critical');
    assert.equal((parsed.enclaveResilience?.gorazde as Record<string, unknown> | undefined)?.airdrop_status, undefined);
    assert.equal(parsed.enclaveResilience?.gorazde?.faction, 'RBiH');
    assert.equal(parsed.enclaveResilience?.sarajevo?.hardening_active, true);
    assert.equal(parsed.enclaveResilience?.zepce, undefined);

    assert.equal(parsed.mobilizationSummary?.RBiH?.total_available, 3200);
    assert.equal(parsed.mobilizationSummary?.RBiH?.total_committed, 800);
    assert.equal(parsed.mobilizationSummary?.RBiH?.total_exhausted, 350);
    assert.equal(parsed.mobilizationSummary?.RBiH?.strategic_reserve, 9000);
    assert.equal(parsed.mobilizationSummary?.RBiH?.top_pools[0]?.mun_id, 'sarajevo');

    assert.equal(parsed.sectorEntrenchmentSummary?.rbih_sector_1?.avgEntrenchment, 3);
    assert.equal(parsed.sectorEntrenchmentSummary?.rbih_sector_1?.avgDigIn, 0.4);
    assert.equal(parsed.sectorEntrenchmentSummary?.rbih_sector_1?.digInCount, 1);
    assert.equal(parsed.sectorEntrenchmentSummary?.rbih_sector_1?.totalCount, 2);
    assert.equal(parsed.sectorEntrenchmentSummary?.rbih_sector_1?.entrenchmentReportCount, 2);
    assert.equal(parsed.sectorEntrenchmentSummary?.rbih_sector_1?.digInReportCount, 2);
});

test('parseGameState preserves partial sector entrenchment reporting provenance', () => {
    const parsed = parseGameState({
        meta: { turn: 0, phase: 'war', player_faction: 'RBiH' },
        military: {
            formations: {
                reported: {
                    id: 'reported',
                    faction: 'RBiH',
                    corps_id: 'rbih_corps',
                    name: 'Reported Brigade',
                    kind: 'brigade',
                    readiness: 'ready',
                    status: 'active',
                    created_turn: 0,
                    entrenchment_turns: 6,
                    dig_in_progress: 0.5,
                    posture: 'dig_in',
                    tags: [],
                },
                sparse: {
                    id: 'sparse',
                    faction: 'RBiH',
                    corps_id: 'rbih_corps',
                    name: 'Sparse Brigade',
                    kind: 'brigade',
                    readiness: 'ready',
                    status: 'active',
                    created_turn: 0,
                    posture: 'hold',
                    tags: [],
                },
            },
            corps_front_sectors: {
                rbih_sector_1: {
                    sector_id: 'rbih_sector_1',
                    corps_id: 'rbih_corps',
                    faction: 'RBiH',
                    edge_ids: [],
                    assigned_brigade_ids: ['reported', 'sparse'],
                    reserve_brigade_ids: [],
                    density: 0,
                    threat_ratio: 0,
                    defensive_power: 0,
                },
            },
        } as any,
        political: { political_controllers: {} } as any,
    });

    assert.equal(parsed.sectorEntrenchmentSummary?.rbih_sector_1?.avgEntrenchment, 6);
    assert.equal(parsed.sectorEntrenchmentSummary?.rbih_sector_1?.avgDigIn, 0.5);
    assert.equal(parsed.sectorEntrenchmentSummary?.rbih_sector_1?.entrenchmentReportCount, 1);
    assert.equal(parsed.sectorEntrenchmentSummary?.rbih_sector_1?.digInReportCount, 1);
    assert.equal(parsed.sectorEntrenchmentSummary?.rbih_sector_1?.totalCount, 2);
});

test('parseGameState keeps missing sector stance unreported', () => {
    const parsed = parseGameState({
        meta: { turn: 0, phase: 'war', player_faction: 'RBiH' },
        factions: [{ id: 'RBiH', profile: { authority: 1, legitimacy: 1, control: 1, logistics: 1, exhaustion: 0 }, areasOfResponsibility: [], supply_sources: [] }],
        military: {
            formations: {},
            militia_pools: {},
            corps_front_sectors: {
                rbih_sector_1: {
                    sector_id: 'rbih_sector_1',
                    corps_id: 'arbih_3rd_corps',
                    faction: 'RBiH',
                    edge_ids: [],
                    assigned_brigade_ids: [],
                    reserve_brigade_ids: [],
                    density: 0,
                    threat_ratio: 0,
                    defensive_power: 0,
                },
            },
        } as any,
        political: { political_controllers: {} } as any,
    });

    assert.equal(parsed.corpsFrontSectors?.[0]?.sector_stance, undefined);
    assert.equal(parsed.corpsFrontSectors?.[0]?.stance_source, undefined);
});

test('parseGameState preserves missing sector tactical and intel metrics as unreported', () => {
    const parsed = parseGameState({
        meta: { turn: 0, phase: 'war', player_faction: 'RBiH' },
        factions: [{ id: 'RBiH', profile: { authority: 1, legitimacy: 1, control: 1, logistics: 1, exhaustion: 0 }, areasOfResponsibility: [], supply_sources: [] }],
        military: {
            formations: {},
            militia_pools: {},
            corps_front_sectors: {
                missing_metrics: {
                    sector_id: 'missing_metrics',
                    corps_id: 'arbih_3rd_corps',
                    faction: 'RBiH',
                    edge_ids: [],
                    assigned_brigade_ids: [],
                    reserve_brigade_ids: [],
                },
                explicit_zero: {
                    sector_id: 'explicit_zero',
                    corps_id: 'arbih_3rd_corps',
                    faction: 'RBiH',
                    edge_ids: [],
                    assigned_brigade_ids: [],
                    reserve_brigade_ids: [],
                    density: 0,
                    threat_ratio: 0,
                    defensive_power: 0,
                    intel_confidence: 1,
                    offensive_signs: false,
                },
            },
            sector_intel: {
                explicit_zero: [{
                    enemy_sector_id: 'enemy_sector',
                    confidence: 1,
                    front_edge_count: 1,
                    strength_category: 'dense',
                }],
            },
        } as any,
        political: { political_controllers: {} } as any,
    });

    const missing = parsed.corpsFrontSectors?.find((sector) => sector.sector_id === 'missing_metrics');
    const explicit = parsed.corpsFrontSectors?.find((sector) => sector.sector_id === 'explicit_zero');

    assert.equal(missing?.density, undefined);
    assert.equal(missing?.threat_ratio, undefined);
    assert.equal(missing?.defensive_power, undefined);
    assert.equal(missing?.intel_confidence, undefined);
    assert.equal(missing?.offensive_signs, undefined);

    assert.equal(explicit?.density, 0);
    assert.equal(explicit?.threat_ratio, 0);
    assert.equal(explicit?.defensive_power, 0);
    assert.equal(explicit?.intel_confidence, 1);
    assert.equal(explicit?.offensive_signs, false);
});

test('parseGameState projects sector intel only from player-owned authoritative reports', () => {
    const rawState = {
        meta: { turn: 16, phase: 'war', player_faction: 'RBiH' },
        factions: [{ id: 'RBiH', profile: { authority: 1, legitimacy: 1, control: 1, logistics: 1, exhaustion: 0 }, areasOfResponsibility: [], supply_sources: [] }],
        military: {
            formations: {},
            militia_pools: {},
            corps_front_sectors: {
                own_reliable: {
                    sector_id: 'own_reliable', corps_id: 'arbih_1st_corps', faction: 'RBiH',
                    edge_ids: [], assigned_brigade_ids: [], reserve_brigade_ids: [], intel_confidence: 1,
                },
                own_low: {
                    sector_id: 'own_low', corps_id: 'arbih_1st_corps', faction: 'RBiH',
                    edge_ids: [], assigned_brigade_ids: [], reserve_brigade_ids: [], intel_confidence: 1,
                },
                own_unknown: {
                    sector_id: 'own_unknown', corps_id: 'arbih_1st_corps', faction: 'RBiH',
                    edge_ids: [], assigned_brigade_ids: [], reserve_brigade_ids: [], intel_confidence: 1,
                },
                own_incomplete: {
                    sector_id: 'own_incomplete', corps_id: 'arbih_1st_corps', faction: 'RBiH',
                    edge_ids: [], assigned_brigade_ids: [], reserve_brigade_ids: [], intel_confidence: 1,
                },
                enemy_sector: {
                    sector_id: 'enemy_sector', corps_id: 'vrs_1st_corps', faction: 'RS',
                    edge_ids: [], assigned_brigade_ids: [], reserve_brigade_ids: [], intel_confidence: 1,
                },
            },
            sector_intel: {
                own_reliable: [
                    { enemy_sector_id: 'enemy_a', confidence: 0.75, front_edge_count: 2, strength_category: 'dense' },
                    { enemy_sector_id: 'enemy_b', confidence: 0.6, front_edge_count: 1, strength_category: 'moderate' },
                    { enemy_sector_id: 'enemy_old', front_edge_count: 0, strength_category: 'unknown' },
                    { enemy_sector_id: 'enemy_malformed', front_edge_count: Number.NaN, strength_category: 'unknown' },
                ],
                own_low: [
                    { enemy_sector_id: 'enemy_c', confidence: 0.2, front_edge_count: 1, strength_category: 'thin' },
                ],
                own_incomplete: [
                    { enemy_sector_id: 'enemy_d', confidence: 0.8, front_edge_count: 1, strength_category: 'dense' },
                    { enemy_sector_id: 'enemy_e', front_edge_count: 1, strength_category: 'unknown' },
                ],
                enemy_sector: [
                    { enemy_sector_id: 'own_reliable', confidence: 0.95, front_edge_count: 2, strength_category: 'fortress' },
                ],
            },
        } as any,
        political: { political_controllers: {} } as any,
    };
    const before = structuredClone(rawState);

    const parsed = parseGameState(rawState);
    const confidenceBySector = Object.fromEntries(
        (parsed.corpsFrontSectors ?? []).map((sector) => [sector.sector_id, sector.intel_confidence]),
    );

    assert.deepEqual(confidenceBySector, {
        own_reliable: 0.6,
        own_low: 0.2,
        own_unknown: undefined,
        own_incomplete: undefined,
        enemy_sector: undefined,
    });
    assert.deepEqual(rawState, before);
});

test('parseGameState keeps missing sector logistics and opsec truth unreported', () => {
    const parsed = parseGameState({
        meta: { turn: 0, phase: 'war', player_faction: 'RBiH' },
        factions: [{ id: 'RBiH', profile: { authority: 1, legitimacy: 1, control: 1, logistics: 1, exhaustion: 0 }, areasOfResponsibility: [], supply_sources: [] }],
        military: {
            formations: {},
            militia_pools: {},
            corps_front_sectors: {
                rbih_sector_1: {
                    sector_id: 'rbih_sector_1',
                    corps_id: 'arbih_3rd_corps',
                    faction: 'RBiH',
                    edge_ids: ['a__b'],
                    assigned_brigade_ids: [],
                    reserve_brigade_ids: [],
                    density: 0,
                    threat_ratio: 0,
                    defensive_power: 0,
                },
            },
        } as any,
        political: { political_controllers: {} } as any,
    });

    assert.equal(parsed.corpsFrontSectors?.[0]?.logistics_priority, undefined);
    assert.equal(parsed.corpsFrontSectors?.[0]?.opsec_active, undefined);
});

test('parseGameState preserves explicit neutral sector logistics and inactive opsec truth', () => {
    const parsed = parseGameState({
        meta: { turn: 0, phase: 'war', player_faction: 'RBiH' },
        factions: [{ id: 'RBiH', profile: { authority: 1, legitimacy: 1, control: 1, logistics: 1, exhaustion: 0 }, areasOfResponsibility: [], supply_sources: [] }],
        military: {
            formations: {},
            militia_pools: {},
            logistics_priority: { RBiH: { a__b: 1 } },
            opsec_sectors: [],
            corps_front_sectors: {
                rbih_sector_1: {
                    sector_id: 'rbih_sector_1',
                    corps_id: 'arbih_3rd_corps',
                    faction: 'RBiH',
                    edge_ids: ['a__b'],
                    assigned_brigade_ids: [],
                    reserve_brigade_ids: [],
                    density: 0,
                    threat_ratio: 0,
                    defensive_power: 0,
                },
            },
        } as any,
        political: { political_controllers: {} } as any,
    });

    assert.equal(parsed.corpsFrontSectors?.[0]?.logistics_priority, 1);
    assert.equal(parsed.corpsFrontSectors?.[0]?.opsec_active, false);
});

test('parseGameState reads effective OPSEC (Fix B, §684): an operation mark shows; a stale stored id does not', () => {
    const makeOpsecState = (stored: string[] | undefined) => ({
        meta: { turn: 5, phase: 'war', player_faction: 'RBiH' },
        factions: [{ id: 'RBiH', profile: { authority: 1, legitimacy: 1, control: 1, logistics: 1, exhaustion: 0 }, areasOfResponsibility: [], supply_sources: [] }],
        military: {
            formations: {},
            militia_pools: {},
            corps_front_sectors: Object.fromEntries(['sector:arbih_3rd_corps:0', 'sector:arbih_3rd_corps:1'].map((id) => [id, {
                sector_id: id,
                corps_id: 'arbih_3rd_corps',
                faction: 'RBiH',
                edge_ids: [`${id}:e`],
                assigned_brigade_ids: [],
                reserve_brigade_ids: [],
                density: 0,
                threat_ratio: 0,
                defensive_power: 0,
            }])),
            corps_command: {
                arbih_3rd_corps: {
                    active_operations: [{
                        name: 'Own Operation', type: 'sector_attack', phase: 'planning', started_turn: 3,
                        phase_started_turn: 3, sector_id: 'sector:arbih_3rd_corps:0', objectives: [], participating_brigades: [],
                    }],
                },
            },
            ...(stored ? { opsec_sectors: stored } : {}),
        } as any,
        political: { political_controllers: {} } as any,
    });
    const opsecById = (stored: string[] | undefined) => Object.fromEntries(
        (parseGameState(makeOpsecState(stored)).corpsFrontSectors ?? []).map((s) => [s.sector_id, s.opsec_active]),
    );
    try {
        setOpsecFromOpsOverride(true);
        assert.deepEqual(opsecById(undefined), { 'sector:arbih_3rd_corps:0': true, 'sector:arbih_3rd_corps:1': false });
        assert.deepEqual(opsecById(['sector:arbih_3rd_corps:7']), { 'sector:arbih_3rd_corps:0': true, 'sector:arbih_3rd_corps:1': false });
        setOpsecFromOpsOverride(false);
        assert.deepEqual(opsecById(undefined), { 'sector:arbih_3rd_corps:0': undefined, 'sector:arbih_3rd_corps:1': undefined });
        assert.deepEqual(opsecById(['sector:arbih_3rd_corps:1']), { 'sector:arbih_3rd_corps:0': false, 'sector:arbih_3rd_corps:1': true });
    } finally {
        setOpsecFromOpsOverride(null);
    }
});

test('parseGameState derives sector entrenchment from current fielded assignment truth', () => {
    const parsed = parseGameState({
        meta: { turn: 0, phase: 'war', player_faction: 'RBiH' },
        factions: [{ id: 'RBiH', profile: { authority: 1, legitimacy: 1, control: 1, logistics: 1, exhaustion: 0 }, areasOfResponsibility: [], supply_sources: [] }],
        military: {
            brigade_sector_override: {
                stale_away: 'rbih_sector_2',
                override_in: 'rbih_sector_1',
            },
            formations: {
                stale_away: {
                    id: 'stale_away',
                    name: 'Stale Away',
                    faction: 'RBiH',
                    kind: 'brigade',
                    status: 'active',
                    readiness: 'ready',
                    cohesion: 70,
                    fatigue: 0,
                    created_turn: 0,
                    entrenchment_turns: 10,
                    dig_in_progress: 1,
                    posture: 'dig_in',
                },
                override_in: {
                    id: 'override_in',
                    name: 'Override In',
                    faction: 'RBiH',
                    kind: 'brigade',
                    status: 'active',
                    readiness: 'ready',
                    cohesion: 70,
                    fatigue: 0,
                    created_turn: 0,
                    entrenchment_turns: 4,
                    dig_in_progress: 0.5,
                    posture: 'dig_in',
                },
                forming: {
                    id: 'forming',
                    name: 'Forming',
                    faction: 'RBiH',
                    kind: 'brigade',
                    status: 'active',
                    readiness: 'forming',
                    cohesion: 30,
                    fatigue: 0,
                    created_turn: 0,
                    entrenchment_turns: 20,
                    dig_in_progress: 1,
                    posture: 'dig_in',
                },
            },
            militia_pools: {},
            corps_front_sectors: {
                rbih_sector_1: {
                    sector_id: 'rbih_sector_1',
                    corps_id: 'arbih_3rd_corps',
                    faction: 'RBiH',
                    edge_ids: [],
                    assigned_brigade_ids: ['stale_away', 'forming'],
                    reserve_brigade_ids: [],
                    density: 0,
                    threat_ratio: 0,
                    defensive_power: 0,
                },
                rbih_sector_2: {
                    sector_id: 'rbih_sector_2',
                    corps_id: 'arbih_3rd_corps',
                    faction: 'RBiH',
                    edge_ids: [],
                    assigned_brigade_ids: ['override_in'],
                    reserve_brigade_ids: [],
                    density: 0,
                    threat_ratio: 0,
                    defensive_power: 0,
                },
            },
        } as any,
        political: { political_controllers: {} } as any,
    });

    assert.equal(parsed.sectorEntrenchmentSummary?.rbih_sector_1?.avgEntrenchment, 4);
    assert.equal(parsed.sectorEntrenchmentSummary?.rbih_sector_1?.avgDigIn, 0.5);
    assert.equal(parsed.sectorEntrenchmentSummary?.rbih_sector_1?.digInCount, 1);
    assert.equal(parsed.sectorEntrenchmentSummary?.rbih_sector_1?.totalCount, 1);
    assert.equal(parsed.sectorEntrenchmentSummary?.rbih_sector_1?.entrenchmentReportCount, 1);
    assert.equal(parsed.sectorEntrenchmentSummary?.rbih_sector_1?.digInReportCount, 1);
});

test('parseGameState hides non-player enclave resilience when no player-owned enclave exists', () => {
    const parsed = parseGameState({
        meta: { turn: 16, phase: 'war', player_faction: 'RS' },
        military: { formations: {}, militia_pools: {} } as any,
        political: {
            political_controllers: {},
            enclave_resilience: {
                gorazde: { resilience: 9, isolation_turns: 5, hardening_active: false },
                zepce: { resilience: 7, isolation_turns: 6, hardening_active: false },
            },
        } as any,
    });

    assert.equal(parsed.enclaveResilience, undefined);
});

test('parseGameState derives player-scoped live supply condition from flat OSID state', () => {
    const parsed = parseGameState({
  meta: { turn: 16, phase: 'war', player_faction: 'RBiH' },
  factions: [
            { id: 'RBiH', profile: { authority: 1, legitimacy: 1, control: 1, logistics: 1, exhaustion: 0 }, areasOfResponsibility: [], supply_sources: [] },
            { id: 'RS', profile: { authority: 1, legitimacy: 1, control: 1, logistics: 1, exhaustion: 0 }, areasOfResponsibility: [], supply_sources: [] },
        ],
  military: { formations: {}, militia_pools: {} } as any,
  political: {
            political_controllers: {
                'op:a:1': 'RBiH',
                'op:a:2': 'RBiH',
                'op:a:3': 'RBiH',
                'op:b:1': 'RS',
            },
            last_supply_state_by_osid: {
                'op:a:1': 'adequate',
                'op:a:2': 'strained',
                'op:a:3': 'critical',
                'op:b:1': 'critical',
            },
            war_supply_pressure: { RBiH: 100, RS: 100 },
        } as any,
  displacement: {} as any,
});

    assert.deepEqual(parsed.warPhaseSupplyPressure, { RBiH: 100 });
    assert.deepEqual(parsed.warPhaseSupplyCondition, { RBiH: 50 });
    assert.deepEqual(parsed.supplyStateByOsid, {
        'op:a:1': 'adequate',
        'op:a:2': 'strained',
        'op:a:3': 'critical',
    });
});

test('parseGameState maps player-visible OSID supply state onto formations at assessed locations', () => {
    const parsed = parseGameState({
  meta: { turn: 16, phase: 'war', player_faction: 'RBiH' },
  military: {
            formations: {
                own_assessed: { faction: 'RBiH', name: 'Own assessed', kind: 'brigade', readiness: 'ready', cohesion: 70, fatigue: 0, status: 'active', created_turn: 1, tags: [], location_osid: 'op:a:1' },
                own_unassessed: { faction: 'RBiH', name: 'Own unassessed', kind: 'brigade', readiness: 'ready', cohesion: 70, fatigue: 0, status: 'active', created_turn: 1, tags: [], location_osid: 'op:a:2' },
                enemy_assessed: { faction: 'RS', name: 'Enemy assessed', kind: 'brigade', readiness: 'ready', cohesion: 70, fatigue: 0, status: 'active', created_turn: 1, tags: [], location_osid: 'op:b:1' },
            },
            militia_pools: {},
        } as any,
  political: {
            political_controllers: {
                'op:a:1': 'RBiH',
                'op:a:2': 'RBiH',
                'op:b:1': 'RS',
            },
            last_supply_state_by_osid: {
                'op:a:1': 'strained',
                'op:b:1': 'critical',
            },
        } as any,
  displacement: {} as any,
});

    assert.deepEqual(parsed.supplyStateByOsid, { 'op:a:1': 'strained' });
    assert.strictEqual(parsed.formations.find((formation) => formation.id === 'own_assessed')?.supply_state, 'strained');
    assert.strictEqual(parsed.formations.find((formation) => formation.id === 'own_unassessed')?.supply_state, undefined);
    assert.strictEqual(parsed.formations.find((formation) => formation.id === 'enemy_assessed')?.supply_state, undefined);
});

test('parseGameState derives per-OSID political authority and legitimacy metrics', () => {
    const parsed = parseGameState({
  meta: { turn: 16, phase: 'war', player_faction: 'RBiH' },
  factions: [
            { id: 'RBiH', profile: { authority: 0.82, legitimacy: 1, control: 1, logistics: 1, exhaustion: 0 }, areasOfResponsibility: [], supply_sources: [] },
            { id: 'RS', profile: { authority: 25, legitimacy: 1, control: 1, logistics: 1, exhaustion: 0 }, areasOfResponsibility: [], supply_sources: [] },
        ],
  military: { formations: {}, militia_pools: {} } as any,
  political: {
            political_controllers: {
                'op:a:1': 'RBiH',
                'op:b:1': 'RS',
            },
            settlements: {
                'op:a:1': { legitimacy_state: { legitimacy_score: 0.74 } },
                'op:b:1': { legitimacy_state: { legitimacy_score: 41 } },
            },
        } as any,
  displacement: {} as any,
});

    assert.deepEqual(parsed.politicalMetricsByOsid, {
        'op:a:1': { controller: 'RBiH', authority: 82, legitimacy: 74 },
        'op:b:1': { controller: 'RS', authority: 25, legitimacy: 41 },
    });
});

test('parseGameState derives operation readiness and offensive metadata', () => {
    const parsed = parseGameState({
  meta: { turn: 16, phase: 'war', player_faction: 'RBiH' },
  military: {
    formations: {
            rbih_corps: { id: 'rbih_corps', faction: 'RBiH', name: '1st Corps', kind: 'corps', tags: [] },
            b1: { id: 'b1', faction: 'RBiH', corps_id: 'rbih_corps', name: '1st Brigade', kind: 'brigade', cohesion: 80, personnel: 2000, tags: [] },
            b2: { id: 'b2', faction: 'RBiH', corps_id: 'rbih_corps', name: '2nd Brigade', kind: 'brigade', cohesion: 60, personnel: 1500, tags: [] },
        },
    corps_front_sectors: {
            rbih_sector_1: {
                sector_id: 'rbih_sector_1',
                corps_id: 'rbih_corps',
                faction: 'RBiH',
                opposing_factions: ['RS'],
                edge_ids: [],
                sub_segments: [],
                assigned_brigade_ids: ['b1', 'b2'],
                reserve_brigade_ids: ['b3'],
                density: 1.2,
                threat_ratio: 0.8,
                defensive_power: 500,
            },
        },
    sector_intel: {
            rbih_sector_1: [
                { enemy_sector_id: 'rs_sector_1', confidence: 0.65, strength_category: 'dense', posture_observed: 'defensive', offensive_signs: false, turns_in_contact: 3, visible_brigade_ids: [], last_updated_turn: 16 },
            ],
        },
    corps_command: {
            rbih_corps: {
                active_operations: [{
                    name: 'Operation Drina',
                    type: 'sector_attack',
                    phase: 'planning',
                    sector_id: 'rbih_sector_1',
                    participating_brigades: ['b1', 'b2'],
                    objectives: ['op:drina:1'],
                    current_objective_index: 0,
                    started_turn: 14,
                    phase_started_turn: 15,
                    supply_readiness: 0.75,
                    min_attack_outcome: 'costly_victory',
                    tempo: 'all_out',
                    schwerpunkt_osid: 'op:drina:1',
                    artillery_preparation: true,
                    consecutive_failures_on_current: 1,
                }],
            },
        }
  } as any,
  political: {
    political_controllers: {}
  } as any,
});

    const operation = parsed.operations?.[0];
    assert.ok(operation);
    assert.equal(operation?.min_attack_outcome, 'costly_victory');
    assert.equal(operation?.tempo, 'all_out');
    assert.equal(operation?.schwerpunkt_osid, 'op:drina:1');
    assert.equal(operation?.artillery_preparation, true);
    assert.equal(operation?.readiness?.supply, 0.75);
    assert.equal(operation?.readiness?.intel, 0.65);
    assert.equal(operation?.avg_cohesion, 70);
    assert.equal(operation?.avg_personnel_pct, 0.7);
});

test('parseGameState leaves operation readiness unreported when participant or intel inputs are sparse', () => {
    const parsed = parseGameState({
        meta: { turn: 16, phase: 'war', player_faction: 'RBiH' },
        military: {
            formations: {
                rbih_corps: { id: 'rbih_corps', faction: 'RBiH', name: '1st Corps', kind: 'corps', tags: [] },
                reported_bde: { id: 'reported_bde', faction: 'RBiH', corps_id: 'rbih_corps', name: 'Reported Brigade', kind: 'brigade', cohesion: 80, personnel: 2000, tags: [] },
                sparse_bde: { id: 'sparse_bde', faction: 'RBiH', corps_id: 'rbih_corps', name: 'Sparse Brigade', kind: 'brigade', tags: [] },
            },
            sector_intel: {
                rbih_sector_1: [
                    { enemy_sector_id: 'rs_sector_1', confidence: 0.65 },
                    { enemy_sector_id: 'rs_sector_2' },
                ],
            },
            corps_command: {
                rbih_corps: {
                    active_operations: [{
                        name: 'Sparse Readiness',
                        type: 'sector_attack',
                        phase: 'planning',
                        sector_id: 'rbih_sector_1',
                        participating_brigades: ['reported_bde', 'sparse_bde'],
                        objectives: ['op:drina:1'],
                        started_turn: 14,
                    }],
                },
            },
        } as any,
        political: {
            political_controllers: {},
        } as any,
    });

    const operation = parsed.operations?.[0];
    assert.ok(operation);
    assert.equal(operation?.avg_cohesion, undefined);
    assert.equal(operation?.avg_personnel_pct, undefined);
    assert.equal(operation?.readiness?.cohesion, undefined);
    assert.equal(operation?.readiness?.intel, undefined);
});

test('parseGameState flags sparse operation lifecycle fields instead of inventing execution progress', () => {
    const parsed = parseGameState({
        meta: { turn: 16, phase: 'war', player_faction: 'RBiH' },
        military: {
            formations: {
                rbih_corps: { id: 'rbih_corps', faction: 'RBiH', name: '1st Corps', kind: 'corps', tags: [] },
                b1: { id: 'b1', faction: 'RBiH', corps_id: 'rbih_corps', name: '1st Brigade', kind: 'brigade', cohesion: 80, personnel: 2000, tags: [] },
            },
            corps_command: {
                rbih_corps: {
                    active_operations: [{
                        name: 'Sparse Op',
                        type: 'sector_attack',
                        participating_brigades: ['b1'],
                        objectives: ['op:one', 'op:two'],
                        current_objective_index: Number.POSITIVE_INFINITY,
                        momentum: Number.NaN,
                        supply_readiness: Number.NEGATIVE_INFINITY,
                        preparation_turns_elapsed: Number.NaN,
                        preparation_max_turns: Number.POSITIVE_INFINITY,
                        intel_confidence_at_assessment: Number.NEGATIVE_INFINITY,
                        supply_readiness_at_assessment: Number.NaN,
                        force_ratio_estimate: Number.POSITIVE_INFINITY,
                        postponement_count: Number.NaN,
                        axes: [{
                            axis_id: 'axis_sparse',
                            name: 'Axis Sparse',
                            assigned_brigades: ['b1'],
                            objectives: ['op:one', 'op:two'],
                            current_objective_index: Number.POSITIVE_INFINITY,
                            momentum: Number.NaN,
                        }],
                        started_turn: 14,
                    }],
                },
            },
        } as any,
        political: {
            political_controllers: {},
        } as any,
    });

    const operation = parsed.operations?.[0];
    assert.ok(operation);
    assert.equal(operation?.phase_unreported, true);
    assert.equal(operation?.phase, 'planning');
    assert.equal(operation?.current_objective_index, undefined);
    assert.equal(operation?.momentum, undefined);
    assert.equal(operation?.supply_readiness, undefined);
    assert.equal(operation?.readiness?.supply, undefined);
    assert.equal(operation?.preparation_turns_elapsed, undefined);
    assert.equal(operation?.preparation_max_turns, undefined);
    assert.equal(operation?.intel_confidence_at_assessment, undefined);
    assert.equal(operation?.supply_readiness_at_assessment, undefined);
    assert.equal(operation?.force_ratio_estimate, undefined);
    assert.equal(operation?.postponement_count, undefined);
    assert.deepEqual(operation?.axes?.[0], {
        axis_id: 'axis_sparse',
        name: 'Axis Sparse',
        assigned_brigades: ['b1'],
        objectives: ['op:one', 'op:two'],
    });
});

test('parseGameState scopes player-facing operations, operation history, active operations, and reserve requests', () => {
    const parsed = parseGameState({
  meta: { turn: 9, phase: 'war', player_faction: 'RBiH' },
  military: {
    formations: {
            arbih_3rd_corps: { id: 'arbih_3rd_corps', faction: 'RBiH', name: '3rd Corps', kind: 'corps', tags: [] },
            vrs_1st_krajina: { id: 'vrs_1st_krajina', faction: 'RS', name: '1st Krajina Corps', kind: 'corps', tags: [] },
            b1: { id: 'b1', faction: 'RBiH', corps_id: 'arbih_3rd_corps', name: '1st Brigade', kind: 'brigade', tags: [] },
            e1: { id: 'e1', faction: 'RS', corps_id: 'vrs_1st_krajina', name: 'Enemy Brigade', kind: 'brigade', tags: [] },
        },
    corps_command: {
            arbih_3rd_corps: {
                active_operations: [
                    { name: 'Own Op', type: 'sector_attack', phase: 'planning', started_turn: 9, participating_brigades: ['b1'], objectives: ['osid_a'] },
                ],
            },
            vrs_1st_krajina: {
                active_operations: [
                    { name: 'Enemy Op', type: 'sector_attack', phase: 'execution', started_turn: 9, participating_brigades: ['e1'], objectives: ['osid_b'] },
                ],
            },
        },
    pending_reserve_requests: [
            { request_id: 'req_own', corps_id: 'arbih_3rd_corps', faction: 'RBiH', reason: 'pressure', description: 'Need reserve', turn_requested: 9 },
            { request_id: 'req_enemy', corps_id: 'vrs_1st_krajina', faction: 'RS', reason: 'pressure', description: 'Enemy reserve', turn_requested: 9 },
        ],
  } as any,
  operation_history: [
        { operation_id: 'own_hist', operation_name: 'Own Historic Op', corps_id: 'arbih_3rd_corps', faction: 'RBiH', started_turn: 1, ended_turn: 2, outcome: 'success', objectives_targeted: [], objectives_captured: [], objectives_logged_captured: [], objectives_held_without_logged_capture: [], capture_provenance: 'no_objectives_held', total_attacks: 1, casualties_suffered: { killed: 0, wounded: 0 }, casualties_inflicted: { killed: 0, wounded: 0 }, equipment_lost: { tanks: 0, artillery: 0 }, equipment_destroyed: { tanks: 0, artillery: 0 }, equipment_captured: { tanks: 0, artillery: 0 }, grade: { stars: 2, verdict: 'solid', factors: {} }, duration_turns: 1, weekly_log: [] },
        { operation_id: 'enemy_hist', operation_name: 'Enemy Historic Op', corps_id: 'vrs_1st_krajina', faction: 'RS', started_turn: 1, ended_turn: 2, outcome: 'success', objectives_targeted: [], objectives_captured: [], objectives_logged_captured: [], objectives_held_without_logged_capture: [], capture_provenance: 'no_objectives_held', total_attacks: 1, casualties_suffered: { killed: 0, wounded: 0 }, casualties_inflicted: { killed: 0, wounded: 0 }, equipment_lost: { tanks: 0, artillery: 0 }, equipment_destroyed: { tanks: 0, artillery: 0 }, equipment_captured: { tanks: 0, artillery: 0 }, grade: { stars: 2, verdict: 'solid', factors: {} }, duration_turns: 1, weekly_log: [] },
    ] as any,
  political: {
    political_controllers: {}
  } as any,
});

    assert.deepEqual(parsed.operations?.map((operation) => operation.name), ['Own Op']);
    assert.deepEqual(parsed.activeOperations?.map((operation) => operation.operation_name), ['Own Op']);
    assert.deepEqual(parsed.operationHistory?.map((operation) => operation.operation_name), ['Own Historic Op']);
    assert.deepEqual(parsed.pendingReserveRequests?.map((request) => request.request_id), ['req_own']);
    assert.equal(parsed.operationHistory?.[0]?.capture_provenance, 'no_objectives_held');
});

test('parseGameState adds player-facing display names for raw operation history identifiers', () => {
    const parsed = parseGameState({
        meta: { turn: 45, phase: 'war', player_faction: 'RBiH' },
        military: {
            formations: {
                arbih_1st_corps: { id: 'arbih_1st_corps', faction: 'RBiH', name: '1st Corps', kind: 'corps', tags: [] },
            },
            corps_command: {},
        } as any,
        operation_history: [
            {
                operation_id: 'op-aar-raw',
                operation_name: 'probe_arbih_1st_corps_t12',
                corps_id: 'arbih_1st_corps',
                faction: 'RBiH',
                started_turn: 12,
                ended_turn: 15,
                outcome: 'partial',
                objectives_targeted: [],
                objectives_captured: [],
                objectives_logged_captured: [],
                objectives_held_without_logged_capture: [],
                capture_provenance: 'no_objectives_held',
                total_attacks: 1,
                casualties_suffered: { killed: 0, wounded: 0 },
                casualties_inflicted: { killed: 0, wounded: 0 },
                equipment_lost: { tanks: 0, artillery: 0 },
                equipment_destroyed: { tanks: 0, artillery: 0 },
                equipment_captured: { tanks: 0, artillery: 0 },
                grade: { stars: 2, verdict: 'solid', factors: {} },
                duration_turns: 3,
                weekly_log: [],
            },
        ] as any,
        political: { political_controllers: {} } as any,
    });

    const displayName = parsed.operationHistory?.[0]?.operation_display_name;
    assert.equal(displayName, 'Probe — 1st Corps');
    assert.doesNotMatch(displayName ?? '', /probe_|_t12|arbih/i);
    assert.equal(parsed.operationHistory?.[0]?.operation_name, 'probe_arbih_1st_corps_t12');
});

test('parseGameState preserves missing operation AAR grades as unreported', () => {
    const parsed = parseGameState({
        meta: { turn: 45, phase: 'war', player_faction: 'RBiH' },
        military: {
            formations: {
                arbih_1st_corps: { id: 'arbih_1st_corps', faction: 'RBiH', name: '1st Corps', kind: 'corps', tags: [] },
            },
            corps_command: {},
        } as any,
        operation_history: [
            {
                operation_id: 'op-aar-ungraded',
                operation_name: 'Ungraded Operation',
                corps_id: 'arbih_1st_corps',
                faction: 'RBiH',
                started_turn: 12,
                ended_turn: 15,
                outcome: 'partial',
                objectives_targeted: [],
                objectives_captured: [],
                objectives_logged_captured: [],
                objectives_held_without_logged_capture: [],
                capture_provenance: 'no_objectives_held',
                total_attacks: 1,
                casualties_suffered: { killed: 0, wounded: 0 },
                casualties_inflicted: { killed: 0, wounded: 0 },
                equipment_lost: { tanks: 0, artillery: 0 },
                equipment_destroyed: { tanks: 0, artillery: 0 },
                equipment_captured: { tanks: 0, artillery: 0 },
                duration_turns: 3,
                weekly_log: [],
            },
        ] as any,
        political: { political_controllers: {} } as any,
    });

    assert.equal(parsed.operationHistory?.[0]?.grade, undefined);
    assert.notDeepEqual(parsed.operationHistory?.[0]?.grade, { stars: 1, verdict: 'Unknown', factors: {} });
});

test('parseGameState derives presidential review queue counts from pending military review owners', () => {
    const parsed = parseGameState({
        meta: { turn: 12, phase: 'war', player_faction: 'RBiH' },
        military: {
            formations: {
                arbih_3rd_corps: { id: 'arbih_3rd_corps', faction: 'RBiH', kind: 'corps', status: 'active', name: '3rd Corps', personnel: 0 },
            },
            named_officer_data: [
                {
                    id: 'officer_new',
                    name: 'New Officer',
                    competence: 3,
                    aggressiveness: 2,
                    defensive_skill: 4,
                    bio_short: 'A newly available commander with a compact service sketch.',
                    command_style: 'Careful staff planner',
                    known_for: 'Fresh command appointment',
                    political_alignment_note: 'Aligned through the regular command chain.',
                },
                { id: 'officer_current', name: 'Current Commander', competence: 2, aggressiveness: 3, defensive_skill: 2 },
            ],
            pending_officer_events: [
                {
                    event_id: 'evt-new',
                    type: 'officer_available',
                    faction: 'RBiH',
                    turn: 12,
                    officer_id: 'officer_new',
                    acknowledged: false,
                },
                {
                    event_id: 'evt-refused',
                    type: 'order_refused',
                    faction: 'RBiH',
                    turn: 12,
                    officer_id: 'officer_current',
                    corps_id: 'arbih_3rd_corps',
                    acknowledged: false,
                    overridable: true,
                },
            ],
            pending_event_decisions: [
                {
                    event_id: 'decision-1',
                    event_title: 'Foreign envoy demands response',
                    turn_fired: 12,
                    faction: 'RBiH',
                    requires_player_response: true,
                    response_options: [
                        { id: 'accept', label: 'Accept', effects: [] },
                    ],
                },
            ],
        } as any,
        political: {
            political_controllers: {},
        } as any,
    });

    assert.deepEqual(parsed.presidentialReviewQueue, {
        pendingCount: 3,
        criticalCount: 2,
        eventDecisionCount: 1,
        commandInterpretationCount: 1,
        personnelDirectiveCount: 1,
        operationOpportunityCount: 0,
    });
});

test('parseGameState counts autonomous Army CO operation proposals as command review, not personnel', () => {
    const parsed = parseGameState({
        meta: { turn: 12, phase: 'war', player_faction: 'RBiH' },
        military: {
            formations: {},
            named_officer_data: [
                {
                    id: 'officer_current',
                    name: 'Current Commander',
                    faction: 'RBiH',
                    rank: 'army_co',
                    competence: 3,
                    aggressiveness: 4,
                    defensive_skill: 3,
                    political_reliability: 3,
                },
            ],
            named_officers: {
                officer_current: {
                    status: 'active',
                    assigned_corps_id: null,
                    acting_commander: false,
                    turns_in_command: 4,
                    battles: 0,
                    victories: 0,
                },
            },
            pending_officer_events: [
                {
                    event_id: 'evt-army-co-proposal',
                    type: 'army_co_proposes_op',
                    faction: 'RBiH',
                    turn: 12,
                    officer_id: 'officer_current',
                    acknowledged: false,
                    reason: 'Army command proposes an autonomous operation.',
                    overridable: true,
                },
            ],
        } as any,
        political: {
            political_controllers: {},
        } as any,
    });

    assert.deepEqual(parsed.presidentialReviewQueue, {
        pendingCount: 1,
        criticalCount: 0,
        eventDecisionCount: 0,
        commandInterpretationCount: 1,
        personnelDirectiveCount: 0,
        operationOpportunityCount: 0,
    });
});

test('parseGameState projects authored officer mini-bio fields without mutating officer state', () => {
    const parsed = parseGameState({
        meta: { turn: 2, phase: 'war', player_faction: 'RS' },
        military: {
            formations: {},
            named_officer_data: [
                {
                    id: 'officer_bio',
                    name: 'Bio Commander',
                    faction: 'RS',
                    rank: 'corps_commander',
                    competence: 4,
                    aggressiveness: 3,
                    defensive_skill: 4,
                    political_reliability: 4,
                    origin: 'jna',
                    bio_short: 'JNA-trained officer assigned to an opening corps command.',
                    command_style: 'Methodical corps staff work',
                    known_for: 'Opening corps command',
                    political_alignment_note: 'Works inside the regular military hierarchy.',
                },
            ],
            named_officers: {
                officer_bio: {
                    officer_id: 'officer_bio',
                    status: 'active',
                    assigned_corps_id: 'vrs_1st_krajina',
                    acting_commander: false,
                    turns_in_command: 2,
                    battles: 0,
                    victories: 0,
                },
            },
        } as any,
        political: {
            political_controllers: {},
        } as any,
    });

    const officer = parsed.namedOfficerData?.find((entry) => entry.id === 'officer_bio');
    assert.strictEqual(officer?.bio_short, 'JNA-trained officer assigned to an opening corps command.');
    assert.strictEqual(officer?.command_style, 'Methodical corps staff work');
    assert.strictEqual(officer?.known_for, 'Opening corps command');
    assert.strictEqual(officer?.political_alignment_note, 'Works inside the regular military hierarchy.');
    assert.strictEqual(Object.prototype.hasOwnProperty.call(parsed.namedOfficerStateById?.officer_bio ?? {}, 'bio_short'), false);
    assert.strictEqual(Object.prototype.hasOwnProperty.call(parsed.namedOfficerStateById?.officer_bio ?? {}, 'command_style'), false);
});

test('parseGameState derives an army-owned reserve queue summary without folding it into presidential review', () => {
    const parsed = parseGameState({
        meta: { turn: 14, phase: 'war', player_faction: 'RBiH' },
        military: {
            formations: {
                arbih_main_staff: { id: 'arbih_main_staff', faction: 'RBiH', kind: 'army_hq', status: 'active', name: 'Main Staff', personnel: 0 },
            },
            pending_reserve_requests: [
                {
                    request_id: 'reserve-critical-defense',
                    corps_id: 'arbih_1st_corps',
                    faction: 'RBiH',
                    reason: 'defensive_gap',
                    provenance_driver: 'commander_request',
                    commander_request_priority: 'critical',
                    commander_request_brigades_needed: 2,
                    commander_focus_zone_id: 'zone:arbih_1st_corps:sarajevo',
                    sector_threat_ratio: 2.6,
                    sector_assigned_brigade_count: 1,
                    purpose: 'defensive',
                    priority: 85,
                    description: 'Line in danger of collapse',
                    turn_requested: 14,
                },
                {
                    request_id: 'reserve-offensive',
                    corps_id: 'arbih_5th_corps',
                    faction: 'RBiH',
                    reason: 'offensive_support',
                    purpose: 'offensive',
                    priority: 55,
                    description: 'Exploit local breakthrough',
                    turn_requested: 14,
                },
                {
                    request_id: 'reserve-enemy',
                    corps_id: 'vrs_drina',
                    faction: 'RS',
                    reason: 'defensive_gap',
                    purpose: 'defensive',
                    priority: 99,
                    description: 'Enemy request should stay hidden',
                    turn_requested: 14,
                },
            ],
        } as any,
        political: {
            political_controllers: {},
        } as any,
    });

    assert.deepEqual(parsed.pendingReserveRequests?.map((request) => request.request_id), [
        'reserve-critical-defense',
        'reserve-offensive',
    ]);
    assert.deepEqual(parsed.pendingReserveRequests?.map((request) => request.travel_hops), [-1, -1]);
    assert.deepEqual(parsed.pendingReserveRequests?.map((request) => ({
        request_id: request.request_id,
        severityBand: request.severityBand,
        provenance_driver: request.provenance_driver,
        sector_threat_ratio: request.sector_threat_ratio,
        sector_assigned_brigade_count: request.sector_assigned_brigade_count,
    })), [
        {
            request_id: 'reserve-critical-defense',
            severityBand: 'critical',
            provenance_driver: 'commander_request',
            sector_threat_ratio: 2.6,
            sector_assigned_brigade_count: 1,
        },
        {
            request_id: 'reserve-offensive',
            severityBand: 'routine',
            provenance_driver: undefined,
            sector_threat_ratio: undefined,
            sector_assigned_brigade_count: undefined,
        },
    ]);
    assert.deepEqual(parsed.armyReserveQueue, {
        pendingCount: 2,
        criticalCount: 1,
        offensiveCount: 1,
        defensiveCount: 1,
        leadCriticalReason: 'defensive_gap',
        leadCriticalProvenanceDriver: 'commander_request',
        leadCriticalCommanderPriority: 'critical',
        leadCriticalCommanderBrigadesNeeded: 2,
        leadCriticalFocusZoneId: 'zone:arbih_1st_corps:sarajevo',
        leadCriticalThreatRatio: 2.6,
        leadCriticalAssignedBrigadeCount: 1,
        leadCriticalOperationName: undefined,
        leadCriticalOperationPhase: undefined,
        leadCriticalOperationPreparationSubPhase: undefined,
        leadCriticalOperationMomentum: undefined,
        leadCriticalOperationObjectiveCaptureCount: undefined,
        leadCriticalPurpose: 'defensive',
        leadCriticalWhyNeeded: undefined,
        leadCriticalDescription: 'Line in danger of collapse',
    });
    assert.equal(parsed.presidentialReviewQueue, undefined);
});

test('parseGameState preserves active-operation reserve evidence in pending requests and lead-critical reserve summaries', () => {
    const parsed = parseGameState({
        meta: { turn: 15, phase: 'war', player_faction: 'RBiH' },
        military: {
            formations: {
                arbih_main_staff: { id: 'arbih_main_staff', faction: 'RBiH', kind: 'army_hq', status: 'active', name: 'Main Staff', personnel: 0 },
            },
            pending_reserve_requests: [
                {
                    request_id: 'reserve-operation-critical',
                    corps_id: 'arbih_1st_corps',
                    faction: 'RBiH',
                    reason: 'offensive_support',
                    provenance_driver: 'active_operation',
                    operation_name: 'Operation Drina Spear',
                    operation_phase: 'execution',
                    operation_momentum: 2,
                    purpose: 'offensive',
                    priority: 88,
                    description: 'Main offensive needs elite support now',
                    turn_requested: 15,
                },
            ],
        } as any,
        political: {
            political_controllers: {},
        } as any,
    });

    assert.deepEqual(parsed.pendingReserveRequests?.map((request) => ({
        request_id: request.request_id,
        provenance_driver: request.provenance_driver,
        operation_name: request.operation_name,
        operation_phase: request.operation_phase,
        operation_preparation_sub_phase: request.operation_preparation_sub_phase,
        operation_momentum: request.operation_momentum,
    })), [
        {
            request_id: 'reserve-operation-critical',
            provenance_driver: 'active_operation',
            operation_name: 'Operation Drina Spear',
            operation_phase: 'execution',
            operation_preparation_sub_phase: undefined,
            operation_momentum: 2,
        },
    ]);

    assert.deepEqual(parsed.armyReserveQueue, {
        pendingCount: 1,
        criticalCount: 1,
        offensiveCount: 1,
        defensiveCount: 0,
        leadCriticalReason: 'offensive_support',
        leadCriticalProvenanceDriver: 'active_operation',
        leadCriticalCommanderPriority: undefined,
        leadCriticalCommanderBrigadesNeeded: undefined,
        leadCriticalFocusZoneId: undefined,
        leadCriticalThreatRatio: undefined,
        leadCriticalAssignedBrigadeCount: undefined,
        leadCriticalOperationName: 'Operation Drina Spear',
        leadCriticalOperationPhase: 'execution',
        leadCriticalOperationPreparationSubPhase: undefined,
        leadCriticalOperationMomentum: 2,
        leadCriticalOperationObjectiveCaptureCount: undefined,
        leadCriticalPurpose: 'offensive',
        leadCriticalWhyNeeded: undefined,
        leadCriticalDescription: 'Main offensive needs elite support now',
    });
});

test('parseGameState preserves captured-objectives reserve evidence in pending requests and lead-critical reserve summaries', () => {
    const parsed = parseGameState({
        meta: { turn: 15, phase: 'war', player_faction: 'RBiH' },
        military: {
            formations: {
                arbih_main_staff: { id: 'arbih_main_staff', faction: 'RBiH', kind: 'army_hq', status: 'active', name: 'Main Staff', personnel: 0 },
            },
            pending_reserve_requests: [
                {
                    request_id: 'reserve-exploitation-critical',
                    corps_id: 'arbih_5th_corps',
                    faction: 'RBiH',
                    reason: 'exploitation',
                    provenance_driver: 'captured_objectives',
                    operation_name: 'Operation Pocket Break',
                    operation_phase: 'execution',
                    operation_objective_capture_count: 2,
                    purpose: 'offensive',
                    priority: 84,
                    description: 'Recent gains opened an exploitation window',
                    turn_requested: 15,
                },
            ],
        } as any,
        political: {
            political_controllers: {},
        } as any,
    });

    assert.deepEqual(parsed.pendingReserveRequests?.map((request) => ({
        request_id: request.request_id,
        provenance_driver: request.provenance_driver,
        operation_name: request.operation_name,
        operation_phase: request.operation_phase,
        operation_objective_capture_count: request.operation_objective_capture_count,
    })), [
        {
            request_id: 'reserve-exploitation-critical',
            provenance_driver: 'captured_objectives',
            operation_name: 'Operation Pocket Break',
            operation_phase: 'execution',
            operation_objective_capture_count: 2,
        },
    ]);

    assert.deepEqual(parsed.armyReserveQueue, {
        pendingCount: 1,
        criticalCount: 1,
        offensiveCount: 1,
        defensiveCount: 0,
        leadCriticalReason: 'exploitation',
        leadCriticalProvenanceDriver: 'captured_objectives',
        leadCriticalCommanderPriority: undefined,
        leadCriticalCommanderBrigadesNeeded: undefined,
        leadCriticalFocusZoneId: undefined,
        leadCriticalThreatRatio: undefined,
        leadCriticalAssignedBrigadeCount: undefined,
        leadCriticalOperationName: 'Operation Pocket Break',
        leadCriticalOperationPhase: 'execution',
        leadCriticalOperationPreparationSubPhase: undefined,
        leadCriticalOperationMomentum: undefined,
        leadCriticalOperationObjectiveCaptureCount: 2,
        leadCriticalPurpose: 'offensive',
        leadCriticalWhyNeeded: undefined,
        leadCriticalDescription: 'Recent gains opened an exploitation window',
    });
});

test('parseGameState derives legacy AAR provenance when new provenance fields are absent', () => {
    const parsed = parseGameState({
        meta: { turn: 9, phase: 'war', player_faction: 'RBiH' },
        military: { formations: {} } as any,
        operation_history: [
            {
                operation_id: 'legacy_hist',
                operation_name: 'Legacy Historic Op',
                corps_id: 'arbih_3rd_corps',
                faction: 'RBiH',
                started_turn: 1,
                ended_turn: 2,
                outcome: 'success',
                objectives_targeted: ['osid_a', 'osid_b'],
                objectives_captured: ['osid_a', 'osid_b'],
                total_attacks: 0,
                casualties_suffered: { killed: 0, wounded: 0 },
                casualties_inflicted: { killed: 0, wounded: 0 },
                equipment_lost: { tanks: 0, artillery: 0 },
                equipment_destroyed: { tanks: 0, artillery: 0 },
                equipment_captured: { tanks: 0, artillery: 0 },
                grade: { stars: 2, verdict: 'solid', factors: {} },
                duration_turns: 1,
                weekly_log: [],
            },
        ] as any,
        political: {
            political_controllers: {},
        } as any,
    });

    assert.equal(parsed.operationHistory?.[0]?.capture_provenance, 'held_without_logged_attack');
    assert.deepEqual(parsed.operationHistory?.[0]?.objectives_held_without_logged_capture, ['osid_a', 'osid_b']);
});

test('parseGameState derives player-scoped operation opportunity records with AAR links', () => {
    const parsed = parseGameState({
        meta: {
            turn: 184,
            phase: 'war',
            player_faction: 'RBiH',
            pending_proposal_reviews: [{
                id: 'PROP_175_opportunity_0',
                turn: 175,
                faction: 'RBiH',
                domain: 'ops',
                description: 'Operation Sana — staff recommendation: approve',
                proposed_action: 'OPPORTUNITY:OPP_175_sana_95',
            }],
        },
        military: {
            formations: {},
            operation_opportunities: [
                {
                    opportunity_id: 'sana_95',
                    proposal_id: 'OPP_175_sana_95',
                    eligibility_turn: 175,
                    expires_turn: 199,
                    status: 'approved',
                    approver_faction: 'RBiH',
                    last_axis_evaluation: [
                        { axis: 'date_window', mode: 'required', green: true, reason: 'window open' },
                        { axis: 'corps_readiness', mode: 'required', green: true, reason: 'ready' },
                        { axis: 'enemy_weakness', mode: 'optional', green: false, reason: 'contested' },
                    ],
                },
                {
                    opportunity_id: 'enemy_opportunity',
                    proposal_id: 'OPP_175_enemy_opportunity',
                    eligibility_turn: 175,
                    expires_turn: 199,
                    status: 'approved',
                    approver_faction: 'RS',
                    last_axis_evaluation: [],
                },
            ],
            operation_opportunity_resolutions: [
                {
                    proposal_id: 'OPP_175_sana_95',
                    opportunity_id: 'sana_95',
                    response: 'approve',
                    response_turn: 175,
                    executed_op_name: 'Operation Sana',
                    executed_op_aar_id: 'arbih_5th_corps:Operation Sana:t175',
                    exit_class: 'partial_success',
                },
            ],
        } as any,
        operation_history: [{
            operation_id: 'arbih_5th_corps:Operation Sana:t175',
            operation_name: 'Operation Sana',
            corps_id: 'arbih_5th_corps',
            faction: 'RBiH',
            started_turn: 175,
            ended_turn: 184,
            outcome: 'partial',
            objectives_targeted: ['op:prijedor:sanski_most', 'op:kljuc:kljuc_2'],
            objectives_captured: ['op:prijedor:sanski_most'],
            total_attacks: 7,
            casualties_suffered: { killed: 0, wounded: 0 },
            casualties_inflicted: { killed: 0, wounded: 0 },
            equipment_lost: { tanks: 0, artillery: 0 },
            equipment_destroyed: { tanks: 0, artillery: 0 },
            equipment_captured: { tanks: 0, artillery: 0 },
            grade: { stars: 3, verdict: 'solid', factors: {} },
            duration_turns: 9,
            weekly_log: [],
        }],
        political: { political_controllers: {} } as any,
    });

    assert.equal(parsed.operationOpportunityRecords?.length, 1);
    const record = parsed.operationOpportunityRecords![0];
    assert.equal(record.display_name, 'Operation Sana');
    assert.equal(record.faction, 'RBiH');
    assert.equal(record.executed_op_aar_id, 'arbih_5th_corps:Operation Sana:t175');
    assert.equal(record.exit_class, 'partial_success');
    assert.equal(record.total_attacks, 7);
    assert.equal(record.objectives_targeted, 2);
    assert.equal(record.objectives_captured, 1);
    assert.equal(record.required_axes_green, 2);
    assert.equal(record.required_axes_total, 2);
    assert.equal(record.optional_axes_green, 0);
    assert.equal(record.optional_axes_total, 1);
    assert.deepEqual(parsed.operationOpportunitySummary, {
        pendingCount: 0,
        resolvedCount: 1,
        completedCount: 1,
        successCount: 1,
        failedCount: 0,
        didNotLaunchCount: 0,
    });
});

test('parseGameState does not count stale operation opportunity AAR ids as completed', () => {
    const parsed = parseGameState({
        meta: {
            turn: 176,
            phase: 'war',
            player_faction: 'RBiH',
        },
        military: {
            formations: {},
            operation_opportunities: [
                {
                    opportunity_id: 'sana_95',
                    proposal_id: 'OPP_175_sana_95',
                    eligibility_turn: 175,
                    expires_turn: 199,
                    status: 'approved',
                    approver_faction: 'RBiH',
                    last_axis_evaluation: [
                        { axis: 'date_window', mode: 'required', green: true, reason: 'window open' },
                    ],
                },
            ],
            operation_opportunity_resolutions: [
                {
                    proposal_id: 'OPP_175_sana_95',
                    opportunity_id: 'sana_95',
                    response: 'approve',
                    response_turn: 175,
                    executed_op_name: 'Operation Sana',
                    executed_op_aar_id: 'missing_aar_id',
                    exit_class: 'partial_success',
                },
            ],
        } as any,
        operation_history: [],
        political: { political_controllers: {} } as any,
    });

    assert.equal(parsed.operationOpportunityRecords?.length, 1);
    const record = parsed.operationOpportunityRecords![0];
    assert.equal(record.executed_op_aar_id, undefined);
    assert.equal(record.total_attacks, undefined);
    assert.deepEqual(parsed.operationOpportunitySummary, {
        pendingCount: 0,
        resolvedCount: 1,
        completedCount: 0,
        successCount: 1,
        failedCount: 0,
        didNotLaunchCount: 0,
    });
});

test('parseGameState derives player-scoped pending operation opportunity proposal dossiers', () => {
    const parsed = parseGameState({
        meta: {
            turn: 176,
            phase: 'war',
            player_faction: 'RBiH',
            pending_proposal_reviews: [
                {
                    id: 'PROP_176_opportunity_0',
                    turn: 176,
                    faction: 'RBiH',
                    domain: 'ops',
                    description: 'Operation Sana - staff recommendation: approve',
                    proposed_action: 'OPPORTUNITY:OPP_175_sana_95',
                    current_value: 'pending_review',
                    proposed_value: 'approve',
                },
                {
                    id: 'PROP_176_enemy_0',
                    turn: 176,
                    faction: 'RS',
                    domain: 'ops',
                    description: 'Enemy opportunity',
                    proposed_action: 'OPPORTUNITY:OPP_175_enemy_opportunity',
                    current_value: 'pending_review',
                    proposed_value: 'approve',
                },
            ],
        },
        military: {
            formations: {},
            operation_opportunities: [
                {
                    opportunity_id: 'sana_95',
                    proposal_id: 'OPP_175_sana_95',
                    eligibility_turn: 175,
                    expires_turn: 199,
                    status: 'eligible_pending_review',
                    approver_faction: 'RBiH',
                    last_axis_evaluation: [
                        { axis: 'date_window', mode: 'required', green: true, reason: 'window open' },
                        { axis: 'corps_readiness', mode: 'required', green: false, reason: '5th Corps still staging' },
                        { axis: 'enemy_weakness', mode: 'optional', green: false, reason: 'opposing line intact' },
                    ],
                    last_force_quality_traits: {
                        operation_readiness: 0.82,
                        staging_reliability: 0.62,
                        axis_coordination: 0.48,
                        support_delivery: 0.22,
                        failure_recovery: 0.75,
                        reserve_response: 0.54,
                        collapse_susceptibility: 0.78,
                    },
                    last_footprint: {
                        objectives: ['op:bihac:bihac_2', 'op:bosanska_krupa:bosanska_krupa_2'],
                        staging_osids: ['op:bihac:izacic'],
                    },
                    redirect_variants: [
                        {
                            variant_id: 'north_hook',
                            name: 'Northern Hook',
                            objectives: ['op:bosanska_krupa:otoka_2'],
                            staging_osids: ['op:bihac:bihac_3'],
                        },
                    ],
                },
                {
                    opportunity_id: 'enemy_opportunity',
                    proposal_id: 'OPP_175_enemy_opportunity',
                    eligibility_turn: 175,
                    expires_turn: 199,
                    status: 'eligible_pending_review',
                    approver_faction: 'RS',
                    last_axis_evaluation: [],
                },
            ],
        } as any,
        political: { political_controllers: {} } as any,
    });

    assert.equal(parsed.pendingProposalReviews?.[0]?.proposed_action, 'OPPORTUNITY:OPP_175_sana_95');
    assert.equal(parsed.pendingProposalReviews?.[0]?.proposed_value, 'approve');

    assert.equal(parsed.operationOpportunityProposals?.length, 1);
    assert.deepEqual(parsed.presidentialReviewQueue, {
        pendingCount: 1,
        criticalCount: 0,
        eventDecisionCount: 0,
        commandInterpretationCount: 0,
        personnelDirectiveCount: 0,
        operationOpportunityCount: 1,
    });
    const proposal = parsed.operationOpportunityProposals![0];
    assert.equal(proposal.display_name, 'Operation Sana');
    assert.equal(proposal.review_id, 'PROP_176_opportunity_0');
    assert.equal(proposal.recommendation, 'approve');
    assert.equal(proposal.required_axes_green, 1);
    assert.equal(proposal.required_axes_total, 2);
    assert.equal(proposal.optional_axes_green, 0);
    assert.equal(proposal.optional_axes_total, 1);
    assert.deepEqual(
        proposal.prerequisite_axes.map((axis) => [axis.axis, axis.state]),
        [
            ['date_window', 'ready'],
            ['corps_readiness', 'blocked'],
            ['enemy_weakness', 'strained'],
        ],
    );
    assert.deepEqual(
        proposal.force_quality_traits.map((trait) => [trait.trait, trait.band]),
        [
            ['operation_readiness', 'strong'],
            ['staging_reliability', 'adequate'],
            ['axis_coordination', 'strained'],
            ['support_delivery', 'poor'],
            ['failure_recovery', 'strong'],
            ['reserve_response', 'strained'],
            ['collapse_susceptibility', 'poor'],
        ],
    );
    assert.deepEqual(
        proposal.objectives.map((objective) => [objective.osid, objective.label, objective.role]),
        [
            ['op:bihac:bihac_2', 'Bihać', 'objective'],
            ['op:bosanska_krupa:bosanska_krupa_2', 'Bosanska Krupa', 'objective'],
        ],
    );
    assert.deepEqual(
        proposal.staging.map((staging) => [staging.osid, staging.label, staging.role]),
        [
            ['op:bihac:izacic', 'Izacic (Bihać)', 'staging'],
        ],
    );
    assert.equal(proposal.objectives.some((objective) => objective.label.includes('op:')), false);
    assert.equal(proposal.staging.some((staging) => staging.label.includes('op:')), false);
    assert.deepEqual(
        proposal.redirect_variants.map((variant) => [
            variant.variant_id,
            variant.label,
            variant.objectives.map((objective) => objective.label),
            variant.staging.map((staging) => staging.label),
        ]),
        [
            ['north_hook', 'Northern Hook', ['Otoka (Bosanska Krupa)'], ['Bihać']],
        ],
    );
    assert.deepEqual(
        proposal.available_actions.map((action) => [action.id, action.enabled]),
        [
            ['approve', true],
            ['delay', true],
            ['redirect', true],
            ['under_resource', true],
            ['decline', true],
        ],
    );
});

test('parseGameState excludes resolved operation opportunity reviews from player-facing pending work', () => {
    const parsed = parseGameState({
        meta: {
            turn: 176,
            phase: 'war',
            player_faction: 'RBiH',
            pending_proposal_reviews: [{
                id: 'PROP_176_opportunity_0',
                turn: 176,
                faction: 'RBiH',
                domain: 'ops',
                description: 'Operation Sana - staff recommendation: approve',
                proposed_action: 'OPPORTUNITY:OPP_175_sana_95',
                current_value: 'pending_review',
                proposed_value: 'approve',
                opportunity_decision: 'approve',
                resolved_turn: 176,
            }],
        },
        military: {
            formations: {},
            operation_opportunities: [{
                opportunity_id: 'sana_95',
                proposal_id: 'OPP_175_sana_95',
                eligibility_turn: 175,
                expires_turn: 199,
                status: 'eligible_pending_review',
                approver_faction: 'RBiH',
                last_axis_evaluation: [],
            }],
        } as any,
        political: { political_controllers: {} } as any,
    });

    assert.equal(parsed.pendingProposalReviews, undefined);
    assert.equal(parsed.operationOpportunityProposals?.length, 1);
    assert.equal(parsed.operationOpportunityProposals?.[0]?.review_id, undefined);
    assert.equal(parsed.presidentialReviewQueue, undefined);
});

test('parseGameState keeps sparse operation opportunity axes unreported', () => {
    const parsed = parseGameState({
        meta: {
            turn: 176,
            phase: 'war',
            player_faction: 'RBiH',
            pending_proposal_reviews: [{
                id: 'PROP_176_opportunity_0',
                turn: 176,
                faction: 'RBiH',
                domain: 'ops',
                description: 'Operation Sana - staff recommendation: approve',
                proposed_action: 'OPPORTUNITY:OPP_175_sana_95',
                current_value: 'pending_review',
                proposed_value: 'approve',
            }],
        },
        military: {
            formations: {},
            operation_opportunities: [{
                opportunity_id: 'sana_95',
                proposal_id: 'OPP_175_sana_95',
                eligibility_turn: 175,
                expires_turn: 199,
                status: 'eligible_pending_review',
                approver_faction: 'RBiH',
                last_axis_evaluation: [
                    { axis: 'date_window', mode: 'required', green: true, reason: 'window open' },
                    { axis: 'corps_readiness', mode: 'required', reason: 'staff report missing' },
                    { axis: 'enemy_weakness', mode: 'optional', reason: 'staff report missing' },
                ],
            }],
        } as any,
        political: { political_controllers: {} } as any,
    });

    const proposal = parsed.operationOpportunityProposals?.[0];
    assert.ok(proposal);
    assert.equal(proposal.required_axes_green, undefined);
    assert.equal(proposal.required_axes_total, 2);
    assert.equal(proposal.optional_axes_green, undefined);
    assert.equal(proposal.optional_axes_total, 1);
    assert.deepEqual(
        proposal.prerequisite_axes.map((axis) => [axis.axis, axis.state, axis.green]),
        [
            ['date_window', 'ready', true],
            ['corps_readiness', 'unreported', undefined],
            ['enemy_weakness', 'unreported', undefined],
        ],
    );
});

test('parseGameState ignores stale and foreign operation opportunity reviews for player dossiers', () => {
    const parsed = parseGameState({
        meta: {
            turn: 176,
            phase: 'war',
            player_faction: 'RBiH',
            pending_proposal_reviews: [
                {
                    id: 'PROP_176_stale',
                    turn: 176,
                    faction: 'RBiH',
                    domain: 'ops',
                    description: 'Resolved opportunity',
                    proposed_action: 'OPPORTUNITY:OPP_175_sana_95',
                    current_value: 'pending_review',
                    proposed_value: 'approve',
                    accepted: true,
                    resolved_turn: 176,
                },
                {
                    id: 'PROP_176_enemy',
                    turn: 176,
                    faction: 'RS',
                    domain: 'ops',
                    description: 'Enemy opportunity',
                    proposed_action: 'OPPORTUNITY:OPP_175_sana_95',
                    current_value: 'pending_review',
                    proposed_value: 'approve',
                },
            ],
        },
        military: {
            formations: {},
            operation_opportunities: [
                {
                    opportunity_id: 'sana_95',
                    proposal_id: 'OPP_175_sana_95',
                    eligibility_turn: 175,
                    expires_turn: 199,
                    status: 'eligible_pending_review',
                    approver_faction: 'RBiH',
                    last_axis_evaluation: [],
                },
            ],
        } as any,
        political: { political_controllers: {} } as any,
    });

    assert.equal(parsed.operationOpportunityProposals?.length, 1);
    const proposal = parsed.operationOpportunityProposals![0];
    assert.equal(proposal.review_id, undefined);
    assert.equal(proposal.recommendation, undefined);
    assert.equal(proposal.proposed_action, undefined);
});

test('parseGameState exposes municipality support orders for the player faction UI', () => {
    const parsed = parseGameState({
  meta: { turn: 9, phase: 'war', player_faction: 'RBiH' },
  military: {
    formations: {},
    municipality_support_orders: {
            RBiH: {
                faction: 'RBiH',
                mun_id: 'gorazde',
                type: 'weapons_shipment',
                staged_turn: 9,
            }
        }
  } as any,
  political: {
    political_controllers: {}
  } as any,
});

    assert.equal(parsed.municipalitySupportOrders?.RBiH?.mun_id, 'gorazde');
    assert.equal(parsed.municipalitySupportOrders?.RBiH?.type, 'weapons_shipment');
    assert.equal(parsed.municipalitySupportOrders?.RBiH?.label, 'Weapons shipment');
});

test('parseGameState maps sim-owned command briefing without rebuilding it in the adapter', () => {
    const parsed = parseGameState({
  meta: { turn: 24, phase: 'war', player_faction: 'RBiH' },
  military: {
    formations: {},
    last_briefing: {
            turn: 24,
            faction: 'RBiH',
            headline: '2 items for your review.',
            criticalCount: 1,
            warningCount: 1,
            items: [
                {
                    id: 'cmd-1',
                    section: 'command',
                    severity: 'critical',
                    title: 'Commander requests acknowledgement',
                    detail: 'Pending officer decision remains unresolved.',
                    target: { corpsId: 'rbih_corps' },
                },
                {
                    id: 'hum-1',
                    section: 'humanitarian',
                    severity: 'warning',
                    title: 'Gorazde under prolonged siege',
                    detail: 'Isolation is now affecting resilience.',
                    target: { enclaveId: 'gorazde' },
                },
            ],
        },
  } as any,
  political: {
    political_controllers: {}
  } as any,
});

    const briefing = (parsed as typeof parsed & {
        commandBriefing?: {
            headline: string;
            criticalCount: number;
            pendingCount: number;
            items: Array<{
                id: string;
                kind: string;
                severity: string;
                target: { type: string };
            }>;
        };
    }).commandBriefing;

    assert.ok(briefing);
    assert.equal(briefing?.criticalCount, 1);
    assert.equal(briefing?.pendingCount, 2);
    assert.equal(briefing?.headline, '2 items for your review.');
    assert.deepStrictEqual(
        briefing?.items.map((item) => `${item.id}:${item.kind}:${item.severity}:${item.target.type}`),
        [
            'cmd-1:command:critical:corps',
            'hum-1:humanitarian:warning:enclaves',
        ]
    );
});

test('GameStateAdapter known-shape casts stay below the Round 3 baseline', () => {
    const source = readFileSync('src/ui/map/data/GameStateAdapter.ts', 'utf8');
    const castCount = source.match(/\bas any\b/g)?.length ?? 0;

    assert.ok(castCount <= 48, `expected at most 48 casts, found ${castCount}`);
    assert.ok(!source.includes('Array.isArray((state as any).factions)'));
    assert.ok(!source.includes('getOperationalSitrepView(state as GameState, playerFaction as any)'));
});

test('parseGameState maps the canonical operational SITREP packet from extractWarData', () => {
    const rawState = {
        meta: { turn: 9, phase: 'war', player_faction: 'RBiH' },
        factions: [
            { id: 'RBiH', profile: { authority: 1, legitimacy: 1, control: 1, logistics: 1, exhaustion: 0 } },
            { id: 'RS', profile: { authority: 1, legitimacy: 1, control: 1, logistics: 1, exhaustion: 0 } },
        ],
        military: {
            formations: {
                arbih_3rd_corps: { id: 'arbih_3rd_corps', faction: 'RBiH', kind: 'corps', status: 'active', name: 'arbih_3rd_corps', personnel: 0 },
                arbih_b1: { id: 'arbih_b1', faction: 'RBiH', kind: 'brigade', status: 'active', name: '', personnel: 450, cohesion: 41, corps_id: 'arbih_3rd_corps' },
            },
            casualty_ledger: {},
            front_edges: [
                { edge_id: 'edge_1', a: 'op:tuzla:centar', b: 'op:bijeljina:center', side_a: 'RBiH', side_b: 'RS' },
            ],
            front_pressure: { edge_1: { value: 0.9, max_abs: 1, last_updated_turn: 9 } },
            front_segments: { edge_1: { friction: 0.5 } },
            militia_garrison: {},
            brigade_movement_state: {},
            brigade_encircled: { arbih_b1: true },
            corps_command: {
                arbih_3rd_corps: {
                    stance: 'balanced',
                    active_operations: [{ type: 'sector_attack', phase: 'execution', started_turn: 8 }],
                },
            },
        },
        political: {
            political_controllers: {
                'op:tuzla:centar': 'RBiH',
                'op:bijeljina:center': 'RS',
            },
            war_exhaustion: { RBiH: 0.2 },
            loss_of_control_trends: { by_faction: { RBiH: { exhaustion_trend: 'flat' } } },
        },
        displacement: {
            displacement_state: {},
            displacement_camp_state: { camp_1: {} },
            hostile_takeover_timers: { timer_1: {} },
            civilian_casualties: {},
            sustainability_state: {
                tuzla: { mun_id: 'tuzla', collapsed: false, sustainability_score: 20 },
            },
        },
    } as any;

    const parsed = parseGameState(rawState);
    const expected = getOperationalSitrepView(rawState, 'RBiH');

    assert.deepStrictEqual(parsed.operationalSitrep?.front, expected.front);
    assert.deepStrictEqual(parsed.operationalSitrep?.readiness, expected.readiness);
    assert.deepStrictEqual(parsed.operationalSitrep?.sustainment, expected.sustainment);
    assert.deepStrictEqual(parsed.operationalSitrep?.operations, expected.operations);
    assert.deepStrictEqual(parsed.operationalSitrep?.alerts, expected.alerts);
    assert.strictEqual(parsed.operationalSitrep?.headline, expected.headline);
});

// ADR-0006 — attested historical OG/TG/OZ display_names wired into the read-model.
// Verifies that parseGameState resolves the corps + dominant-municipality coverage to the
// historically-attested label (display-only; never touches hashed state).
// One brigade on the roster: owner ruling M3 (2026-11-12) — "grouping of brigades should be the
// main definition of OG. Even when there is only one brigade in it." A brigade-less sector is
// shown as an unheld front instead (covered by the M3 tests below).
function sectorState(corpsId: string, munSlugs: string[], assignedBrigadeIds: string[] = ['b1']): any {
    const friendlyOsids = munSlugs.map((m, i) => `op:${m}:${m}_${i + 1}`);
    return {
        meta: { turn: 5, phase: 'war' },
        military: {
            formations: {
                [corpsId]: { faction: 'RS', name: corpsId, kind: 'corps', status: 'active', created_turn: 0, tags: [] },
            },
            corps_front_sectors: {
                's0': {
                    sector_id: 'sector:' + corpsId + ':0',
                    corps_id: corpsId,
                    faction: 'RS',
                    opposing_factions: ['RBiH'],
                    edge_ids: friendlyOsids.map((_, i) => 'e' + i),
                    territory_osids: friendlyOsids,
                    sub_segments: [{ sub_segment_id: 'subseg:0', edge_ids: friendlyOsids.map((_, i) => 'e' + i), friendly_osids: friendlyOsids, enemy_osids: [] }],
                    length_edges: friendlyOsids.length,
                    assigned_brigade_ids: assignedBrigadeIds,
                    reserve_brigade_ids: [],
                    density: 0, threat_ratio: 0, defensive_power: 0,
                    sector_stance: 'defend', stance_source: 'bot',
                },
            },
        } as any,
        political: { political_controllers: {} } as any,
    };
}

test('M3: a sector with exactly one brigade is an OG', () => {
    const parsed = parseGameState(sectorState('arbih_2nd_corps', ['tuzla', 'tuzla', 'olovo'], ['b1']));
    const sector = parsed.corpsFrontSectors?.[0];
    assert.strictEqual(sector?.display_name, 'OG Tuzla');
    assert.strictEqual(sector?.unheld_front, undefined);
    assert.strictEqual(sector?.front_place_name, 'Tuzla');
});

test('M3: a brigade-less sector is an unheld front, never an OG (attested or computed)', () => {
    const computed = parseGameState(sectorState('arbih_2nd_corps', ['tuzla', 'tuzla', 'olovo'], []));
    assert.strictEqual(computed.corpsFrontSectors?.[0]?.display_name, 'Unheld front near Tuzla');
    assert.strictEqual(computed.corpsFrontSectors?.[0]?.unheld_front, true);

    // An attested anchor (vrs_drina + Foča = "TG Foča") must not name an unheld front either.
    const attested = parseGameState(sectorState('vrs_drina', ['foca', 'foca'], []));
    assert.strictEqual(attested.corpsFrontSectors?.[0]?.display_name, 'Unheld front near Foča');

    const authored = sectorState('vrs_drina', ['foca', 'foca'], []);
    authored.military.corps_front_sectors.s0.display_name = 'Authored Name';
    assert.strictEqual(parseGameState(authored).corpsFrontSectors?.[0]?.display_name, 'Unheld front near Foča');
});

test('M3: reserve-only or rear-only brigades still make the sector an OG', () => {
    const reserveOnly = sectorState('arbih_2nd_corps', ['tuzla'], []);
    reserveOnly.military.corps_front_sectors.s0.reserve_brigade_ids = ['r1'];
    assert.strictEqual(parseGameState(reserveOnly).corpsFrontSectors?.[0]?.display_name, 'OG Tuzla');

    const rearOnly = sectorState('arbih_2nd_corps', ['tuzla'], []);
    rearOnly.military.corps_front_sectors.s0.rear_brigade_ids = ['x1'];
    assert.strictEqual(parseGameState(rearOnly).corpsFrontSectors?.[0]?.display_name, 'OG Tuzla');
});

// M3 isolated pockets. Map: main RBiH front M1-M2 (brigade b_main at M1), RS ring E1/E2, RBiH
// island I1 touching only E2, and RBiH C1 connected to M2 (reachable).
function pocketState(opts: { islandBrigade?: boolean }): any {
    const sector = (id: string, friendly: string, assigned: string[]) => ({
        sector_id: id, corps_id: 'arbih_2nd_corps', faction: 'RBiH', opposing_factions: ['RS'],
        edge_ids: ['e_' + id], territory_osids: [friendly],
        sub_segments: [{ sub_segment_id: 'ss_' + id, edge_ids: ['e_' + id], friendly_osids: [friendly], enemy_osids: [] }],
        length_edges: 1, assigned_brigade_ids: assigned, reserve_brigade_ids: [],
        density: 0, threat_ratio: 0, defensive_power: 0, sector_stance: 'defend', stance_source: 'bot',
    });
    const brigade = (location: string) => ({ faction: 'RBiH', kind: 'brigade', status: 'active', created_turn: 0, location_osid: location, corps_id: 'arbih_2nd_corps', tags: [] });
    return {
        meta: { turn: 5, phase: 'war' },
        military: {
            formations: {
                arbih_2nd_corps: { faction: 'RBiH', name: '2nd Corps', kind: 'corps', status: 'active', created_turn: 0, tags: [] },
                b_main: brigade('op:tuzla:m1'),
                ...(opts.islandBrigade ? { b_island: brigade('op:zvornik:i1') } : {}),
            },
            corps_front_sectors: {
                main: sector('sector:arbih_2nd_corps:1', 'op:tuzla:m2', ['b_main']),
                island: sector('sector:arbih_2nd_corps:0', 'op:zvornik:i1', opts.islandBrigade ? ['b_island'] : []),
                connected: sector('sector:arbih_2nd_corps:2', 'op:kalesija:c1', []),
            },
        } as any,
        political: { political_controllers: {
            'op:tuzla:m1': 'RBiH', 'op:tuzla:m2': 'RBiH', 'op:zvornik:i1': 'RBiH', 'op:kalesija:c1': 'RBiH',
            'op:zvornik:e1': 'RS', 'op:zvornik:e2': 'RS',
        } } as any,
    };
}
const pocketAdjacency = new Map<string, string[]>([
    ['op:tuzla:m1', ['op:tuzla:m2']],
    ['op:tuzla:m2', ['op:tuzla:m1', 'op:zvornik:e1', 'op:zvornik:e2', 'op:kalesija:c1']],
    ['op:kalesija:c1', ['op:tuzla:m2']],
    ['op:zvornik:e1', ['op:tuzla:m2']],
    ['op:zvornik:e2', ['op:tuzla:m2', 'op:zvornik:i1']],
    ['op:zvornik:i1', ['op:zvornik:e2']],
]);

test('M3: an unreachable brigade-less pocket is not listed under any corps (with adjacency)', () => {
    const parsed = parseGameState(pocketState({}), { osidAdjacency: pocketAdjacency });
    const ids = (parsed.corpsFrontSectors ?? []).map((s) => s.sector_id).sort();
    assert.deepStrictEqual(ids, ['sector:arbih_2nd_corps:1', 'sector:arbih_2nd_corps:2']);
    assert.deepStrictEqual(parsed.hiddenIsolatedPocketSectorIds, ['sector:arbih_2nd_corps:0']);
    // The reachable brigade-less sector is listed, as an unheld front.
    const connected = parsed.corpsFrontSectors?.find((s) => s.sector_id === 'sector:arbih_2nd_corps:2');
    assert.strictEqual(connected?.display_name, 'Unheld front near Kalesija');
    assert.strictEqual(connected?.unheld_front, true);
});

test('M3: an isolated pocket with exactly one brigade is an OG and stays listed', () => {
    const parsed = parseGameState(pocketState({ islandBrigade: true }), { osidAdjacency: pocketAdjacency });
    const island = parsed.corpsFrontSectors?.find((s) => s.sector_id === 'sector:arbih_2nd_corps:0');
    assert.strictEqual(island?.display_name, 'OG Zvornik');
    assert.strictEqual(island?.unheld_front, undefined);
    assert.strictEqual(parsed.hiddenIsolatedPocketSectorIds, undefined);
});

test('M3: without adjacency the pocket stays listed, named as an unheld front', () => {
    const parsed = parseGameState(pocketState({}));
    const island = parsed.corpsFrontSectors?.find((s) => s.sector_id === 'sector:arbih_2nd_corps:0');
    assert.strictEqual(island?.display_name, 'Unheld front near Zvornik');
    assert.strictEqual(parsed.hiddenIsolatedPocketSectorIds, undefined);
});

// M3 (a): duplicate unheld-front names get one distinct qualifier and never repeat the place.
function unheldDupState(fronts: Array<{ id: string; osids: string[] }>): any {
    const corps_front_sectors: Record<string, unknown> = {};
    for (const front of fronts) {
        corps_front_sectors[front.id] = {
            sector_id: front.id, corps_id: 'arbih_1st_corps', faction: 'RBiH', opposing_factions: ['RS'],
            edge_ids: ['e_' + front.id], territory_osids: front.osids,
            sub_segments: [{ sub_segment_id: 'ss_' + front.id, edge_ids: ['e_' + front.id], friendly_osids: front.osids, enemy_osids: [] }],
            length_edges: 1, assigned_brigade_ids: [], reserve_brigade_ids: [],
            density: 0, threat_ratio: 0, defensive_power: 0, sector_stance: 'defend', stance_source: 'bot',
        };
    }
    return {
        meta: { turn: 5, phase: 'war' },
        military: {
            formations: { arbih_1st_corps: { faction: 'RBiH', name: '1st Corps', kind: 'corps', status: 'active', created_turn: 0, tags: [] } },
            corps_front_sectors,
        } as any,
        political: { political_controllers: {} } as any,
    };
}

test('M3: duplicate unheld fronts get a distinct municipality qualifier, never the place again', () => {
    const parsed = parseGameState(unheldDupState([
        { id: 'sector:arbih_1st_corps:9', osids: ['op:cajnice:a', 'op:cajnice:b', 'op:gorazde:c'] },
        { id: 'sector:arbih_1st_corps:17', osids: ['op:cajnice:d', 'op:cajnice:e', 'op:foca:f'] },
        { id: 'sector:arbih_1st_corps:3', osids: ['op:gorazde:g'] },
    ]));
    const byId = new Map((parsed.corpsFrontSectors ?? []).map((s) => [s.sector_id, s.display_name]));
    assert.strictEqual(byId.get('sector:arbih_1st_corps:17'), 'Unheld front near Čajniče (Foča)');
    assert.strictEqual(byId.get('sector:arbih_1st_corps:9'), 'Unheld front near Čajniče (Goražde)');
    // A unique unheld-front name is left alone.
    assert.strictEqual(byId.get('sector:arbih_1st_corps:3'), 'Unheld front near Goražde');
    for (const name of byId.values()) {
        assert.ok((name.match(/Čajniče/g) ?? []).length <= 1, `place repeated in "${name}"`);
    }
    assert.strictEqual(new Set(byId.values()).size, byId.size, 'names must be unique within the faction');
});

test('M3: duplicate unheld fronts with no distinct municipality fall back to ordinals (EN and BCS)', () => {
    const fronts = [
        { id: 'sector:arbih_1st_corps:9', osids: ['op:cajnice:a'] },
        { id: 'sector:arbih_1st_corps:17', osids: ['op:cajnice:b'] },
    ];
    const en = parseGameState(unheldDupState(fronts));
    assert.deepStrictEqual(
        (en.corpsFrontSectors ?? []).map((s) => s.display_name).sort(),
        ['Unheld front near Čajniče I', 'Unheld front near Čajniče II'],
    );
    try {
        setLocale('bcs');
        const bcs = parseGameState(unheldDupState(fronts));
        assert.deepStrictEqual(
            (bcs.corpsFrontSectors ?? []).map((s) => s.display_name).sort(),
            ['Nebranjeni front (Čajniče) I', 'Nebranjeni front (Čajniče) II'],
        );
    } finally {
        setLocale('en');
    }
});

// M3 (b): every "OGs" count counts real OGs only (one or more brigades).
test('M3: heldOgCountByCorps counts only sectors with brigades and never hidden pockets', () => {
    const parsed = parseGameState(pocketState({}), { osidAdjacency: pocketAdjacency });
    // main (b_main) is an OG; connected brigade-less is an unheld front; island pocket is hidden.
    assert.deepStrictEqual(parsed.heldOgCountByCorps, { arbih_2nd_corps: 1 });
    const withIslandBrigade = parseGameState(pocketState({ islandBrigade: true }), { osidAdjacency: pocketAdjacency });
    assert.deepStrictEqual(withIslandBrigade.heldOgCountByCorps, { arbih_2nd_corps: 2 });
    const visible = parsed.corpsFrontSectors ?? [];
    assert.strictEqual(visible.filter(isHeldOg).length, 1);
    assert.strictEqual(visible.length, 2, 'the unheld front is listed but not counted');
});

test('ADR-0006: attested OG/TG/OZ names resolve from corps + region (display-only)', () => {
    const drinaFoca = parseGameState(sectorState('vrs_drina', ['foca', 'foca', 'kalinovik']));
    assert.strictEqual(drinaFoca.corpsFrontSectors?.[0]?.display_name, 'TG Foča');

    const drinaVisegrad = parseGameState(sectorState('vrs_drina', ['visegrad', 'visegrad', 'rudo']));
    assert.strictEqual(drinaVisegrad.corpsFrontSectors?.[0]?.display_name, 'TG Višegrad');

    const krajinaDoboj = parseGameState(sectorState('vrs_1st_krajina', ['doboj', 'doboj', 'teslic']));
    assert.strictEqual(krajinaDoboj.corpsFrontSectors?.[0]?.display_name, 'Doboj OG 9');

    const krajinaPrijedor = parseGameState(sectorState('vrs_1st_krajina', ['prijedor', 'prijedor']));
    assert.strictEqual(krajinaPrijedor.corpsFrontSectors?.[0]?.display_name, 'Prijedor OG 10');

    const srk = parseGameState(sectorState('vrs_sarajevo_romanija', ['vogosca', 'vogosca']));
    assert.strictEqual(srk.corpsFrontSectors?.[0]?.display_name, '"Vogošća" OG');

    // Whole-corps OZ: any sector of hvo_central_bosnia regardless of region.
    const oz = parseGameState(sectorState('hvo_central_bosnia', ['vitez', 'busovaca']));
    assert.strictEqual(oz.corpsFrontSectors?.[0]?.display_name, 'OZ Central Bosnia');
});

test('ADR-0006: unattested corps/region falls back to computed label (no fabrication)', () => {
    // vrs_drina sector with no attested anchor (e.g. only Goražde-area muns) → computed fallback.
    const fallback = parseGameState(sectorState('vrs_drina', ['gorazde', 'gorazde']));
    const label = fallback.corpsFrontSectors?.[0]?.display_name ?? '';
    assert.ok(!['TG Foča', 'TG Višegrad'].includes(label), 'must not fabricate a TG name');
    assert.ok(label.length > 0, 'fallback label present');

    // arbih_5th_corps is deliberately left unset (ADR gives no region anchor for OG North/South).
    const fifth = parseGameState({
        meta: { turn: 5, phase: 'war' },
        military: {
            formations: { arbih_5th_corps: { faction: 'RBiH', name: '5th Corps', kind: 'corps', status: 'active', created_turn: 0, tags: [] } },
            corps_front_sectors: {
                's0': {
                    sector_id: 'sector:arbih_5th_corps:0', corps_id: 'arbih_5th_corps', faction: 'RBiH',
                    opposing_factions: ['RS'], edge_ids: ['e0'], territory_osids: ['op:bihac:bihac_2'],
                    sub_segments: [{ sub_segment_id: 'subseg:0', edge_ids: ['e0'], friendly_osids: ['op:bihac:bihac_2'], enemy_osids: [] }],
                    length_edges: 1, assigned_brigade_ids: [], reserve_brigade_ids: [],
                    density: 0, threat_ratio: 0, defensive_power: 0, sector_stance: 'defend', stance_source: 'bot',
                },
            },
        } as any,
        political: { political_controllers: {} } as any,
    });
    const fifthLabel = fifth.corpsFrontSectors?.[0]?.display_name ?? '';
    assert.ok(!['OG North', 'OG South'].includes(fifthLabel), 'arbih_5th_corps OG North/South left unset');
});

test('ADR-0006: attested name only when its anchor mun DOMINATES the sector (Codex P2, #58)', () => {
    // vrs_drina sector mostly over Goražde with a single Foča-frontline OSID: foca is present in
    // munCounts (count 1) but gorazde dominates (count 3). The attested "TG Foča" anchor must NOT
    // win — the sector falls through to the computed regional label.
    const mixed = parseGameState(sectorState('vrs_drina', ['gorazde', 'gorazde', 'gorazde', 'foca']));
    const label = mixed.corpsFrontSectors?.[0]?.display_name ?? '';
    assert.ok(!['TG Foča', 'TG Višegrad'].includes(label),
        'minority anchor mun must not borrow the attested TG name when another mun dominates');
    assert.ok(label.length > 0, 'computed fallback label present');

    // Sanity: when the anchor mun IS the dominant entry, the attested name still resolves.
    const dominant = parseGameState(sectorState('vrs_drina', ['foca', 'foca', 'foca', 'gorazde']));
    assert.strictEqual(dominant.corpsFrontSectors?.[0]?.display_name, 'TG Foča');
});

test('ADR-0006: explicit state display_name takes precedence over attested resolver', () => {
    const s = sectorState('vrs_drina', ['foca', 'foca']);
    s.military.corps_front_sectors.s0.display_name = 'Authored Name';
    const parsed = parseGameState(s);
    assert.strictEqual(parsed.corpsFrontSectors?.[0]?.display_name, 'Authored Name');
});
