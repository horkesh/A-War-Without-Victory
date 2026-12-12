import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'vitest';

const require = createRequire(import.meta.url);
const inventory = require('../tools/diagnostics/codex_sensitive_claim_inventory.cjs');

type EventRow = {
    id: string;
    narrative?: string;
    source_note?: string;
};

const EVENT_FILES = [
    'data/scenarios/events/war_1992.json',
    'data/scenarios/events/war_1993.json',
    'data/scenarios/events/war_1994.json',
    'data/scenarios/events/war_1995.json',
] as const;

const SOURCE_NOTE_EVENT_IDS = [
    'battle_of_the_barracks_sarajevo',
    'battle_of_the_barracks_tuzla',
    'battle_of_the_barracks_zenica',
    'battle_of_the_barracks_visoko',
    'drina_valley_ethnic_cleansing_1992',
    'operation_corridor_1992',
    'london_conference_1992',
    'hvo_arbih_tensions_rise_1992',
    'jajce_falls_1992',
    'srebrenica_enclave_forms_1992',
    'central_bosnia_fighting_1993',
    'markale_area_shelling_1993',
    'morillon_enters_srebrenica_1993',
    'srebrenica_shelling_1993',
    'un_resolution_819_srebrenica_1993',
    'srebrenica_demilitarization_1993',
    'markale_massacre_1994',
    'anti_sniping_agreement_1994',
    'srebrenica_falls_1995',
    'zepa_falls_1995',
    'second_markale_massacre_1995',
    // §6 camp-system family (Prijedor camp system + HVO detention camps).
    // Documentary Ring-2 representation rows; provenance-only source notes.
    'omarska_camp_1992',
    'keraterm_camp_1992',
    'trnopolje_camp_1992',
    'hvo_detention_camps_1993',
    // §6 Ring-3 informational timeline records (Srebrenica column C9 + UN
    // safe-area enforcement-failure C11). Provenance-only source notes; no
    // response options, no hashed-state effects (narrative effect only).
    'srebrenica_column_breakout_1995',
    'un_safe_area_enforcement_1995',
] as const;

// Rows whose source_note names the judgments instead of carrying the
// provenance-only boundary sentence (panel P2 R11, 2026-12-12). The note must
// name the Kordić and Blaškić appeals and keep its date anchor, must not carry
// the boundary meta phrases, and may contain no figures beyond the anchor.
const CITED_SOURCE_NOTE_EVENT_IDS = [
    'ahmici_massacre_1993',
] as const;

const CITED_SOURCE_NOTE_REQUIRED: Record<(typeof CITED_SOURCE_NOTE_EVENT_IDS)[number], readonly string[]> = {
    ahmici_massacre_1993: ['Kordić', 'Blaškić', 'appeals', '16 April 1993'],
};

const SOURCE_NOTE_META_PHRASES = [
    'same-id essay sources',
    'adds no casualty figures',
    'causal claims',
    'prohibited player choices',
    'alternate-outcome prevention framing',
] as const;

const REQUIRED_BOUNDARY_PHRASES = [
    'adds no casualty figures',
    'causal claims',
    'prohibited player choices',
] as const;

const BARRACKS_EVENT_IDS = [
    'battle_of_the_barracks_sarajevo',
    'battle_of_the_barracks_tuzla',
    'battle_of_the_barracks_zenica',
    'battle_of_the_barracks_visoko',
] as const;

function loadRows(): EventRow[] {
    return EVENT_FILES.flatMap((file) => JSON.parse(readFileSync(file, 'utf8')) as EventRow[]);
}

test('sensitive-history Srebrenica/Zepa rows carry provenance-only source notes', () => {
    const rowsById = new Map(loadRows().map((row) => [row.id, row]));

    for (const id of SOURCE_NOTE_EVENT_IDS) {
        const row = rowsById.get(id);
        assert.ok(row, `missing event row ${id}`);
        assert.ok(row.source_note, `missing source_note for ${id}`);
        for (const phrase of REQUIRED_BOUNDARY_PHRASES) {
            assert.ok(
                row.source_note.includes(phrase),
                `source_note for ${id} must preserve boundary phrase: ${phrase}`,
            );
        }
        if (BARRACKS_EVENT_IDS.includes(id as (typeof BARRACKS_EVENT_IDS)[number])) {
            assert.ok(
                row.source_note.includes('equipment quantities'),
                `source_note for ${id} must preserve equipment-quantity boundary`,
            );
            assert.ok(
                row.source_note.includes('alternate-outcome framing'),
                `source_note for ${id} must preserve alternate-outcome boundary`,
            );
        } else {
            assert.ok(
                row.source_note.includes('alternate-outcome prevention framing'),
                `source_note for ${id} must preserve prevention-framing boundary`,
            );
        }
    }
});

test('cited sensitive-history source notes name their judgments and carry no figures', () => {
    const rowsById = new Map(loadRows().map((row) => [row.id, row]));

    for (const id of CITED_SOURCE_NOTE_EVENT_IDS) {
        const row = rowsById.get(id);
        assert.ok(row, `missing event row ${id}`);
        const note = row.source_note;
        assert.ok(note, `missing source_note for ${id}`);
        for (const required of CITED_SOURCE_NOTE_REQUIRED[id]) {
            assert.ok(note.includes(required), `source_note for ${id} must name: ${required}`);
        }
        for (const meta of SOURCE_NOTE_META_PHRASES) {
            assert.ok(!note.includes(meta), `source_note for ${id} must not carry meta phrase: ${meta}`);
        }
        const rest = CITED_SOURCE_NOTE_REQUIRED[id].reduce((text, required) => text.split(required).join(''), note);
        assert.ok(!/\d/.test(rest), `source_note for ${id} must carry no figures beyond its date anchor`);
    }
});

test('Srebrenica/Zepa source notes do not introduce forbidden gameplay framing', () => {
    const scannedIds: readonly string[] = [...SOURCE_NOTE_EVENT_IDS, ...CITED_SOURCE_NOTE_EVENT_IDS];
    const sourceNotes = loadRows()
        .filter((row) => scannedIds.includes(row.id))
        .map((row) => row.source_note ?? '')
        .join('\n');

    for (const forbidden of ['prevent genocide', 'prevented genocide', 'reward', 'lever']) {
        assert.ok(
            !sourceNotes.toLowerCase().includes(forbidden),
            `source notes must not introduce forbidden sensitive-history framing: ${forbidden}`,
        );
    }
});

test('every inventoried sensitive claim has an explicit status and owner', async () => {
    const report = await inventory.scanSensitiveClaimInventory({ rootDir: process.cwd() });
    assert.ok(report.claims.length > 0);
    for (const claim of report.claims) {
        assert.ok(claim.status, `missing status for ${claim.claim_id}`);
        assert.ok(claim.owner, `missing owner for ${claim.claim_id}`);
        assert.ok(claim.subject_id, `missing subject_id for ${claim.claim_id}`);
        assert.ok(claim.ring, `missing ring for ${claim.claim_id}`);
        assert.ok(claim.player_interaction_type, `missing interaction type for ${claim.claim_id}`);
    }
});

test('production choice classification has no direct refused acts and excludes lexical references', async () => {
    const report = await inventory.scanSensitiveClaimInventory({ rootDir: process.cwd() });
    const blockedSubjects = [...new Set(report.claims
        .filter((claim: { status: string }) => claim.status === 'blocked_sensitive_player_choice')
        .map((claim: { subject_id: string }) => claim.subject_id))]
        .sort();

    for (const falsePositive of [
        'dayton_talks_begin_1995',
        'karadzic_mladic_split_1995',
        'rs_paramilitary_policy_1992',
        'strategic_posture_review_hrhb',
        'visit_to_front_hrhb',
    ]) {
        assert.strictEqual(blockedSubjects.includes(falsePositive), false, falsePositive);
    }
    assert.deepStrictEqual(blockedSubjects, [] as string[]);
});

test('Neretva, Grabovica, and Uzdol anchors are source-owned September 1993 content', async () => {
    const report = await inventory.scanSensitiveClaimInventory({ rootDir: process.cwd() });
    assert.strictEqual(report.historical_anchors.length, 2);
    const expectedWindows: Record<string, string> = {
        operation_neretva_93_1993: 'turn 76',
        grabovica_uzdol_massacres_1993: 'turn 77',
    };
    for (const anchor of report.historical_anchors) {
        assert.strictEqual(anchor.chronology_status, 'pass', `${anchor.anchor_id} historical placement mismatch`);
        assert.strictEqual(anchor.event_window, expectedWindows[anchor.anchor_id], anchor.anchor_id);
        assert.strictEqual(anchor.provenance_status, 'pass');
        assert.strictEqual(anchor.status, 'pass');
        assert.deepStrictEqual(anchor.provenance_gaps, []);
        assert.strictEqual(anchor.authored_provenance.event_source_tier, 'icty_icj_un');
        assert.strictEqual(anchor.authored_provenance.event_source_tier_status, 'resolved');
        assert.strictEqual(anchor.authored_provenance.essay_source_tier, 'icty_icj_un');
        assert.strictEqual(anchor.authored_provenance.essay_source_tier_status, 'resolved');
        assert.ok(anchor.authored_provenance.event_source_note);
        assert.ok(Array.isArray(anchor.authored_provenance.essay_citations));
        assert.ok(
            anchor.authored_provenance.essay_citations.length
                >= anchor.authored_provenance.required_essay_source_floor,
        );
        assert.strictEqual(anchor.source, undefined);
        assert.strictEqual(anchor.owner, 'historian');
    }
});
