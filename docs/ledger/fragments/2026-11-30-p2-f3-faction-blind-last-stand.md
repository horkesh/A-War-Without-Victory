## 2026-11-30 — P2-F3: the RBiH-named homeland last stand is deleted; morale absorption names no faction (hash-moving)

Authority: rulings §5 (all seats: the branch goes, subject to R4) and §134.3 (R4 is one A/B pair under §117 after row B; if a guard breaks, Fable consult). Engine Invariants §14.3a and line 347 already state the rule faction-blind.

**Change (`src/sim/combat/attack_morale_absorption.ts`).**
- The deleted branch was `defenderFaction === 'RBiH' && coEthnicShare >= 0.50` (n536). It let an RBiH defender on a Bosniak-majority cell absorb `victory` and `costly_victory` at ANY morale. Every other defender needed morale at its faction's resist floor (RBiH 50, RS 55, HRHB 60).
- Absorption is now one rule:
  - the enclave-capital last stand, for any defender, absorbs every outcome except decisive_victory;
  - otherwise, morale at the faction floor absorbs costly_victory or victory.
- Co-ethnic ground still matters through the faction-blind ethnic defence bonus and morale drift.
- The `ethnicComposition` parameter had no other reader, so it is removed from the call in `attack_resolution_osid.ts`.
- The snap text "ARBiH homeland last stand" is gone.
- Systems Manual §2 (morale) now says victory as well as costly_victory, names the enclave-capital override, and records that no rule names a faction.

**Tests.** `tests/p2_f3_faction_blind_last_stand.test.ts` (new; 4 of 5 red before the change):
- RBiH on a 60% co-ethnic cell below its floor no longer absorbs;
- at its floor it absorbs with the faction-blind text;
- every faction absorbs at its own floor and not one below;
- the enclave capital is unchanged;
- a source scan for faction-named absorption.

`tests/attack_morale_absorption.test.ts`: the homeland block now asserts no absorption below the floor; the `ethnicComposition` arguments are removed.

**Measured.** Pending: the R4 A/B pair under §117, in the hash-mover queue after row B, HVO-1993 and the war cards (§134.6).
