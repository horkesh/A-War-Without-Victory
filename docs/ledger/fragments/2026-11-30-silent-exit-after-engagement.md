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

**Measured.** PENDING: one 188w pair on main after #904 (§130), with save-resume at w20/104/170.
