/**
 * The DLNR receipt's "source can spare" test (tools/dlnr_recall_receipt.ts), mirroring the engine's
 * `canReleaseHomeRecallDonor` (src/sim/combat/commander/decide.ts):
 * - rear and reserve brigades (tier 0, 1) always;
 * - a line brigade (tier 2) as `canReleaseReliefDonor` rules: source line above its minimum and
 *   source threat <= 250;
 * - Codex #919 (§97 amendment, which the receipt omitted): OR the home sector's threat is over 250,
 *   the source's is at or under 250, and the source keeps at least one other line brigade.
 * The receipt counts the source's whole assigned line (it does not model donors reserved earlier in
 * the same pass), so "keeps one other" is a line of 2 or more.
 */
export const DLNR_THREAT_LIMIT = 250;

export function dlnrReceiptSpare(args: {
    tier: number;
    sourceLine: number;
    sourceMin: number;
    sourceThreat: number;
    homeThreat: number;
}): boolean {
    const { tier, sourceLine, sourceMin, sourceThreat, homeThreat } = args;
    if (tier < 2) return true;
    if (sourceLine > sourceMin && sourceThreat <= DLNR_THREAT_LIMIT) return true;
    return homeThreat > DLNR_THREAT_LIMIT && sourceThreat <= DLNR_THREAT_LIMIT && sourceLine >= 2;
}
