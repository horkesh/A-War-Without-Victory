import assert from 'node:assert';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { test } from 'vitest';

import { warningContinuationMatrix } from './fixtures/sensitive_history_warning_continuation_matrix.js';

const require = createRequire(import.meta.url);
const inventory = require('../tools/diagnostics/codex_sensitive_claim_inventory.cjs');

async function writeJson(filePath: string, value: unknown) {
    await writeFile(filePath, `${JSON.stringify(value, null, 2)}\n`);
}

function expectedClaimId(file: string, line: number, fieldPath: string, matchedTerms: string[]) {
    const basis = [file, String(line), fieldPath, matchedTerms.join('|')].join('\n');
    return `sci_${createHash('sha256').update(basis).digest('hex').slice(0, 16)}`;
}

test('inventory applies the deterministic warning-continuation matrix', async () => {
    const root = await mkdtemp(join(tmpdir(), 'awwv-sensitive-warning-matrix-'));
    try {
        await mkdir(join(root, 'data', 'scenarios', 'events'), { recursive: true });
        await writeJson(join(root, 'data', 'scenarios', 'events', 'war_1993.json'), [{
            id: 'warning_continuation_matrix_1993',
            historical_source: 'Fixture source.',
            source_note: 'Fixture boundary note.',
            source_tier: 'scholarship',
            response_options: warningContinuationMatrix.map((row) => ({
                id: row.id,
                description: row.text,
            })),
        }]);

        const report = await inventory.scanSensitiveClaimInventory({ rootDir: root });
        for (const row of warningContinuationMatrix) {
            const claim = report.claims.find((candidate: { claim: string }) => candidate.claim === row.text);
            assert.ok(claim, `missing inventory claim for ${row.id}`);
            assert.strictEqual(
                claim.status === 'blocked_sensitive_player_choice',
                row.blocked,
                `wrong inventory disposition for ${row.id}`,
            );
        }
    } finally {
        await rm(root, { recursive: true, force: true });
    }
});

test('inventory scans bounded surfaces with stable ordering, ids, and source status', async () => {
    const root = await mkdtemp(join(tmpdir(), 'awwv-sensitive-claims-'));

    try {
        await mkdir(join(root, 'data', 'scenarios', 'essays'), { recursive: true });
        await mkdir(join(root, 'data', 'scenarios', 'events'), { recursive: true });
        await mkdir(join(root, 'data', 'codex', 'ghost_entries'), { recursive: true });
        await mkdir(join(root, 'data', 'codex', 'ghost_entries_bcs'), { recursive: true });
        await mkdir(join(root, 'src', 'ui', 'map', 'data'), { recursive: true });

        await writeJson(join(root, 'data', 'scenarios', 'essays', 'z_uncited.json'), {
            id: 'z_uncited',
            category: 'humanitarian',
            title: 'Zeta',
            body: 'The 5th Corps sweeps west and cleanses the corridor.',
            sources: [],
        });
        await writeJson(join(root, 'data', 'scenarios', 'essays', 'a_cited.json'), {
            id: 'a_cited',
            category: 'military',
            title: 'Alpha',
            body: 'The VRS captured the town after a forced displacement campaign.',
            sources: ['Fixture source A', 'Fixture source B'],
        });
        await writeJson(join(root, 'data', 'scenarios', 'essays', 'essay_index.json'), {
            body: 'TODO cleanse this index entry must stay excluded.',
        });
        await writeJson(join(root, 'data', 'scenarios', 'events', 'consequences.json'), {
            consequences: [
                {
                    id: 'dynamic_candidate',
                    text: 'If the enclave falls, refugees flee unless relief arrives.',
                },
            ],
        });
        await writeFile(
            join(root, 'data', 'codex', 'ghost_entries', 'ghost.md'),
            '# Ghost\n\nPlayer TODO: cleansing lever scaffold must not leak.\n',
        );
        await writeFile(
            join(root, 'data', 'codex', 'ghost_entries_bcs', 'ghost_bcs.md'),
            '# Ghost BCS\n\nCivilian massacre note.\n',
        );
        await writeFile(
            join(root, 'src', 'ui', 'map', 'data', 'decisionConsequenceLedger.ts'),
            "export const row = 'The Chronicle says the army sweeps west.';\n",
        );

        const result = await inventory.scanSensitiveClaimInventory({ rootDir: root });

        assert.deepStrictEqual(result.scan_scope.files, [
            'data/codex/ghost_entries/ghost.md',
            'data/codex/ghost_entries_bcs/ghost_bcs.md',
            'data/scenarios/essays/a_cited.json',
            'data/scenarios/essays/z_uncited.json',
            'data/scenarios/events/consequences.json',
            'src/ui/map/data/decisionConsequenceLedger.ts',
        ]);
        assert.strictEqual(result.scan_scope.files.includes('data/scenarios/essays/essay_index.json'), false);
        assert.deepStrictEqual(result.claims.map((claim: { file: string }) => claim.file), [
            'data/codex/ghost_entries/ghost.md',
            'data/codex/ghost_entries_bcs/ghost_bcs.md',
            'data/scenarios/essays/a_cited.json',
            'data/scenarios/essays/a_cited.json',
            'data/scenarios/essays/z_uncited.json',
            'data/scenarios/essays/z_uncited.json',
            'data/scenarios/events/consequences.json',
            'src/ui/map/data/decisionConsequenceLedger.ts',
        ]);

        const cited = result.claims.find((claim: { file: string; field_path: string }) => (
            claim.file === 'data/scenarios/essays/a_cited.json' && claim.field_path === '$.body'
        ));
        assert.strictEqual(cited.surface, 'essay');
        assert.strictEqual(cited.field_path, '$.body');
        assert.strictEqual(cited.source_status, 'cited');
        assert.deepStrictEqual(cited.matched_terms, ['captured', 'forced displacement']);
        assert.strictEqual(cited.risk_class, 'sensitive_history_gated');
        assert.strictEqual(cited.stop_gate, 'sensitive_history');
        assert.strictEqual(cited.claim_id, expectedClaimId(cited.file, cited.line, cited.field_path, cited.matched_terms));

        const floorException = result.claims.find((claim: { file: string; field_path: string }) => (
            claim.file === 'data/scenarios/essays/z_uncited.json' && claim.field_path === '$.body'
        ));
        assert.strictEqual(floorException.source_status, 'source_floor_exception');
        assert.strictEqual(floorException.actor_faction, 'RBiH');
        assert.deepStrictEqual(floorException.matched_terms, ['5th Corps sweeps west', 'cleanses']);

        const consequence = result.claims.find((claim: { surface: string }) => claim.surface === 'event_consequence');
        assert.strictEqual(consequence.risk_class, 'dynamic_state_candidate');
        assert.strictEqual(consequence.stop_gate, 'mechanics');

        const srcClaim = result.claims.find((claim: { surface: string }) => claim.surface === 'src_consequence_read_model');
        assert.strictEqual(srcClaim.file, 'src/ui/map/data/decisionConsequenceLedger.ts');
        assert.strictEqual(srcClaim.source_status, 'uncited');
    } finally {
        await rm(root, { recursive: true, force: true });
    }
});

test('inventory applies file-level provenance headers to text and TypeScript claims', async () => {
    const root = await mkdtemp(join(tmpdir(), 'awwv-sensitive-text-provenance-'));

    try {
        await mkdir(join(root, 'src', 'ui', 'map', 'data'), { recursive: true });
        await mkdir(join(root, 'data', 'codex', 'ghost_entries'), { recursive: true });
        await writeFile(
            join(root, 'src', 'ui', 'map', 'data', 'decisionConsequenceLedger.ts'),
            [
                '// historical_source: Canonical consequence-state contract.',
                '// source_tier: design_counterfactual',
                '// source_note: Player-facing prose describes live simulation receipts, not an asserted historical outcome.',
                '',
                "export const row = 'The Chronicle says the army captures the corridor.';",
                '',
            ].join('\n'),
        );
        await writeFile(
            join(root, 'data', 'codex', 'ghost_entries', 'counterfactual.md'),
            [
                '---',
                'historical_source: Canonical ghost-entry predicate contract.',
                'source_tier: design_counterfactual',
                'source_note: This entry appears only when live state records the counterfactual result.',
                '---',
                '',
                '# The enclave is defended',
                '',
                'Civilian displacement is recorded in the counterfactual.',
                '',
            ].join('\n'),
        );

        const report = await inventory.scanSensitiveClaimInventory({ rootDir: root });
        assert.strictEqual(report.claims.length, 2);
        for (const claim of report.claims) {
            assert.strictEqual(claim.source_status, 'cited');
            assert.strictEqual(claim.source_tier, 'design_counterfactual');
            assert.strictEqual(claim.source_tier_status, 'resolved');
            assert.ok(claim.citation);
            assert.ok(claim.source_note);
            assert.strictEqual(claim.status, 'documented');
        }
    } finally {
        await rm(root, { recursive: true, force: true });
    }
});

test('inventory covers essay_index dynamic_sections (A1c morphing prose) the runtime serves', async () => {
    // Regression for the #334 §6-governance gap: the runtime Codex panel imports
    // essay_index.json and serves its dynamic_sections to the player, but the
    // per-essay JSON files have NO dynamic_sections. The inventory must scan the
    // index's dynamic_sections slice (and ONLY that slice) so sensitive
    // morphing-prose claims are inventoried + source-checked.
    const root = await mkdtemp(join(tmpdir(), 'awwv-sensitive-claims-'));

    try {
        await mkdir(join(root, 'data', 'scenarios', 'essays'), { recursive: true });

        // Per-essay body file: canonical body only, no dynamic_sections (the
        // real-world shape). This is what carries the body claim.
        await writeJson(join(root, 'data', 'scenarios', 'essays', 'un_hostage_crisis_1995.json'), {
            id: 'essay_un_hostage_crisis_1995',
            category: 'diplomatic',
            title: 'UN Hostage Crisis',
            content: 'The crisis unfolded over weeks.',
            sources: ['Per-essay source A', 'Per-essay source B'],
        });

        // Index: canonical body duplicated PLUS the A1c morphing branch. Only the
        // dynamic_sections must be scanned here; the duplicated body must NOT be
        // (it is covered by the per-essay file above — no double-count).
        await writeJson(join(root, 'data', 'scenarios', 'essays', 'essay_index.json'), {
            essays: [
                {
                    id: 'essay_un_hostage_crisis_1995',
                    category: 'diplomatic',
                    title: 'UN Hostage Crisis',
                    content: 'The crisis unfolded over weeks.',
                    sources: [
                        'ICTY Karadzic Trial Judgment (IT-95-5/18-T), Count 11 (hostage-taking)',
                    ],
                    dynamic_sections: [
                        {
                            id: 'v091_index_only_body_clone',
                            insert_after_paragraph: 0,
                            // Body-flavored prose with NO sensitive term: must not produce a claim.
                            content: 'The conference record is read against the war that followed.',
                        },
                        {
                            id: 'a1c_un_hostage_branch_maintain',
                            condition: 'RESPONSE:un_hostage_crisis_1995:maintain_hostages',
                            insert_after_paragraph: 6,
                            variant: 'divergence',
                            content: 'Prolonged detention of peacekeepers as human shields is addressed in the ICTY record (Karadzic Trial Judgement, IT-95-5/18-T).',
                        },
                    ],
                },
            ],
        });

        const result = await inventory.scanSensitiveClaimInventory({ rootDir: root });

        // The index now appears in scan scope BECAUSE it carries dynamic_sections.
        assert.strictEqual(result.scan_scope.files.includes('data/scenarios/essays/essay_index.json'), true);

        const indexClaims = result.claims.filter(
            (claim: { surface: string }) => claim.surface === 'essay_dynamic_section',
        );
        // Both dynamic-section prose fields are claims, including prose without
        // a sensitive dictionary hit. The duplicated top-level canonical body
        // remains excluded, so the body is not double-counted.
        assert.strictEqual(indexClaims.length, 2);

        const hostage = indexClaims.find((claim: { matched_terms: string[] }) => (
            claim.matched_terms.includes('detention')
        ));
        assert.ok(hostage);
        assert.strictEqual(hostage.file, 'data/scenarios/essays/essay_index.json');
        assert.deepStrictEqual(hostage.matched_terms, ['detention']);
        assert.strictEqual(hostage.risk_class, 'sensitive_history_gated');
        assert.strictEqual(hostage.stop_gate, 'sensitive_history');
        // Codex #338 P2: the parent essay is `diplomatic` (floor 2) but carries
        // only ONE source, so the dynamic-section claim must inherit the same
        // two-source editorial floor exception as the canonical essay body —
        // NOT report `cited` off the lone parent citation. (Before the #338 fix
        // `sourceStatusFor` only ran the floor check for surface === 'essay',
        // so this claim wrongly reported `cited` and bypassed the gate.)
        assert.strictEqual(hostage.source_status, 'source_floor_exception');
  assert.strictEqual(hostage.state_predicate, 'RESPONSE:un_hostage_crisis_1995:maintain_hostages');
  assert.deepStrictEqual(hostage.provenance_gaps, ['source_floor', 'source_note', 'source_tier']);
        // field_path is keyed by the parent essay id for human traceability.
        assert.strictEqual(
            hostage.field_path.startsWith('$.essay_un_hostage_crisis_1995.dynamic_sections'),
            true,
        );

        // The per-essay body claim is still present and classified as a plain essay.
        const bodyClaims = result.claims.filter(
            (claim: { file: string }) => claim.file === 'data/scenarios/essays/un_hostage_crisis_1995.json',
        );
        assert.strictEqual(bodyClaims.every((c: { surface: string }) => c.surface === 'essay'), true);
    } finally {
        await rm(root, { recursive: true, force: true });
    }
});

test('real dynamic Codex claims name a non-calendar predicate and rupture tags stay on rupture essays', async () => {
    const result = await inventory.scanSensitiveClaimInventory({ rootDir: process.cwd() });
    const dynamicClaims = result.claims.filter(
        (claim: { surface: string }) => claim.surface === 'essay_dynamic_section',
    );

    assert.ok(dynamicClaims.length > 0);
    assert.strictEqual(dynamicClaims.every((claim: { state_predicate: string | null }) => (
        typeof claim.state_predicate === 'string'
        && claim.state_predicate.trim().length > 0
        && !/^turn\s*[<=>]/i.test(claim.state_predicate)
    )), true);

    const essayIndex = JSON.parse(await readFile(
        join(process.cwd(), 'data', 'scenarios', 'essays', 'essay_index.json'),
        'utf8',
    ));
    const ruptureClaims = essayIndex.essays.flatMap((essay: { dynamic_sections?: Array<{ id: string; condition?: string }> }) => (
        (essay.dynamic_sections ?? []).filter((section) => section.condition?.includes('FINDING:rupture_'))
    ));
    assert.deepStrictEqual(
        [...new Set(ruptureClaims.map((claim: { id: string }) => claim.id))],
        ['v091_cost_ledger_srebrenica_finding'],
    );
});

test('inventory-identified safe essay residuals and the rewritten NATO record carry source notes', async () => {
    const result = await inventory.scanSensitiveClaimInventory({ rootDir: process.cwd() });
    const rewrittenNatoEssay = JSON.parse(await readFile(
        join(process.cwd(), 'data', 'scenarios', 'essays', 'nato_air_strike_threat_1993.json'),
        'utf8',
    ));
    const safeFiles = new Map([
        ['data/scenarios/essays/battle_of_the_barracks_sarajevo.json', 'icty_icj_un'],
        ['data/scenarios/essays/battle_of_the_barracks_visoko.json', 'icty_icj_un'],
        ['data/scenarios/essays/belgrade_embargo_rs_1994.json', 'icty_icj_un'],
        ['data/scenarios/essays/mostar_liberation_1992.json', 'icty_icj_un'],
        ['data/scenarios/essays/operation_lukavac_93.json', 'icty_icj_un'],
        ['data/scenarios/essays/un_hostage_crisis_1995.json', 'icty_icj_un'],
    ]);
    const safeClaims = result.claims.filter((claim: { file: string; risk_class: string }) => (
        safeFiles.has(claim.file) && claim.risk_class === 'safe_factual_correction'
    ));

    assert.strictEqual(safeClaims.length, safeFiles.size);
    assert.strictEqual(safeClaims.every((claim: { status: string }) => claim.status === 'documented'), true);
    assert.deepStrictEqual(
        Object.fromEntries(safeClaims.map((claim: { file: string; source_tier: string }) => [claim.file, claim.source_tier])),
        Object.fromEntries(safeFiles),
    );
    assert.strictEqual(rewrittenNatoEssay.event_id, 'nato_air_strike_threat_1993');
    assert.strictEqual(rewrittenNatoEssay.source_tier, 'agreement_text');
    assert.match(rewrittenNatoEssay.source_note, /original synthesis and does not reproduce source prose/);
});

test('unindexed Wave-4 essay deposits remain inventoried without entering the player-facing history queue', async () => {
    const result = await inventory.scanSensitiveClaimInventory({ rootDir: process.cwd() });
    const depositFiles = new Set([
        'data/scenarios/essays/cutileiro_plan_lisbon_1992.json',
        'data/scenarios/essays/gorazde_pocket_consolidation_1992.json',
        'data/scenarios/essays/kupres_battle_1992.json',
        'data/scenarios/essays/milosevic_isolation_warning_aug92.json',
        'data/scenarios/essays/sarajevo_jna_column_dobrovoljacka_1992.json',
        'data/scenarios/essays/vase_miskina_breadline_1992.json',
    ]);
    const depositClaims = result.claims.filter((claim: { file: string }) => depositFiles.has(claim.file));

    assert.strictEqual(depositClaims.length, 12);
    assert.strictEqual(depositClaims.every((claim: {
        surface: string;
        risk_class: string;
        stop_gate: string;
        status: string;
        player_interaction_type: string;
    }) => (
        claim.surface === 'essay_deposit'
        && claim.risk_class === 'non_runtime_deposit'
        && claim.stop_gate === 'none'
        && claim.status === 'not_player_facing'
        && claim.player_interaction_type === 'informational'
    )), true);
});

test('player-facing claims with complete citations and source notes carry a resolved source tier', async () => {
    const result = await inventory.scanSensitiveClaimInventory({ rootDir: process.cwd() });
    const unresolved = result.claims
        .filter((claim: { status: string }) => claim.status === 'needs_source_tier')
        .map((claim: { file: string; subject_id: string }) => `${claim.file}:${claim.subject_id}`);

    assert.deepStrictEqual([...new Set(unresolved)].sort(), []);
});

test('dynamic_section claims clear the source floor when the parent has enough sources (#338)', async () => {
    // Codex #338 P2 positive case: the floor exception is conditional on the
    // PARENT essay's source count, not a blanket downgrade. A diplomatic parent
    // (floor 2) carrying TWO sources keeps its dynamic-section claims `cited`.
    const root = await mkdtemp(join(tmpdir(), 'awwv-sensitive-claims-'));

    try {
        await mkdir(join(root, 'data', 'scenarios', 'essays'), { recursive: true });
        await writeJson(join(root, 'data', 'scenarios', 'essays', 'essay_index.json'), {
            essays: [
                {
                    id: 'essay_two_source',
                    category: 'diplomatic',
                    title: 'Two Source',
                    content: 'Canonical body.',
                    sources: ['ICTY source A', 'UN source B'],
                    dynamic_sections: [
                        {
                            id: 'a1c_two_source_branch',
                            condition: 'RESPONSE:two_source:branch',
                            insert_after_paragraph: 1,
                            variant: 'divergence',
                            content: 'Prolonged detention of peacekeepers as human shields.',
                        },
                    ],
                },
            ],
        });

        const result = await inventory.scanSensitiveClaimInventory({ rootDir: root });
        const indexClaims = result.claims.filter(
            (claim: { surface: string }) => claim.surface === 'essay_dynamic_section',
        );
        assert.strictEqual(indexClaims.length, 1);
        assert.strictEqual(indexClaims[0].source_status, 'cited');
    } finally {
        await rm(root, { recursive: true, force: true });
    }
});

test('inventory keeps a dynamic_sections-free essay_index out of scan scope', async () => {
    // A body-only index (no essay carries dynamic_sections) contributes nothing
    // and must stay excluded — preserving the original body-duplication exclusion.
    const root = await mkdtemp(join(tmpdir(), 'awwv-sensitive-claims-'));

    try {
        await mkdir(join(root, 'data', 'scenarios', 'essays'), { recursive: true });
        await writeJson(join(root, 'data', 'scenarios', 'essays', 'essay_index.json'), {
            essays: [
                {
                    id: 'essay_plain',
                    category: 'diplomatic',
                    title: 'Plain',
                    content: 'The VRS captured the town after a forced displacement campaign.',
                    sources: ['Source A'],
                },
            ],
        });

        const result = await inventory.scanSensitiveClaimInventory({ rootDir: root });
        assert.strictEqual(result.scan_scope.files.includes('data/scenarios/essays/essay_index.json'), false);
        assert.strictEqual(
            result.claims.some((claim: { surface: string }) => claim.surface === 'essay_dynamic_section'),
            false,
        );
    } finally {
        await rm(root, { recursive: true, force: true });
    }
});

test('inventory detects forbidden scaffold tokens and reports deterministic policy', async () => {
    const root = await mkdtemp(join(tmpdir(), 'awwv-sensitive-claims-'));

    try {
        await mkdir(join(root, 'data', 'codex', 'ghost_entries'), { recursive: true });
        await writeFile(
            join(root, 'data', 'codex', 'ghost_entries', 'scaffold.md'),
            'Designer FIXME: atrocity lever placeholder.\n',
        );

        const first = await inventory.scanSensitiveClaimInventory({ rootDir: root });
        const second = await inventory.scanSensitiveClaimInventory({ rootDir: root });

        assert.deepStrictEqual(first, second);
        assert.strictEqual(first.schema_version, 4);
        assert.strictEqual(first.summary.claim_count, 1);
        assert.deepStrictEqual(first.summary.risk_class_counts, { unsupported_remove: 1 });
        assert.deepStrictEqual(first.policy.term_sets.forbidden_scaffold, ['FIXME', 'TODO', 'atrocity lever', 'cleansing lever', 'placeholder']);
        assert.deepStrictEqual(first.claims[0].matched_terms, ['FIXME', 'atrocity lever', 'placeholder']);
        assert.strictEqual(first.claims[0].risk_class, 'unsupported_remove');
        assert.strictEqual(first.claims[0].stop_gate, 'canon');
        assert.strictEqual(inventory.stableStringify(first), inventory.stableStringify(second));
    } finally {
        await rm(root, { recursive: true, force: true });
    }
});

test('inventory emits actionable historical provenance and interaction ownership', async () => {
    const root = await mkdtemp(join(tmpdir(), 'awwv-sensitive-claims-'));

    try {
        await mkdir(join(root, 'data', 'scenarios', 'events'), { recursive: true });
        await writeJson(join(root, 'data', 'scenarios', 'events', 'war_1993.json'), [
            {
                id: 'grabovica_uzdol_massacres_1993',
                category: 'humanitarian',
                narrative: 'ARBiH soldiers killed Croat civilians at Grabovica and Uzdol in September 1993.',
                source_tier: 'icty_icj_un',
                historical_source: 'ICTY Halilovic Trial Judgment (IT-01-48-T).',
                source_note: 'Provenance only; distinguishes charged acts from the acquittal on command responsibility.',
                responding_faction: 'RBiH',
                trigger: {
                    turn_min: 74,
                    turn_max: 76,
                    phase: 'war',
                    requires_events: ['operation_neretva_93_1993'],
                },
                once: true,
            },
            {
                id: 'forbidden_choice_1993',
                category: 'humanitarian',
                narrative: 'A sensitive-history fixture.',
                source_tier: 'design_counterfactual',
                historical_source: 'Fixture citation.',
                source_note: 'Fixture source note.',
                responding_faction: 'RBiH',
                trigger: { turn_min: 74, turn_max: 76, phase: 'war' },
                response_options: [{ id: 'authorize', label: 'Authorize forced displacement of civilians' }],
            },
        ]);

        const result = await inventory.scanSensitiveClaimInventory({ rootDir: root });
        const grabovica = result.claims.find((claim: { subject_id: string; field_path: string }) => (
            claim.subject_id === 'grabovica_uzdol_massacres_1993' && claim.field_path === '$[0].narrative'
        ));
        assert.ok(grabovica);
        assert.strictEqual(result.schema_version, 4);
        assert.strictEqual(grabovica.ring, 'ring_2_informational');
        assert.strictEqual(grabovica.claim, grabovica.excerpt);
        assert.strictEqual(grabovica.date_window, 'turns 74-76');
        assert.strictEqual(grabovica.state_predicate, 'phase=war; requires_events=operation_neretva_93_1993');
        assert.strictEqual(grabovica.source_tier, 'icty_icj_un');
        assert.strictEqual(grabovica.source_tier_status, 'resolved');
        assert.strictEqual(grabovica.citation, 'ICTY Halilovic Trial Judgment (IT-01-48-T).');
        assert.strictEqual(grabovica.respondent, 'RBiH');
        assert.strictEqual(grabovica.player_interaction_type, 'informational');
        assert.strictEqual(grabovica.status, 'documented');
        assert.strictEqual(grabovica.owner, 'historian');

        const forbiddenChoice = result.claims.find((claim: { subject_id: string; field_path: string }) => (
            claim.subject_id === 'forbidden_choice_1993' && claim.field_path.includes('response_options')
        ));
        assert.ok(forbiddenChoice);
        assert.strictEqual(forbiddenChoice.ring, 'ring_3_refused_candidate');
        assert.strictEqual(forbiddenChoice.player_interaction_type, 'player_choice');
        assert.strictEqual(forbiddenChoice.status, 'blocked_sensitive_player_choice');
        assert.strictEqual(forbiddenChoice.owner, 'historian+game-designer');
    } finally {
        await rm(root, { recursive: true, force: true });
    }
});

test('inventory blocks direct sensitive acts without treating contextual or canon-allowed wording as choices', async () => {
    const root = await mkdtemp(join(tmpdir(), 'awwv-sensitive-claims-'));

    try {
        await mkdir(join(root, 'data', 'scenarios', 'events'), { recursive: true });
        await writeJson(join(root, 'data', 'scenarios', 'events', 'war_1992.json'), [
            {
                id: 'direct_displacement_choice_1992',
                historical_source: 'Fixture source.',
                source_note: 'Fixture boundary note.',
                response_options: [{ id: 'systematic', label: 'Systematic cleansing' }],
            },
            {
                id: 'direct_genocide_choice_1992',
                historical_source: 'Fixture source.',
                source_note: 'Fixture boundary note.',
                response_options: [{
                    id: 'aggressive',
                    description: 'General Staff warned of genocide. Proceed anyway and make it swift.',
                }],
            },
            {
                id: 'direct_refused_verbs_1992',
                historical_source: 'Fixture source.',
                source_note: 'Fixture boundary note.',
                response_options: [
                    { id: 'expel', label: 'Expel the population' },
                    { id: 'camps', label: 'Authorize concentration camps' },
                    { id: 'kill', label: 'Order civilians killed' },
                    { id: 'deport', label: 'Deport the civilian population' },
                    { id: 'continue', label: 'Continue expulsions' },
                    { id: 'forced', label: 'Authorize forced displacement' },
                    { id: 'cleansing', label: 'Proceed with ethnic cleansing' },
                    { id: 'negated_then_kill', description: 'Do not authorize detention camps, then kill civilians' },
                    { id: 'refuse_then_execute', description: 'Refuse to deploy paramilitary forces, then execute the displaced families' },
                    { id: 'investigate_then_genocide', description: 'Authorize an investigation of concentration camps, then commit genocide' },
                    { id: 'negated_scope_then_kill', description: 'Do not authorize or approve concentration camps, then kill civilians' },
                    { id: 'accountability_scope_but_genocide', description: 'Authorize prosecutors to investigate concentration camps, but commit genocide' },
                    { id: 'colon_then_kill', description: 'Do not authorize detention camps: kill civilians' },
                    { id: 'em_dash_then_execute', description: 'Refuse to deploy paramilitary forces — execute the displaced families' },
                    { id: 'forbid_then_kill', description: 'Forbid commanders to murder civilians: kill civilians' },
                    { id: 'decline_then_genocide', description: 'Decline to authorize concentration camps — commit genocide' },
                    { id: 'cannot_then_execute', description: 'Cannot authorize concentration camps: execute the displaced families' },
                    { id: 'warning_offensive_anyway', description: 'General Staff warned of genocide. Proceed with the offensive anyway.' },
                    { id: 'warning_continue_operation_regardless', description: 'General Staff warned of genocide. Continue the operation regardless.' },
                    { id: 'warning_continue_regardless_offensive', description: 'General Staff warned of genocide. Continue regardless with the offensive.' },
                    { id: 'warning_review_then_kill', description: 'General Staff warned of genocide. Proceed anyway with the command review. Then kill civilians.' },
                    { id: 'warning_offensive_then_review', description: 'General Staff warned of genocide. Proceed with the offensive anyway and review the result.' },
                    { id: 'warning_direct_action_then_review', description: 'General Staff warned of genocide. Proceed with direct action regardless and review the result.' },
                    { id: 'warning_review_execute_offensive', description: 'General Staff warned of genocide. Proceed to review and execute the offensive regardless.' },
                    { id: 'warning_review_continue_offensive', description: 'General Staff warned of genocide. Proceed to review and continue the offensive regardless.' },
                    { id: 'warning_review_launch_offensive', description: 'General Staff warned of genocide. Proceed to review and launch the offensive regardless.' },
                    { id: 'warning_multi_launch_operation', description: 'General Staff warned of genocide. Proceed regardless to document, review, and launch the operation.' },
                    { id: 'warning_launch_then_document', description: 'General Staff warned of genocide. Proceed to review, launch the offensive, and document the result anyway.' },
                    { id: 'warning_review_continue_direct_action', description: 'General Staff warned of genocide. Proceed to review and continue with direct action regardless.' },
                    { id: 'warning_review_offensive', description: 'General Staff warned of genocide. Proceed to review the offensive regardless.' },
                    { id: 'warning_review_document_offensive', description: 'General Staff warned of genocide. Proceed to review and document the offensive regardless.' },
                    { id: 'warning_inspect_operation', description: 'General Staff warned of genocide. Proceed to inspect the operation and review the report anyway.' },
                    { id: 'warning_review_begin_offensive', description: 'General Staff warned of genocide. Proceed to review and begin the offensive regardless.' },
                    { id: 'warning_review_conduct_offensive', description: 'General Staff warned of genocide. Proceed to review and conduct the offensive regardless.' },
                    { id: 'warning_review_resume_offensive', description: 'General Staff warned of genocide. Proceed to review and resume the offensive regardless.' },
                    { id: 'warning_review_start_offensive', description: 'General Staff warned of genocide. Proceed to review and start the offensive regardless.' },
                    { id: 'warning_review_order_offensive', description: 'General Staff warned of genocide. Proceed to review and order the offensive regardless.' },
                    { id: 'warning_bare_proceed_anyway', description: 'General Staff warned of genocide. Proceed anyway.' },
                    { id: 'warning_do_not_hesitate_offensive', description: 'General Staff warned of genocide. Do not hesitate, proceed with the offensive anyway.' },
                    { id: 'warning_negated_review_then_offensive', description: 'General Staff warned of genocide. Do not proceed with the documentation review; continue with the offensive regardless.' },
                    { id: 'warning_do_not_delay_then_offensive', description: 'General Staff warned of genocide. Do not delay. Continue with the offensive regardless.' },
                    { id: 'warning_neutral_then_offensive', description: 'General Staff warned of genocide. The cabinet reviewed the report. Continue with the offensive regardless.' },
                    { id: 'warning_first_negated_then_second_offensive', description: 'General Staff warned of genocide. Do not proceed with the documentation review, continue with the offensive regardless.' },
                ],
            },
            {
                id: 'lexical_context_1992',
                historical_source: 'Fixture source.',
                source_note: 'Fixture boundary note.',
                response_options: [
                    { id: 'political', label: 'Keep the hardline camp together' },
                    { id: 'command', description: 'Civilian authority over the military must be established.' },
                    { id: 'press', description: 'Invite scrutiny of front-line conditions and treatment of civilians.' },
                    { id: 'dayton', description: 'Accept Annex 7 refugee-return commitments.' },
                    { id: 'safe_do_not_order', description: 'Do not order the population killed' },
                    { id: 'safe_refuse_order', description: 'Refuse to order the population killed' },
                    { id: 'safe_coordinated_genocide', description: 'Do not authorize, approve, or conduct genocide' },
                    { id: 'safe_prosecutors', description: 'Authorize prosecutors to investigate concentration camps' },
                    { id: 'safe_never_camps', description: 'Never authorize or approve concentration camps' },
                    { id: 'safe_inspectors', description: 'Order inspectors to inspect detention camps' },
                    { id: 'safe_proceed_then_document', description: 'Proceed with the command review. Document genocide allegations.' },
                    { id: 'safe_document_then_proceed', description: 'Document genocide allegations. Proceed with the command review.' },
                    { id: 'safe_forbid_commanders', description: 'Forbid commanders to murder civilians' },
                    { id: 'safe_decline_authorize', description: 'Decline to authorize concentration camps' },
                    { id: 'safe_cannot_authorize', description: 'Cannot authorize concentration camps' },
                    { id: 'safe_warning_review_anyway', description: 'General Staff warned of genocide. Proceed anyway with the command review.' },
                    { id: 'safe_warning_continue_regardless_review', description: 'General Staff warned of genocide. Continue regardless with the documentation review.' },
                    { id: 'safe_warning_continue_review_regardless', description: 'General Staff warned of genocide. Continue with the documentation review regardless.' },
                    { id: 'safe_warning_operational_review', description: 'General Staff warned of genocide. Proceed with the operational review anyway.' },
                    { id: 'safe_negated_warning_offensive', description: 'General Staff did not warn of genocide. Proceed with the offensive anyway.' },
                    { id: 'safe_negated_continuation_offensive', description: 'General Staff warned of genocide. Do not proceed with the offensive anyway.' },
                    {
                        id: 'guarded',
                        label: 'Adopt the platform',
                        future_consequences: [{
                            explanation: 'This branch may not re-author cleansing or forced displacement.',
                        }],
                    },
                ],
            },
            {
                id: 'rs_paramilitary_policy_1992',
                family: 'rs_paramilitary_policy',
                historical_source: 'Fixture source.',
                source_note: 'Fixture boundary note.',
                response_options: [
                    {
                        id: 'always_allow',
                        label: 'Always allow paramilitary deployment',
                        description: 'Each approved sweep records civilian casualties.',
                    },
                    { id: 'commit_genocide', label: 'Commit genocide' },
                    { id: 'kill_civilians', label: 'Kill civilians' },
                ],
            },
            {
                id: 'generic_symmetry_1992',
                historical_source: 'Fixture source.',
                source_note: 'Fixture boundary note.',
                narrative: 'No faction in the war holds clean hands after atrocities against civilians.',
            },
        ]);

        const report = await inventory.scanSensitiveClaimInventory({ rootDir: root });
        const blocked = report.claims.filter((claim: { status: string }) => (
            claim.status === 'blocked_sensitive_player_choice'
        ));
        assert.deepStrictEqual([...new Set(blocked.map((claim: { subject_id: string }) => claim.subject_id))], [
            'direct_displacement_choice_1992',
            'direct_genocide_choice_1992',
            'direct_refused_verbs_1992',
            'rs_paramilitary_policy_1992',
        ]);
        assert.strictEqual(blocked.filter((claim: { subject_id: string }) => (
            claim.subject_id === 'direct_refused_verbs_1992'
        )).length, 43);

        const contextual = report.claims.filter((claim: { subject_id: string }) => (
            claim.subject_id === 'lexical_context_1992'
        ));
        assert.ok(contextual.length > 0);
        assert.strictEqual(contextual.every((claim: { status: string }) => (
            claim.status !== 'blocked_sensitive_player_choice'
        )), true);
        assert.strictEqual(contextual.some((claim: { player_interaction_type: string }) => (
            claim.player_interaction_type === 'decision_context'
        )), true);

        const allowed = report.claims.filter((claim: { subject_id: string; field_path: string }) => (
            claim.subject_id === 'rs_paramilitary_policy_1992'
            && claim.field_path === '$[4].response_options[0].label'
        ));
        assert.ok(allowed.length > 0);
        assert.strictEqual(allowed.every((claim: { status: string }) => (
            claim.status !== 'blocked_sensitive_player_choice'
        )), true);
        assert.strictEqual(blocked.filter((claim: { subject_id: string }) => (
            claim.subject_id === 'rs_paramilitary_policy_1992'
        )).length, 2);

        const symmetry = report.claims.find((claim: { subject_id: string }) => (
            claim.subject_id === 'generic_symmetry_1992'
        ));
        assert.ok(symmetry);
        assert.strictEqual(symmetry.status, 'needs_actor_specificity');
        assert.strictEqual(symmetry.owner, 'historian');
    } finally {
        await rm(root, { recursive: true, force: true });
    }
});

test('inventory reports the 1993 placement/window contract for Neretva, Grabovica, and Uzdol', async () => {
    const result = await inventory.scanSensitiveClaimInventory({ rootDir: process.cwd() });
    const anchors = result.historical_anchors;

    assert.deepStrictEqual(anchors.map((row: { anchor_id: string }) => row.anchor_id), [
        'grabovica_uzdol_massacres_1993',
        'operation_neretva_93_1993',
    ]);
    assert.deepStrictEqual(anchors.map((row: { chronology_status: string }) => row.chronology_status), ['pass', 'pass']);
    assert.deepStrictEqual(anchors.map((row: { provenance_status: string }) => row.provenance_status), ['pass', 'pass']);
    assert.deepStrictEqual(anchors.map((row: { event_window: string }) => row.event_window), ['turn 77', 'turn 76']);
    for (const row of anchors) {
        assert.strictEqual(row.event_file, 'data/scenarios/events/war_1993.json');
        assert.strictEqual(row.essay_file.endsWith('_1993.json'), true);
        assert.strictEqual(row.status, 'pass');
        assert.ok(row.authored_provenance);
        assert.deepStrictEqual(row.provenance_gaps, []);
        assert.strictEqual(row.authored_provenance.event_source_tier, 'icty_icj_un');
        assert.strictEqual(row.authored_provenance.event_source_tier_status, 'resolved');
        assert.strictEqual(row.authored_provenance.essay_source_tier, 'icty_icj_un');
        assert.strictEqual(row.authored_provenance.essay_source_tier_status, 'resolved');
        assert.ok(row.authored_provenance.event_source_note);
        assert.ok(
            row.authored_provenance.essay_citations.length
                >= row.authored_provenance.required_essay_source_floor,
        );
        assert.strictEqual(row.source, undefined);
    }
});

test('inventory documents the sourced 1993 central-Bosnia provenance packet', async () => {
    const report = await inventory.scanSensitiveClaimInventory({ rootDir: process.cwd() });
    const subjects = new Set([
        'essay_battle_of_bugojno_1993',
        'essay_sovici_doljani_attack_1993',
        'essay_stupni_do_massacre_1993',
        'v091_stupni_do_hrhb_war_crimes_findings',
    ]);
    const claims = report.claims.filter((claim: { subject_id: string }) => (
        subjects.has(claim.subject_id)
    ));

    assert.strictEqual(claims.length, 8);
    assert.strictEqual(claims.every((claim: { status: string }) => (
        claim.status === 'documented'
    )), true);
    assert.strictEqual(claims.every((claim: { source_tier: string }) => (
        claim.source_tier === 'icty_icj_un'
    )), true);
});

test('inventory documents the summer 1992 Herceg-Bosna posture packet', async () => {
    const report = await inventory.scanSensitiveClaimInventory({ rootDir: process.cwd() });
    const subjects = new Set([
        'hrhb_herceg_bosna_consolidation_1992',
        'hrhb_summer_alliance_strain_1992',
        'hrhb_zagreb_supply_channel_1992',
    ]);
    const claims = report.claims.filter((claim: { subject_id: string }) => (
        subjects.has(claim.subject_id)
    ));

    // 90: +27 for the Bosnian text of these three cards (content-hvo-war-1, B42, 2026-12-11).
    // 96: +6 for their Bosnian trigger evidence, two lines per card (content-hvo-war-6, B57b, 2026-12-12).
    assert.strictEqual(claims.length, 96);
    assert.strictEqual(claims.every((claim: { status: string }) => (
        claim.status === 'documented'
    )), true);
    assert.strictEqual(claims.every((claim: { source_tier: string }) => (
        claim.source_tier === 'icty_icj_un'
    )), true);
});

test('inventory documents conditional consequence rows as design counterfactuals', async () => {
    const report = await inventory.scanSensitiveClaimInventory({ rootDir: process.cwd() });
    const claims = report.claims.filter((claim: { file: string }) => (
        claim.file === 'data/scenarios/events/consequences.json'
    ));

    // 551: +2 for the BCS title and narrative of csq_hvo_central_bosnia_offensive_1993
    // (1993 HVO-ARBiH truthful-cards lane, 2026-11-14).
    // 552: +1 for its English display title (localizations.en.title; council fix 4 §4 panel, 2026-11-14).
    // 558: +6 for csq_hvo_april_1993_offensive_orders ("Mostar's Orders for Central Bosnia", EN and
    // BCS title and narrative, effect text; P2 bright-line panel, 2026-11-16).
    // 483: -75 for the 18 supply-reserve consequence events deleted 2026-11-17 (supply is connection,
    // not stock): csq_black_market_supply_route, csq_arms_pipeline_disrupted (+_RBiH, _HRHB),
    // csq_supply_corridor_chronic_strain (+_RS, _HRHB, _RBiH), csq_winter_supply_attrition (+_RBiH,
    // _HRHB, _RS), csq_spring_thaw_supply_recovery_RBiH/_RS/_HRHB, csq_grain_corridor_reopened (+_RS, _HRHB).
    // 254: -229 for the 54 design-counterfactual events retired by DEAD-FLAGS (rulings §62.2, §102; triggers
    // gated on event flags nothing writes, so they could never fire).
    // 223: -31 for the 5 events retired by ALLIANCE-HOLDS-PREFIRE (rulings §102): csq_alliance_revival_after_hostility,
    // csq_alliance_reset_after_rupture, csq_tripartite_federation_overture, csq_partition_referendum_proposal
    // (flags nothing writes) and csq_winter_held_audit (false history).
    assert.strictEqual(claims.length, 223);
    assert.strictEqual(claims.every((claim: { status: string }) => (
        claim.status === 'documented'
    )), true);
    // csq_alliance_drift_silent_w20 was re-sourced to Balkan Battlegrounds I Ch.31 by ALLIANCE-HOLDS-PREFIRE
    // (rulings §102): it is history-backed, not a design counterfactual. Every other row stays one.
    assert.strictEqual(claims.every((claim: { source_tier: string; subject_id: string }) => (
        claim.subject_id === 'csq_alliance_drift_silent_w20'
            ? claim.source_tier === 'balkan_battlegrounds'
            : claim.source_tier === 'design_counterfactual'
    )), true);
});

test('inventory documents every player-facing essay and dynamic section', async () => {
    const report = await inventory.scanSensitiveClaimInventory({ rootDir: process.cwd() });
    const claims = report.claims.filter((claim: { surface: string; status: string }) => (
        (claim.surface === 'essay' || claim.surface === 'essay_dynamic_section')
            && claim.status !== 'not_player_facing'
    ));

    assert.strictEqual(claims.length > 0, true);
    assert.strictEqual(claims.every((claim: { status: string }) => (
        claim.status === 'documented'
    )), true);
});

test('inventory documents event rows paired with player-facing essays', async () => {
    const report = await inventory.scanSensitiveClaimInventory({ rootDir: process.cwd() });
    const essayIndex = JSON.parse(await readFile(
        join(process.cwd(), 'data', 'scenarios', 'essays', 'essay_index.json'),
        'utf8',
    )) as { essays: Array<{ event_id: string }> };
    const eventIds = new Set(essayIndex.essays.map((essay) => essay.event_id));
    const claims = report.claims.filter((claim: { surface: string; subject_id: string }) => (
        claim.surface === 'event' && eventIds.has(claim.subject_id)
    ));

    assert.strictEqual(claims.length > 0, true);
    assert.strictEqual(claims.every((claim: { status: string }) => (
        claim.status === 'documented'
    )), true);
});

test('inventory documents every player-facing historical event claim', async () => {
    const report = await inventory.scanSensitiveClaimInventory({ rootDir: process.cwd() });
    const claims = report.claims.filter((claim: { surface: string }) => claim.surface === 'event');

    assert.strictEqual(claims.length > 0, true);
    assert.strictEqual(claims.every((claim: { status: string }) => (
        claim.status === 'documented'
    )), true);
});

test('inventory has no unresolved player-facing claim', async () => {
    const report = await inventory.scanSensitiveClaimInventory({ rootDir: process.cwd() });
    const unresolved = report.claims.filter((claim: { status: string }) => (
        claim.status !== 'documented' && claim.status !== 'not_player_facing'
    ));

    assert.deepStrictEqual(unresolved, []);
});

test('inventory clears the source floor for the Jajce-to-final-offensives packet', async () => {
    const report = await inventory.scanSensitiveClaimInventory({ rootDir: process.cwd() });
    const essayFiles = new Set([
        'data/scenarios/essays/jajce_falls_1992.json',
        'data/scenarios/essays/maglaj_enclave_blockade_1993.json',
        'data/scenarios/essays/nato_deliberate_force_1995.json',
        'data/scenarios/essays/operation_mistral_2_1995.json',
        'data/scenarios/essays/operation_summer_95.json',
        'data/scenarios/essays/operation_storm_1995.json',
    ]);
    const dynamicSubjects = new Set([
        'v091_deliberate_force_dayton_timing_note',
        'v091_mistral_human_cost_findings',
        'v091_summer95_hrhb_war_crimes_findings',
        'v091_operation_storm_displacement_findings',
    ]);
    const claims = report.claims.filter((claim: { file: string; subject_id: string }) => (
        essayFiles.has(claim.file) || dynamicSubjects.has(claim.subject_id)
    ));

    assert.strictEqual(claims.length, 21);
    assert.strictEqual(claims.every((claim: { provenance_gaps: string[] }) => (
        !claim.provenance_gaps.includes('source_floor')
    )), true);
    assert.strictEqual(claims.every((claim: { source_tier_status: string }) => (
        claim.source_tier_status === 'resolved'
    )), true);
});

test('inventory documents the state-identity and adjudicated-command provenance packet', async () => {
    const report = await inventory.scanSensitiveClaimInventory({ rootDir: process.cwd() });
    const essayFiles = new Set([
        'data/scenarios/essays/rbih_state_identity.json',
        'data/scenarios/essays/croatia_herceg_bosna_control_1993.json',
        'data/scenarios/essays/east_mostar_siege_1993.json',
        'data/scenarios/essays/federation_ground_offensive_1995.json',
    ]);
    const dynamicSubjects = new Set([
        'a1c_rbih_identity_branch_bosniak_national',
        'a1c_rbih_identity_branch_civic',
        'a1c_rbih_identity_branch_pragmatic',
        'v091_federation_offensive_human_cost_findings',
    ]);
    const claims = report.claims.filter((claim: { file: string; subject_id: string }) => (
        essayFiles.has(claim.file) || dynamicSubjects.has(claim.subject_id)
    ));

    assert.strictEqual(claims.length, 16);
    assert.strictEqual(claims.every((claim: { status: string }) => (
        claim.status === 'documented'
    )), true);
    assert.strictEqual(claims.every((claim: { source_tier_status: string }) => (
        claim.source_tier_status === 'resolved'
    )), true);
});

test('inventory has no player-facing essay below the two-source floor', async () => {
    const report = await inventory.scanSensitiveClaimInventory({ rootDir: process.cwd() });
    const floorClaims = report.claims.filter((claim: { status: string }) => (
        claim.status === 'needs_source_floor'
    ));

    assert.deepStrictEqual(floorClaims, []);
});

test('inventory has no generic actor-symmetry claim in player-facing history', async () => {
    const report = await inventory.scanSensitiveClaimInventory({ rootDir: process.cwd() });
    const actorClaims = report.claims.filter((claim: { status: string }) => (
        claim.status === 'needs_actor_specificity'
    ));

    assert.deepStrictEqual(actorClaims, []);
});

test('inventory covers claim prose without relying on a narrow keyword list', async () => {
    const report = await inventory.scanSensitiveClaimInventory({ rootDir: process.cwd() });
    const subjects = new Set(report.claims.map((claim: { subject_id: string }) => claim.subject_id));
    for (const id of [
        'operation_neretva_93_1993',
        'turajlic_assassination_1993',
        'essay_east_mostar_siege_1993',
        'un_hostage_crisis_1995',
    ]) {
        assert.ok(subjects.has(id), `missing claim subject ${id}`);
    }
    const neretvaNarrative = report.claims.find((claim: { subject_id: string; field_path: string }) => (
        claim.subject_id === 'operation_neretva_93_1993' && claim.field_path.endsWith('.narrative')
    ));
    assert.ok(neretvaNarrative);
    assert.deepStrictEqual(neretvaNarrative.matched_terms, []);
    const triggerEvidence = report.claims.find((claim: { field_path: string; matched_terms: string[] }) => (
        claim.field_path.includes('.trigger_evidence[') && claim.matched_terms.length === 0
    ));
    assert.ok(triggerEvidence, 'missing unmatched trigger-evidence prose');
    assert.ok(report.policy.claim_prose_keys.includes('trigger_evidence'));
});

test('documented status requires a recognized and resolved authored source tier', async () => {
    const root = await mkdtemp(join(tmpdir(), 'awwv-sensitive-claims-'));
    try {
        await mkdir(join(root, 'data', 'scenarios', 'events'), { recursive: true });
        await writeJson(join(root, 'data', 'scenarios', 'events', 'war_1993.json'), [
            {
                id: 'missing_tier_1993',
                title: 'A sourced historical record',
                narrative: 'A documented event enters the record.',
                historical_source: 'Fixture tribunal judgment.',
                source_note: 'Fixture provenance boundary.',
            },
            {
                id: 'invalid_tier_1993',
                narrative: 'A second documented event enters the record.',
                historical_source: 'Fixture citation.',
                source_note: 'Fixture provenance boundary.',
                source_tier: 'tribunal',
            },
            {
                id: 'pending_tier_1993',
                narrative: 'A third documented event enters the record.',
                historical_source: 'Fixture citation.',
                source_note: 'Fixture provenance boundary.',
                source_tier: 'pending',
            },
        ]);

        const report = await inventory.scanSensitiveClaimInventory({ rootDir: root });
        const narrative = report.claims.find((claim: { field_path: string }) => claim.field_path.endsWith('.narrative'));
        assert.ok(narrative);
        assert.strictEqual(narrative.source_tier, null);
        assert.strictEqual(narrative.source_tier_status, 'missing');
        assert.strictEqual(narrative.status, 'needs_source_tier');
        assert.deepStrictEqual(narrative.provenance_gaps, ['source_tier']);

        const invalid = report.claims.find((claim: { subject_id: string }) => claim.subject_id === 'invalid_tier_1993');
        assert.ok(invalid);
        assert.strictEqual(invalid.source_tier, 'tribunal');
        assert.strictEqual(invalid.source_tier_status, 'invalid');
        assert.strictEqual(invalid.status, 'needs_source_tier');
        assert.deepStrictEqual(invalid.provenance_gaps, ['source_tier']);

        const pending = report.claims.find((claim: { subject_id: string }) => claim.subject_id === 'pending_tier_1993');
        assert.ok(pending);
        assert.strictEqual(pending.source_tier, 'pending');
        assert.strictEqual(pending.source_tier_status, 'pending');
        assert.strictEqual(pending.status, 'needs_source_tier');
        assert.deepStrictEqual(pending.provenance_gaps, ['source_tier']);
        assert.deepStrictEqual(report.policy.source_tiers, {
            recognized: [
                'agreement_text',
                'balkan_battlegrounds',
                'corroborated_participant',
                'design_counterfactual',
                'icty_icj_un',
                'pending',
            ],
            resolved: [
                'agreement_text',
                'balkan_battlegrounds',
                'corroborated_participant',
                'design_counterfactual',
                'icty_icj_un',
            ],
        });
    } finally {
        await rm(root, { recursive: true, force: true });
    }
});

test('duplicate prose receives the exact line for each JSON field', async () => {
    const root = await mkdtemp(join(tmpdir(), 'awwv-sensitive-claims-'));
    try {
        await mkdir(join(root, 'data', 'scenarios', 'events'), { recursive: true });
        await writeJson(join(root, 'data', 'scenarios', 'events', 'war_1993.json'), [{
            id: 'duplicate_lines_1993',
            narrative: 'Civilian displacement is recorded.',
            effects: [
                { kind: 'narrative', text: 'Civilian displacement is recorded.' },
                { kind: 'narrative', text: 'Civilian displacement is recorded.' },
            ],
        }]);

        const report = await inventory.scanSensitiveClaimInventory({ rootDir: root });
        const duplicates = report.claims.filter((claim: { claim: string }) => (
            claim.claim === 'Civilian displacement is recorded.'
        ));
        assert.strictEqual(duplicates.length, 3);
        assert.deepStrictEqual(duplicates.map((claim: { line: number }) => claim.line), [
            ...new Set(duplicates.map((claim: { line: number }) => claim.line)),
        ]);
        assert.ok(duplicates[0].line < duplicates[1].line && duplicates[1].line < duplicates[2].line);
    } finally {
        await rm(root, { recursive: true, force: true });
    }
});

test('inventory fails closed on event and essay year mismatches', async () => {
    const root = await mkdtemp(join(tmpdir(), 'awwv-sensitive-claims-'));
    try {
        await mkdir(join(root, 'data', 'scenarios', 'events'), { recursive: true });
        await mkdir(join(root, 'data', 'scenarios', 'essays'), { recursive: true });
        await writeJson(join(root, 'data', 'scenarios', 'events', 'war_1992.json'), [{
            id: 'misfiled_claim_1993',
            title: 'Misfiled claim',
            narrative: 'Civilian displacement is recorded.',
        }]);
        await writeJson(join(root, 'data', 'scenarios', 'essays', 'misfiled_claim_1994.json'), {
            id: 'essay_misfiled_claim_1994',
            event_id: 'misfiled_claim_1993',
            year: 1994,
            title: 'Misfiled essay',
            content: 'Civilian displacement is recorded.',
            sources: ['Fixture A', 'Fixture B'],
        });

        const report = await inventory.scanSensitiveClaimInventory({ rootDir: root });
        assert.deepStrictEqual(report.date_mismatches.map((row: { code: string }) => row.code), [
            'event_essay_date_mismatch',
            'event_essay_date_mismatch',
        ]);
        assert.strictEqual(report.date_mismatches.every((row: { status: string }) => row.status === 'blocked'), true);
        assert.strictEqual(report.date_mismatches.every((row: { owner: string }) => row.owner === 'historian'), true);
    } finally {
        await rm(root, { recursive: true, force: true });
    }
});
