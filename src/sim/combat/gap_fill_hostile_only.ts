/**
 * GAP-FILL-HOSTILE-ONLY (engine audit 4, rulings §526, 2026-12-10; defect fix, §205.4 flag,
 * DEFAULT OFF).
 *
 * `findAdjacentFrontGap` (bot_brigade_movement_ai.ts) takes `enemy_neighbors` from
 * `osid_graph_analysis`, which counts every non-own, non-null controller as an enemy and has no
 * alliance check. With RBiH and HRHB allied, a cell whose only non-own neighbours are the ally
 * reads as an undefended front, so the gap fill steps a brigade onto it every week and front
 * distribution sends it back (Knez Domagoj hodbina_2 ↔ jasenica t100-181, entrenchment 0).
 * Rule broken: a gap is a front cell, and a front faces an enemy.
 *
 * ON: `findAdjacentFrontGap` accepts a gap only if at least one of its non-own neighbours is
 * hostile by `isFriendlyFaction` (the turn's live `war_alliance_rbih_hrhb`): while RBiH and HRHB
 * are allied an ally-only gap is refused; at war (alliance at or below the allied threshold) an
 * RBiH neighbour is hostile to HRHB and the reverse, so the gap is accepted as before.
 * OFF: the pre-fix behaviour.
 *
 * Reads `process.env.AWWV_GAP_FILL_HOSTILE_ONLY` unless a test override is set. DEFAULT OFF:
 * '1' / 'true' / 'on' / 'yes' => ON; anything else (unset included) => OFF.
 */

let _override: boolean | null = null;

export function isGapFillHostileOnlyEnabled(): boolean {
    if (_override !== null) return _override;
    const raw = typeof process === 'undefined' ? undefined : process.env.AWWV_GAP_FILL_HOSTILE_ONLY;
    if (raw === undefined) return false;
    const v = raw.trim().toLowerCase();
    return v === '1' || v === 'true' || v === 'on' || v === 'yes';
}

/** Test-only: force the flag on/off; `null` falls back to the env. */
export function setGapFillHostileOnlyOverride(value: boolean | null): void {
    _override = value;
}
