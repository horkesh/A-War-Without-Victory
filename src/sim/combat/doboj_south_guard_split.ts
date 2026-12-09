/**
 * §477 / §482 Doboj guard split (§205.4 flag). DEFAULT ON since §489 (owner: Doboj is split three
 * ways, south 3rd Corps, east 2nd Corps, rest RS; ON h a8ccb2178628c00c / i 9dc98183f8a4eef5,
 * Jan93/Apr94 712). '0' / 'false' / 'off' / 'no' turns it off.
 *
 * `mapOsidsToCorps` keeps a corps out of any pre-war municipality where another corps of the
 * same faction has a brigade homed. Pre-war Doboj has one RBiH home, the 2nd Corps's 224th at
 * op:doboj:brijesnica_velika (Doboj east), so the whole municipality, Doboj south included, is
 * 2nd Corps ground for that guard. The 3rd Corps spreads out from Tešanj and stops at the
 * Doboj line, and the 2nd Corps fills Matuzići from Olovo (rulings §476-§477).
 *
 * History (owner, §477): the Doboj-south front, with Tešanj and Maglaj, was the 3rd Corps's;
 * Doboj east was the 2nd Corps's. The 373rd "Doboj-Bosna" (3rd Corps) held today's Doboj Jug,
 * seat Matuzići (bs.wikipedia "373. slavna motorizovana brigada 'Doboj-Bosna'", §478).
 *
 * When ON, the guard (and only the guard) reads the cells below as a separate key owned by the
 * 3rd Corps. Homes, the corps-exclusion table, Phase 1 home locks and every other reader of
 * the municipality are unchanged. OFF (diagnostics) restores the pre-§489 single-key guard.
 *
 * Cells (data/derived/operational/canonical_to_operational_map.json):
 * - op:doboj:matuzici_2: Matuzići (Doboj Jug seat), plus Tešanj Lepenica.
 * - op:doboj:makljenovac: Makljenovac, Omanjska, Prisade, Miljkovac, Čajre, now in Usora
 *   municipality, on the Usora/Doboj-south front west of the Bosna.
 * Doboj east (Klokotnica, Brijesnica) stays with the 2nd Corps through the 224th's home.
 * op:doboj:grapska_gornja_2 (Kostajnica, Sjenina, Grapska Gornja) is a border cell with no
 * source fixing its corps; it is left out.
 *
 * Deterministic: env-based + override-based; no randomness, no timestamps, no state write.
 */

import type { FactionId, FormationId } from '../../state/game_state.js';

/** Guard key for the Doboj-south cells; never a real municipality id. */
export const DOBOJ_SOUTH_GUARD_KEY = 'doboj#south';

export const DOBOJ_SOUTH_GUARD_FACTION: FactionId = 'RBiH';

export const DOBOJ_SOUTH_GUARD_CORPS = 'arbih_3rd_corps' as FormationId;

export const DOBOJ_SOUTH_OSIDS: ReadonlySet<string> = new Set([
    'op:doboj:makljenovac',
    'op:doboj:matuzici_2',
]);

let _dobojSouthGuardSplitOverride: boolean | null = null;

/**
 * Returns true when the split is enabled. Reads `process.env.AWWV_DOBOJ_SOUTH_GUARD_SPLIT`
 * unless a test override is set. DEFAULT ON (§489): unset or any other value => ON;
 * '0' / 'false' / 'off' / 'no' => OFF.
 */
export function isDobojSouthGuardSplitEnabled(): boolean {
    if (_dobojSouthGuardSplitOverride !== null) return _dobojSouthGuardSplitOverride;
    const raw = process.env.AWWV_DOBOJ_SOUTH_GUARD_SPLIT;
    if (raw === undefined) return true;
    const v = raw.trim().toLowerCase();
    return !(v === '0' || v === 'false' || v === 'off' || v === 'no');
}

/** Test-only: force the flag on/off; `null` falls back to the env. */
export function setDobojSouthGuardSplitOverride(value: boolean | null): void {
    _dobojSouthGuardSplitOverride = value;
}

/**
 * The key the home-municipality guard uses for `osid`: the Doboj-south key when the split is on
 * for this faction, else `mun` (the caller's munFromOsid result).
 */
export function guardMunicipalityKey(
    osid: string,
    mun: string | null | undefined,
    faction: FactionId,
    enabled: boolean,
): string | null | undefined {
    if (enabled && faction === DOBOJ_SOUTH_GUARD_FACTION && DOBOJ_SOUTH_OSIDS.has(osid)) {
        return DOBOJ_SOUTH_GUARD_KEY;
    }
    return mun;
}
