import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { dlnrReceiptSpare } from '../tools/lib/dlnr_release.js';

// Codex #919 (r4733238119): the DLNR receipt's spare test omitted the engine's §97 line-donor release
// (decide.ts canReleaseHomeRecallDonor: home threat over 250, source at or under 250, one other line
// brigade stays), so it under-counted missed recalls the engine would have made.
describe('DLNR receipt spare test mirrors canReleaseHomeRecallDonor', () => {
    const base = { tier: 2, sourceLine: 2, sourceMin: 2, sourceThreat: 100, homeThreat: 100 };

    it('rear and reserve brigades always spare', () => {
        expect(dlnrReceiptSpare({ ...base, tier: 0, sourceLine: 0, sourceThreat: 900 })).toBe(true);
        expect(dlnrReceiptSpare({ ...base, tier: 1, sourceLine: 0, sourceThreat: 900 })).toBe(true);
    });

    it('a line brigade spares above the source minimum at threat <= 250 (canReleaseReliefDonor)', () => {
        expect(dlnrReceiptSpare({ ...base, sourceLine: 3 })).toBe(true);
        expect(dlnrReceiptSpare({ ...base, sourceLine: 3, sourceThreat: 251 })).toBe(false);
        expect(dlnrReceiptSpare(base)).toBe(false);
    });

    it('§97: a home over threat 250 takes a line brigade at the minimum if one other stays', () => {
        expect(dlnrReceiptSpare({ ...base, homeThreat: 251 })).toBe(true);
        expect(dlnrReceiptSpare({ ...base, homeThreat: 250 })).toBe(false);
        expect(dlnrReceiptSpare({ ...base, homeThreat: 251, sourceLine: 1, sourceMin: 1 })).toBe(false);
        expect(dlnrReceiptSpare({ ...base, homeThreat: 251, sourceThreat: 251 })).toBe(false);
    });

    it('the engine still carries the rule the receipt mirrors, and the receipt uses it', () => {
        const decide = readFileSync(new URL('../src/sim/combat/commander/decide.ts', import.meta.url), 'utf8');
        expect(decide).toMatch(/return homeSector\.threat_ratio > 250\s*&& source\.threat_ratio <= 250\s*&& staying\.some\(\(id\) => id !== brigade\.id\);/);
        const receipt = readFileSync(new URL('../tools/dlnr_recall_receipt.ts', import.meta.url), 'utf8');
        expect(receipt).toMatch(/const spare = dlnrReceiptSpare\(\{ tier: p\.tier, sourceLine: srcLine, sourceMin: p\.x\.min, sourceThreat: p\.x\.s\.threat_ratio \?\? 0, homeThreat: home\.s\.threat_ratio \?\? 0 \}\);/);
    });
});
