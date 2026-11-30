## 2026-11-30 — Row B: a fought operation ends after 3 silent turns, not 5 (hash-moving)

Authority: orchestrator rulings §119.2, §127 and §130. The design packet, the seats and the integration are in AWWV-coordination `evidence/laneb_s52_20261130/laneb_s52_rowb_packet.md`. Seats: corps-army-commander and historian voted for (ii); operations-expert voted for (i). Fable consult 17 register 3 is the burn-out tail.

**Why.** An operation that fought and then fell silent sat in execution for 5 turns before the never-ending-op exit ended it (`MAX_EXECUTION_TURNS_ZERO_ATTACKS`). Those weeks count as idle execution op-weeks, and main sits at net idle 40/40, the ceiling.
- In 1992-95 a pause ran one to three weeks; after three silent weeks the attacker had culminated.
- On pair mxa3, by log arithmetic: Pracha River's tail is w68-72 and it ends at w73; Koridor's is w6-9.

**Change (`src/sim/combat/sector_offensive.ts`).**
- A new constant, `MAX_SILENT_TURNS_AFTER_ENGAGEMENT = 3`.
- Once an operation has a logged attack (`hasLoggedAttack`: summed over its axes, else on the op; the same test `getNoAttemptRecoveryReason` uses), the silence exit fires at 3 consecutive silent turns.
- A never-fought operation keeps 5.
- It reads only the saved `silent_execution_turn_streak`. There is no new field, and it is faction-blind.
- The Systems Manual note is added after the never-ending-op exit.

**Not changed.** A paused operation still counts in the multi-axis defender penalty: §130 rejects option (i). The w70 Trnovo battle is modelled pressure and goes on the calibration list. Under K=3 Pracha River ends at w71, after that battle, because the exit check runs at advance, before the turn's streak increment and battles.

**Tests** (`tests/never_ending_op_exit.test.ts`):
- the constant is 3;
- a fought op ends after 3 silent turns, while 2 do not end it;
- attacks logged only on the axes count as fought;
- a save/resume in the middle of a streak ends the op on the same turn with identical state;
- the lifetime-0 pin keeps 5;
- the attack-reset test is shortened to stay inside the new limit.

**Measured (§131, §133).** The first pair, rb1 on main 1366d6f7a, was HELD under B4 at jan1993 687 (§131): one cell, Čardak, lost to timing. Under §133's ledger (Fable 18 B7) it reads 692.

Row B re-paired once, as rb2 on main c424f72e0 (RESERVE #929 and the ledger #930):
- **Hashes:** hist `38e73022d0cc0d94`, emer `08f51b9489208dab`.
- **A passes:**
  - consistency in both modes, and strict health exit 0;
  - non-repeat battles 380 / 399, against the 354 / 353 floor;
  - the guard is intact in both modes;
  - first divergence w9: Koridor exits at its third silent week, where main sits a fourth week all-stationary.
- **B passes, net of the ledger:**
  - checkpoints 692/692/687/657 hist and 692/690/685/658 emer;
  - idle raw 42 / 42, attributed 7, net 35 / 35 (main rs2: 35 / 34).
- **G1:** hist Lopare does not fire on this path. Its standing entry stays: §126.3 gives it expiry by count at the freeze, and the §6 panel is re-keying it (§133.3).
- Re-pin, fingerprint and live parity: see the PR.
