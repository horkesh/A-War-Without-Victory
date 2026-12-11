import { execFileSync } from 'child_process';
import { describe, expect, it } from 'vitest';

describe('event notification residual diagnostic', () => {
    it('pins the current missing recipient-block floor', () => {
        const output = execFileSync(
            process.execPath,
            ['tools/diagnostics/event_notification_residuals.cjs', '--json'],
            { encoding: 'utf-8' },
        );
        const payload = JSON.parse(output);

        // RB5 (2026-11-23): the HRHB halt card's four blocks are classified blocked-sensitive (an
        // internal staff order; other sides see only the waves). content-hvo-war-1 (2026-12-11): the four onset
        // stand-off decision cards are classified the same way (16 blocks; other sides see only the fighting).
        expect(payload.rows).toBe(7);
        expect(payload.missing_blocks).toBe(24);
        expect(payload.classified_blocks).toBe(24);
        expect(payload.unclassified_blocks).toBe(0);
        expect(payload.residuals.map((row: { event: string }) => row.event).sort()).toEqual([
            'ahmici_roadblock_1992',
            'busovaca_attack_1993',
            'gv_attack_1993',
            'hrhb_minority_policy_1993',
            'hvo_arbih_tensions_rise_1992__onset',
            'visit_to_front_hrhb',
            'visit_to_front_rs',
        ]);
        expect(payload.residuals.flatMap((row: { missing: Array<{ bucket: string }> }) => row.missing).map((entry: { bucket: string }) => entry.bucket)).toEqual(Array(24).fill('blocked-sensitive'));
    });
});
