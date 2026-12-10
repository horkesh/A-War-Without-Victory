/**
 * MOVEMENT-MERGE-PRESERVED-WINS (engine audit 10, rulings §549.5, 2026-12-10; defect fix,
 * §205.4 flag, DEFAULT OFF).
 *
 * In replacement mode, `generateAllBotOrdersOsid` keeps every untagged movement order
 * (player / operation / reserve systems) as "authoritative", then merges
 * `{ ...preserved, ...mergedBotOrders }`, so a bot order for the same brigade overwrites it,
 * against the comment's own intent. Receipt (audit 9 §6, resume w84 -> w85, validated against
 * the reference save): hvo_2nd_guard_mechanized's untagged order to op:zepce:ozimica_2 was
 * replaced by a bot_discretionary order to op:listica:lise. Rule broken: a preserved order wins.
 *
 * ON: preserved orders win the merge (`{ ...mergedBotOrders, ...preserved }`).
 * OFF: the pre-fix precedence.
 * Attack orders are not touched (no live receipt; audit 9 §6 counted 0 ATTACK_RETARGET).
 *
 * Reads `process.env.AWWV_MOVEMENT_MERGE_PRESERVED_WINS` unless a test override is set.
 * DEFAULT OFF: unset => OFF; '1' / 'true' / 'on' / 'yes' => ON; any other value => OFF.
 */

let _override: boolean | null = null;

export function isMovementMergePreservedWinsEnabled(): boolean {
    if (_override !== null) return _override;
    const raw = typeof process === 'undefined' ? undefined : process.env.AWWV_MOVEMENT_MERGE_PRESERVED_WINS;
    if (raw === undefined) return false;
    const v = raw.trim().toLowerCase();
    return v === '1' || v === 'true' || v === 'on' || v === 'yes';
}

/** Test-only: force the flag on/off; `null` falls back to the env. */
export function setMovementMergePreservedWinsOverride(value: boolean | null): void {
    _override = value;
}

/** Replacement-mode merge of preserved (non-bot) and newly generated bot movement orders. */
export function mergeReplacementMovementOrders<T>(
    preserved: Record<string, T>,
    generated: Record<string, T>,
): Record<string, T> {
    return isMovementMergePreservedWinsEnabled()
        ? { ...generated, ...preserved }
        : { ...preserved, ...generated };
}
