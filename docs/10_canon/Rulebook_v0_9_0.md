# A War Without Victory -- Rulebook v0.9.0

**Last Updated:** 2026-05-05
**Amended:** 2026-11-23 (§4 card-copy panel, historian and narrative-designer seats, three rounds, unanimous; wording only, no mechanic change): the RS line under "Foundational decisions" no longer calls the Six Strategic Goals a "cleansing policy". It now reads "the reach of the war aims and the scope of offensive operations (the paramilitary standing order is a separate decision)": the goals are war aims (Karadžić TJ IT-95-5/18-T para. 57, adopted 12 May 1992), and the paramilitary posture is the separate `rs_paramilitary_policy_1992` card. Recorded in SENSITIVE_HISTORY_DESIGN_GATE.md §6 ("§4 card-copy panel" record). Nothing renumbered.
**Amended:** 2026-11-16 (BC06 sitting of the game-designer and historian seats, orchestrator ruling; wording only, no mechanic change): the "Recurring decisions" paragraph in the event-system section now says which events escalate and that the address to the nation and the decoration of a unit are renewable but static. Nothing renumbered. Amended again 2026-11-16 (G1, game-designer and canon seats): the same paragraph records that all four leadership gestures open at week 84, their events' first trigger week, for the human President as for bots.

One game turn equals one week.

Municipalities cannot flip control through violence until the war-start escalation threshold is satisfied (pre-war degradation may occur, but control does not transfer).

## 1. Introduction

A War Without Victory is a strategic war game simulating the conflict in Bosnia and Herzegovina from late 1991 to 1995. Players assume the role of political and military leadership of one faction. The goal is not conquest, but survival, leverage, and shaping the conditions under which the war ends.

**Presidential Command Model (additive note — LOCKED design 2026-06-01):** Canonically, **the player is the president and commands the war through their generals (strategic directives), not as a general; brigade-level operation planning is post-1.0 / DLC.** In 1.0 the president's military agency is five command levers: (1) **Authorize op — SHIPPED**; (2) **Request op — SHIPPED (#106)**; (3) **Stop op — SHIPPED (#103/#104)**; (4) **Authorize elite deployment — SHIPPED (#105)**; (5) **Replace a corps CO at cost — SHIPPED (#107)** — **all five levers SHIPPED 2026-06-01, player-only → historical/headless byte-identical.** Still forthcoming as depth (not levers): the force-op disposition-tinted pushback card, and patron-event consolidation + supply dead-channel fix. Refusing a patron demand is the event layer, not a sixth lever. **Levers and autonomy (clarified 2026-09-05):** lever (1) *Authorize op* is exercised at autonomy 0-1. **Defensive operations are never put to them (owner decision 2, 2026-11-14):** their staff takes up a defence at every autonomy level, and in Full Control and Assisted they authorize corps operations and campaigns only. **Silence applies the staff's plan (amended 2026-11-25, player-override model; owner: "There should be no drift between live and headless games"):** a staff plan they leave unanswered launches on the staff's schedule, as it would with no president; refusal is free and stops it; backing costs Authority (below), makes the launch their act, and clears a hold they set on that corps. A game left alone at any autonomy level is their staff playing the historical war; the level only decides what is put to them (Engine Invariants §14.10a-b). **Backing an offensive costs command authority (owner decision 1, 2026-11-14):** backing a corps operation costs 10, and backing a named campaign or an authored historical operation costs 20 (historical operations proceeding under standing authorization are not charged); withholding or declining is free, income is unchanged, and an ordinary approval never counts as an intervention against income. Only the president answering in the desktop pays; headless and bot factions never do (Systems Manual §6.4). At autonomy 2 and above the president has delegated military decisions to their generals, and their operation lever is (3) *Stop op* — they do not approve the offensive; they can halt one, and the halt costs command authority. Staff-generated corps plans launch without their authorization at those levels. Authored historical operations are the exception and require presidential authorization at every autonomy level. New campaigns start at autonomy 2, so this is the default campaign's behaviour. **Stance and autonomy (amended 2026-11-12, posture model option 2):** at autonomy 2 corps and OG commanders set stance and report each change to the president as a stance matter; they may confirm, countermand or constrain it before the next turn, and silence lets the change stand. This is the stance counterpart of Stop op: review inside command through generals, not a sixth lever. See §5.5 and Engine Invariants §14.10c. **Army clashes (command loop L7, 2026-11-15; owner decision 4):** when an order the president stages (stop, request, withhold a plan, decline a recommended operation) crosses the army's campaign plan and the army commander would not carry it out exactly as given, they object before the turn advances; the president accepts their version (a withdrawn halt or request is refunded; a withheld or declined plan is backed at its usual price), insists (15), or replaces the corps commander who would carry it out (lever 5, 25), never the army commander. At most four a year; unanswered, the order stands. Also review inside command, not a sixth lever. See §5.5 and Engine Invariants §14.10d. See §17.3 item 3, Systems Manual §6.5 "Player automation boundary", Engine Invariants §14.10b, and `docs/plans/2026-09-01-player-opportunity-sweep-gap.md`. Authoritative design: `docs/plans/2026-06-01-presidential-command-model-design.md`. *(Additive note; does not supersede existing Rulebook sections. **Owner-resolved 2026-06-01:** the player does NOT directly command brigades or set posture at any echelon (sector/corps/army/brigade); brigade posture is the commanders' and is never put to them, and corps/OG stance follows the autonomy-dependent matter model of §5.5 (amended 2026-11-12) — §5 reconciled accordingly (sweep 2026-06-05). The canon↔code gap is closed: the dead direct-set posture/movement UI handlers were removed (#113) and verified — no live UI path sets brigade posture or movement directly; command is through generals (propose→approve).)*

## 2. Core Concepts

### 2.1 What this game is

This is a strategic-level war game. Players influence military operations, political authority, logistics, and diplomacy, but do not control individual battles or units directly.

Military power matters, but it never resolves the war on its own. Political collapse, exhaustion, and external intervention are decisive.

### 2.2 What this game is not

This is not a lower-level wargame with unit micromanagement.

This is not a nation-builder where institutions grow without limits.

This is not a puzzle with a predetermined solution. History constrains possibilities, but does not dictate outcomes.

### 2.3 Time and turns

The game is played in turns, each representing a period of strategic time. During each turn, players issue directives, allocate forces, and respond to unfolding events.

All actions resolve through a fixed turn order. Effects may be delayed, partial, or distorted by exhaustion and command friction.

## 3. Space and Territory

### 3.1 The map

The map is based on pre-1991 municipalities. Each municipality contains settlements connected by roads and supply routes.

Municipalities can fragment internally when control breaks down. Control of space is political and logistical, not purely military.

### 3.2 Municipalities and settlements

Municipalities serve as political and logistical containers, hosting population, authority, recruitment, and supply systems. Settlements function as spatial anchors that define connectivity, movement corridors, and supply routing.

## 4. Political Control

### 4.1 Definition and purpose

Political control represents the exercise of recognized authority over a settlement independent of military presence. It exists prior to the formation of fronts and persists behind them. Political control defines **who governs**, not **who fights**.

Political control is a prerequisite for legitimacy, taxation, recruitment capacity, negotiation authority, and internal cohesion. Military formations may contest or replace political control, but they do not substitute for it.

Each settlement has a **political controller**, defined as the faction that currently exercises accepted authority over that settlement.

political_controller ∈ {RBiH, RS, HRHB, null}

Political control is distinct from brigade presence, brigade location (OSID), fronts, and pressure application. A settlement may have political control without any military formation assigned to it.

### 4.2 Initialization

At game start, political control is initialized deterministically, before any fronts or military interactions exist. Initialization follows a two-tier process:

**Municipal Authority Inheritance**

Each municipality has a default political controller representing pre-war institutional authority. At initialization, all settlements inherit their municipality's political controller, unless explicitly overridden under settlement-level rules.

Municipal authority reflects administrative control, policing, taxation, public services, and institutional continuity. Demographic majority alone is insufficient to override municipal authority.

**Settlement-Level Overrides (Exceptional)**

A settlement may override municipal authority only if all conditions are met: overwhelming demographic dominance by a single faction, geographic or administrative separation from municipal centers, and historically weak or absent municipal reach. Overrides are rare, deterministic, precomputed, and fixed at initialization.

**Null Authority (Allowed, Rare)**

A settlement may initialize with political_controller = null only if no faction plausibly exercises authority, institutional collapse is immediate, and the situation is historically plausible. Null authority does not imply contestation or instability by itself.

**Implementation-note (scenario-configured init):** Initial political control may be set per scenario via `init_control_mode`: *institutional* (default—municipal authority from init_control file), *ethnic_1991* (1991 census majority per settlement), or *hybrid_1992* (institutional baseline with ethnic overrides where settlement majority differs from municipal controller and exceeds threshold). This does not change the definition of political control for dynamics after Turn 0. The assumption that only municipal institutional init exists is deprecated; ethnic and hybrid modes are additive scenario options.

### 4.3 Stability and change

Political control is stable by default. Political control does not change due to absence of brigade presence, lack of supply, demographic composition, or time passing. Rear settlements may remain politically controlled indefinitely without military garrisons.

Political control may change only through defined mechanisms:

1. **Attack resolution** (War phase): an attack order is resolved → push-back and control flip at the target OSID
2. **Corps or frontline operations** as defined in the War phase / Systems Manual
3. **Internal authority collapse or fragmentation** as defined in fragmentation and exhaustion systems
4. **Negotiated transfer** through end-state or interim agreements

No other mechanism may alter political control.

### 4.4 Relationship to military operations

Political control exists independently of military responsibility.

**Rear OSIDs (or settlements derived from them):**
- Have political control
- Are not the target of attack resolution
- Do not experience control change from absence of formations

**Contested / front OSIDs:**
- Retain political control until attack resolution or corps ops change it
- May be occupied by one or more brigades (stacking allowed)
- Are adjacent to hostile control or enemy brigades

Fronts emerge from hostile OSID adjacency. Political control is always attributable to a faction or explicitly null. Control changes only via attack resolution or corps/frontline operations—military formations contest control through attack; they do not generate it by passive pressure.

## 5. Military Forces

### 5.1 Brigades as spatial actors

Military forces are represented as formations such as militia, brigades, and lower-level groups. Brigades are the primary player-facing maneuver formations.

Brigades are the primary maneuver formations represented on the map. They are visible and selectable. **Brigades are commanded by their corps commanders, not directly by the player** (consistent with the ops-only rule — brigades never attack independently). The player is the **president** and exercises military agency through the command chain — approving, declining, or directing commanders — not by issuing direct brigade orders (see §1 Presidential Command Model and §5.5 on posture). Each brigade has a **single location**: one **OSID** (operational settlement). Multiple brigades may **stack** on the same OSID. Corps and Operational Groups coordinate brigades but do not own OSIDs.

The command hierarchy is Theatre -> Army -> Corps -> Brigade. Theatres are top-level operational partitions used for command grouping and front assignment context.

Battalions exist only as internal subunits of brigades. They are not represented on the map and cannot be selected or assigned independently.

Formations differ in manpower, cohesion, supply, and experience.

### 5.2 Brigade location and movement

*(ZoC system removed 2026-03-02. Movement is no longer ZoC-constrained. Retreat destinations are OSID-based with no ZoC blocking. Frontage is constrained by BRIGADE_OPERATIONAL_FRONTAGE_CAP=48.)*

**OSID location:** Each brigade occupies one OSID (`location_osid`). Stacking is allowed. Only **deployed** brigades (not in column: packing / in_transit / unpacking) participate in combat.

Corps and army HQ markers describe command relationships and navigation; they are not a brigade's physical position. Combat, movement, map counters, and placement checks use the brigade's `location_osid`. A newly raised brigade appears only on a friendly-controlled OSID in its home municipality.

**Redeployment:** The president does not issue brigade movement orders directly. Corps commanders propose marches as part of their directives, and the president authorizes or declines them through the command chain (propose→approve); redeployment is then engine-resolved via `brigade_movement_orders.ts` (apply-brigade-movement pipeline step). Column movement allows multi-hop redeployment through friendly rear (terrain-weighted path, composition-dependent rate); brigades in column are in_transit and do not fight until they arrive.

**Retreat (prefer rear):** When retreating, valid destinations are friendly-controlled OSIDs. Tie-break among valid destinations: **enemy adjacency count ascending** (prefer rear), then **OSID string sort** (determinism). No ZoC blocking of retreat destinations.

**Attack-only control change:** Control of an OSID does not change from passive pressure. It changes only when an **attack** is resolved (attack resolution → push-back and control flip) or through defined corps/frontline operations.

### 5.3 Rear Political Control Zones

OSIDs (or settlements derived from them) that are not the target of attack resolution constitute **Rear Political Control Zones** when they remain under faction control without being adjacent to hostile control or enemy brigades.

Rear zones:
- Remain under faction control
- Do not experience control change solely due to absence of military formations
- Become contested when fronts expand via attack or corps ops

### 5.4 Front assignment and movement

Brigades are assigned to derived front segments (`brigade_front_assignment`). `null` assignment means the brigade is in **reserve**. Reserve brigades neither attack nor execute CO-directed offensive redeployment until assigned to a front.

Movement is along the **operational contact graph** (OSID to OSID). *(ZoC-constrained movement removed 2026-03-02; ZoC system deleted.)* **Column movement** allows multi-hop redeployment through friendly rear areas (terrain-weighted path, composition-dependent rate); brigades in column are in_transit and do not fight until they arrive. Frontage constraint: BRIGADE_OPERATIONAL_FRONTAGE_CAP=48 (formation_constants.ts). Local front density modifier (local_front_defense.ts) scales defender power: THIN_FRONT_THRESHOLD=0.5 / DENSE_FRONT_THRESHOLD=1.0 / MIN_COVERAGE_PENALTY=0.6 / MAX_DENSITY_BONUS=1.25. Combat is resolved by the **attack resolution** formula: outcome thresholds, casualties, push-back, and control flip at the target OSID.

### 5.5 Brigade posture

Each formation has a posture that affects attack power, defensive resilience, and exhaustion in the attack-resolution formula. **The player does NOT set posture directly at any echelon (sector / corps / army / brigade)** — consistent with the Presidential Command Model (command through generals, not direct unit orders). Posture does not guarantee outcomes.

**Who decides (amended 2026-11-12, posture model option 2).** Brigade posture is derived by the commanders from the corps and OG stance and is never put to the president. Corps and OG stance depend on the autonomy level. At autonomy 0-1 the corps commander's recommended stance reaches the president as a proposal he approves or declines. At autonomy 2, the default, the commander acts and reports: a corps stance change, or an OG moving into or out of Active Defense (local counterattacks), is already in force when it reaches the president as a stance matter on the Command Surface. He may **confirm** it; **countermand** it (the previous stance is held for four weeks); or **constrain** it with a limit from the existing stance vocabulary (corps: no general offensive, or hold the line with no new offensives; OG: no active patrolling or local counterattacks, or hold ground with no counterattacks). If he does not answer before the turn advances, the change stands. A countermand or constraint is recorded against the commander and closes further overrules of that corps for eight weeks; for RS the Main Staff may pass it on up to two weeks late, and for HRHB Zagreb's directive caps it. At most three matters arrive in a week, each corps at most once in four weeks; changes not put to the president are recorded. At autonomy 3 stance changes are not reported. Decisions taken under delegation remain the president's (FORAWWV §XII.1).

**An offensive stance needs an offensive operation (amended 2026-11-26).** A corps commander takes the offensive stance only while the corps has an offensive operation (an attack, a feint or a probe) being planned or under way; without one he holds it at Balanced, which still lets him plan the next operation. The president's own stance order, or a stance he holds, is his to give and is not limited this way.

**Army clashes (command loop L7, 2026-11-15; owner decision 4).** A stance matter is never an army clash. A clash comes only from an order the president himself just gave: halting an operation, requesting one, withholding a corps plan, or declining an operation the staff recommended. If the order crosses the army's campaign plan and the army commander would not carry it out exactly as given (he would change it, carry out only part of it, or refuse it), he objects at once, before the turn advances; how far he would go is shown on the clash. The president may **accept** his version (a halt or request is withdrawn and its price refunded; a withheld or declined plan is backed at its usual price, 10 or 20), **insist** (15 command authority; the army commander records the override), or **replace** the corps commander who would carry out the order (the Replace-CO lever, 25). He cannot replace the army commander, who changes only through the war's own course (the historical schedule or his death). Unanswered, the order stands. At most one clash is open at a time, at most four come in a year, and they are at least eight weeks apart; an objection held back by those limits, or one where the army commander would carry out the order exactly as given, is only recorded. A clash is review inside command through generals, not a sixth lever.

Reserve rule: brigades in reserve (no front assignment) do not issue attack/posture/movement orders until assigned to a front segment.

**Postures (summary):** Hold, Defend, Defend At All Costs, Elastic Defense, Counterattack, Dig In, Attack, Assault. `Probe` is now an operation type at corps level rather than a brigade posture. Posture multipliers still apply to attacker and defender combat power.

### 5.6 Brigade survivability

Brigades are never outright destroyed in combat. When a brigade is forced to retreat and no adjacent friendly OSID is available, the brigade executes an **emergency retreat with penalties** rather than being eliminated from the order of battle.

**Force retreat with penalties:** The retreating brigade retains 60% of its personnel, suffers -20 cohesion, and is disrupted for 3 turns (unable to attack or be ordered). Entrenchment and defense streak reset to zero.

**Emergency retreat destination priority:** The system searches for a safe destination in the following order:
1. The brigade's `home_osid` (if friendly-controlled)
2. The brigade's `fallback_osid` (a per-brigade OOB field designating a secondary rally point)
3. The brigade's corps HQ location
4. Any friendly-controlled OSID reachable by the brigade's faction

**Design rationale:** Historical Bosnian War brigades rarely ceased to exist even after catastrophic defeats. Personnel dispersed, regrouped, and reformed. Outright destruction is replaced by severe degradation that takes many turns to recover from — a brigade that suffers emergency retreat is combat-ineffective for weeks but eventually returns to the line.

### 5.7 Operational Groups

The game represents two related operational-group forms. A corps sector is the **standing-OG spatial assignment entity** for a defensive front. It has **no political-control meaning** and does not own territory; OSID political control remains separate. A temporary donor-backed Tactical Group is the offensive specialization authorized for a corps operation. *(ZoC removed 2026-03-02 — neither form projects ZoC.)*

With Corps authorization, a temporary TG may pull battalion-equivalent manpower from eligible brigades. Donor brigades retain their location but contribute personnel for the operation; the TG follows the owning operation's lifecycle, then returns survivors and closes its participation receipts. Standing sectors persist as spatial assignments and do not become temporary combat formations.

### 5.8 Named officers and command

Historical corps and army-level commanders are represented as **named officers** with individual ratings that shape military operations. Officers are not abstract bonuses — they are specific individuals with documented careers, personalities, and limitations.

**Officer ratings:**
- **Competence** (1-5): Overall military skill. Primary combat modifier for the corps.
- **Aggressiveness** (1-5): Attack willingness. Shapes corps directive aggression, operation tempo, and launch thresholds.
- **Defensive skill** (1-5): Defensive combat proficiency. Modifies defensive power for the corps.
- **Political reliability** (1-5): Loyalty to faction political leadership. Affects HVO succession priority.

**Officer origins:** Officers come from different backgrounds — JNA (Yugoslav People's Army career officers), TO (Territorial Defense), HV (Croatian Army), militia (wartime volunteer leaders), political (political appointees), and foreign (volunteers or advisors). Origin affects initial competence and improvement potential.

**Corps assignment and penalties:** Each officer has a preferred corps (`home_corps_id`) and optionally compatible corps. Assignment to the home corps incurs no penalty. Assignment to a compatible corps imposes -1 effective competence for 8 turns. Assignment to an incompatible corps imposes -2 effective competence for 12 turns. Acting commanders (temporary assignments without a named officer) operate at 92% effectiveness.

**Officer casualties:** A corps commander's risk grows with time in command while his corps is fighting, scaled by his `casualty_vulnerability` rating (0.0-1.0); once it reaches the threshold he falls, at most one per corps per week. A commander the corps schedule records as having survived the war carries no such risk. Officer loss triggers immediate succession.

**Competence improvement:** Officers marked `can_improve` gain competence through combat experience at their `improvement_rate` per battle, reflecting the wartime learning curve — especially important for ARBiH officers who started with minimal training.

**War crimes records:** 27 officers carry `war_crimes_record` annotations documenting ICTY or BiH State Court proceedings. These records are informational and do not affect gameplay mechanics. They provide historical context for the player.

**Enclave-locked officers:** Some officers are physically trapped in besieged enclaves and can only command operations within that enclave's territory. Examples include Naser Oric (Srebrenica) and Atif Dudakovic (Bihac). Enclave locks may expire at historical breakout dates.

### 5.9 Officer succession

When an officer departs (historical departure date, casualty, capture, or retirement), the system must find a replacement.

**Player faction:** An officer leaves at his `available_until_turn`, except a presidential appointee, who stays (Engine Invariants §15.1, #871). The staff fill a vacant corps command by the corps schedule or the pool ranking (Systems Manual, succession). The President may seat his own pick through REPLACE-CO; the appointee acts for `RELIEF_ACTING_DURATION` (4) turns at the acting commander's reduced effectiveness. No replacement notification is shown in 1.0.

**Bot factions:** Automatic succession using historical successor lookup. The system finds the next officer with the same `home_corps_id`, available at the current turn, prioritized by pool tier (starter > tier_a > tier_b > tier_c).

**Dated corps schedule:** where the corps schedule names a commander for the date, that commander takes the corps first and replaces a stand-in when the commander's tenure begins. A commander you appointed, accepted or kept is never rotated out; otherwise the change is made on its date at every autonomy level, Full Control included, as it would be with no president (amended 2026-11-25, player-override model). Historical deaths and reliefs happen on their dates. Commanders who survived the war in history are not killed by length of service. The schedule ships empty, so until its dates are filled in the pool ranking above applies.

**Reorganisation appointments:** a corps reorganisation can name its commander, as when Mehmed Alagić takes the new ARBiH 7th Corps on 26 February 1994. The same rule holds. If you appointed, accepted or kept the commander already there, the appointment lapses and the commander stays. Otherwise it is made on its date at every autonomy level, Full Control included (amended 2026-11-25).

**Faction-specific succession rules:**
- **VRS:** Brain drain — officers leave at an increasing rate after week 40, reflecting the real degradation of the Serbian officer corps.
- **ARBiH:** Pool regeneration — new officers emerge periodically with modest base competence but high improvement potential, reflecting the wartime professionalization of the Bosnian army. Early-war warlord friction reduces effectiveness.
- **HVO:** Zagreb cadre — officers arrive from Croatia periodically. Political replacement delays (4 turns) reflect the politicized HVO command structure. Combat death replacements are faster (1 turn).

**Pending officer events:** Succession events accumulate in `pending_officer_events` on the military state. Each event has a unique ID, type, faction, turn, and acknowledgment status. Events persist until the player acknowledges them.

### 5.10 Army HQ reserve pool

Each faction's Army HQ maintains a pool of elite brigades that can be loaned to corps commanders on request. This represents the historical practice of army-level reserves being committed to critical sectors.

**Request and allocation:** Corps commanders generate requests based on operational need (offensive preparation, defensive emergency, or counterattack opportunity). Army AI evaluates requests by geographic feasibility (graph distance from the elite brigade to the requesting corps), request priority, and current commitments. The president does not assign elite brigades directly; instead the president **authorizes (or requests) an elite deployment** (command lever #4) and the Army HQ general executes it — the general may push back or the allocation may fail on feasibility/commitment grounds, consistent with command-through-generals.

**Loan lifecycle:** Elite brigade loans are operation-tied rather than time-limited. A loaned brigade remains with the receiving corps until:
- The operation concludes and the need expires (`op_complete` or `need_expired`)
- The president authorizes a recall and the Army HQ general carries it out (`player_recall`)
- Force-recall conditions are met: the brigade suffers casualties beyond a threshold, morale collapses, or permanent degradation occurs (`casualty_threshold`, `morale_collapse`, `permanent_degradation`)

**Loan tracking:** Each brigade accumulates `EliteLoanEpisode` records tracking deployment history, duration, casualties sustained during loan, and recall reason. A cooldown period applies between consecutive loans of the same brigade.

**Design rationale:** The army reserve system prevents elite brigades from being permanently absorbed into a single corps while ensuring they are available where most needed. It creates a strategic decision layer — committing the reserve to one sector means it is unavailable elsewhere.

## 6. Fronts and Combat

### 6.1 Front formation

Fronts are first-class contiguous segments derived from **hostile OSID boundary edges**: adjacent OSIDs with opposing political controllers. Brigades on OSIDs adjacent to enemy control or enemy brigades define the front. Combat is resolved by **attack resolution**: discrete engagements with outcome thresholds, casualties, push-back, and control flip. There is no passive pressure flip.

Front assignment: a brigade assigned to a front segment is on the front; an unassigned brigade is in reserve. Theatre membership provides the top-level grouping for front segments and command panels.

### 6.2 Combat: attack resolution

Combat occurs when a brigade **attacks** an adjacent OSID (enemy-controlled or occupied by enemy brigades). The **attack resolution formula** (Systems Manual §7.4; Attack Resolution Formula Spec) computes attacker and defender combat power, then:

- **Power ratio** determines outcome: decisive victory (≥2.0), victory (≥1.5), costly victory (≥1.0), stalemate (0.7–1.0), repulsed (0.5–0.7), catastrophic (<0.5).
- **Casualties** apply to both sides; snap events may apply when state conditions are met.
- **Push-back and control flip:** On attacker victory (decisive/victory/costly), the defender retreats, control of the target OSID flips to the attacker, and the attacker may advance into it (one OSID per attack). Retreat destination is chosen deterministically (OSID-based, no ZoC blocking): prefer friendly OSID with fewest enemy neighbors (ascending enemy adjacency count), then OSID string sort. *(ZoC removed 2026-03-02.)*

**Entrenchment** and **resilience (defense_streak)** modify defender power. Only deployed brigades participate. No single resolution flips more than one OSID.

### 6.3 Reactive sector defense

When a sector is attacked, defense is not necessarily limited to a brigade physically present at the targeted OSID. Eligible assigned brigades that the resolver can legally reach may contribute based on distance and readiness, representing lateral fire support and rapid reinforcement along interior lines. Sector membership alone is never enough.

**Distance-weighted contributions:** Each eligible resolver contributor's defensive power decays exponentially with friendly BFS hop distance from the attacked OSID (base 0.60 per hop, maximum 5 hops). A brigade 1 hop away contributes 60% of its power; at 2 hops, 36%; at 3 hops, 21.6%. Beyond 5 hops, contribution is zero.

**Home-municipality motivation:** Brigades defending OSIDs within their home municipality receive a 1.3x motivation bonus to their reactive contribution. This reflects the historical pattern of Bosnian War units fighting hardest when defending their own communities.

**Reactive defense ratio:** The resolver can draw up to 1.5 brigade-equivalents of eligible reactive power per attacking brigade (capped at available eligible power). This prevents massed attacks from automatically overwhelming defenders while retaining the reachability and participation gates.

**Minimum defense floor:** Even if no brigade is physically present, local militia defense remains in force. Sector coverage cannot reduce an attacked OSID below the militia-only fallback. If a sector roster is empty but an active same-corps defender is one friendly hop from the target, that unit can react; otherwise isolated pockets without a legal nearby formation are militia-only defenses.

**Casualty distribution:** For **actual combat-resolver contributors**, **defender casualties are weighted across those contributors** according to their resolver contribution. Brigades closer to the fight and with home-municipality motivation can therefore absorb more casualties. A brigade that is not standing on the attacked settlement pays at most its own distance share of the losses (60% one step away, 36% two steps away, and so on, ×1.3 on home ground). Whatever the brigades do not pay is booked to the local militia of the settlement's municipality, and the battle's total defender losses stay the same. A casualty engagement cap (1.5x attacker personnel) prevents defenders from taking disproportionate losses when they have overwhelming local superiority.

**Standing-OG defensive doctrine (ADR-0006/0007):** Standing-OG **membership alone does not make a formation a reactive defender**. Live Phase B commits **at most one eligible reserve or rear formation per threatened-sector distribution pass**; an **active-operation** participant, a **disrupted** formation, a formation **in transit**, or one with an **existing movement order** is ineligible. Actual contributors receive only effects assigned to them by the combat path: casualties follow the weights above, while any **contributor-specific immediate fatigue remains on its named recipient**. The separate **post-battle defender-fatigue write and downstream aftermath remain primarily on the primary defender**. The reserve remains real and finite, but neither sector membership nor a reserve label widens a battle's contributor or aftermath roster by itself.

**Sector stances (Layer B):** Each sector can adopt one of five independent defensive stances that modify reactive defense effectiveness and entrenchment growth:

| Stance | Reactive Bonus | Entrenchment Rate | Description |
|---|---|---|---|
| **Fortify** | 1.30x | 2.0x | Maximum defensive preparation. Dig in deep. |
| **Defend** | 1.15x | 1.2x | Standard defense with good responsiveness. |
| **Elastic** | 1.00x | 0.8x | Trade space for time. Reserves counterattack. |
| **Active Defense** | 0.85x | 0.6x | Aggressive patrolling and local counterattacks. |
| **Screening** | 0.50x | 0.0x | Minimal presence. Observation only. No entrenchment. |

Sector stances are constrained by the parent corps stance. An offensive corps cannot order its sectors to Fortify; a defensive corps cannot order Active Defense. The corps commander sets sector stances, per sector, from threat and intelligence. An OG on a truce line screens, and an OG from which the corps' own operation is staging or running goes Elastic to keep reserves free; both apply at once. Enemy massing counts only when the enemy operation is aimed at or assembling opposite that OG. At autonomy 2 a move into or out of Active Defense reaches the president as a stance matter (§5.5). A posture, once adopted, stands for at least three turns unless the OG loses ground or is in heavy fighting, which changes it at once; a quiet week alone does not change it.

### 6.4 Ops-only attack doctrine

Brigades do not attack independently. All offensive attacks flow through **corps operations** (CorpsOperation). The corps operation system decides when, where, and with which brigades to attack based on the commander's directives, sector intelligence, and available forces.

Exceptionally authored operations may carry a bounded execution-quality multiplier. During execution it changes ordinary predicted and resolved combat power for that operation's participating formations only, not political control, and therefore does not guarantee a capture. The generic 500-person brigade attack floor remains unchanged.

The sole exception is **counter-attacks**: a brigade that has just lost its position (retreat from a successful enemy attack) may attempt to retake the lost OSID on its own initiative. This represents the immediate, reflexive response of a unit trying to recover ground before the enemy consolidates.

**Design rationale:** Independent brigade attacks — where a single brigade decides on its own to attack an adjacent enemy OSID — were historically rare in the Bosnian War. Operations required corps-level coordination: reconnaissance, supply buildup, artillery preparation, and multi-brigade timing. The ops-only doctrine ensures that attacks are deliberate, planned events rather than opportunistic single-brigade gambles.

### 6.5 Front hardening and exhaustion

Fronts harden over time (e.g. entrenchment on current OSID); prolonged static contact increases exhaustion. Exhaustion does not flip control; it narrows options and drives negotiation.

### 6.6 Phase 3A: Pressure eligibility and diffusion

Phase 3A allows pressure to propagate across settlement contacts using deterministic eligibility weights derived only from Phase 2 contact metrics. Each turn, eligible pressure diffuses conservatively across those contacts. Diffusion is a structural substrate only: it does not itself cause control change, exhaustion, collapse, or negotiation effects. *Control change in War phase only via attack resolution or corps ops.*

*The formal frozen specification is defined in the Systems & Mechanics Manual under "Phase 3A --- Pressure Eligibility and Diffusion (Design Freeze)".*

### 6.7 Phase 3B: Pressure and exhaustion

Sustained pressure does not resolve the war directly. When pressure persists under static, constrained, or degraded conditions, it gradually converts into irreversible exhaustion. Exhaustion does not flip control.

*The formal frozen specification for this mechanism is defined in the Systems & Mechanics Manual under "Phase 3B --- Pressure → Exhaustion Coupling (Design Freeze)".*

### 6.8 Phase 3C: Exhaustion and collapse eligibility

Exhaustion does not automatically cause collapse. When accumulated exhaustion persists and coincides with institutional or spatial degradation, it may unlock eligibility for collapse in specific domains. Eligibility does not imply immediate failure.

*The formal frozen specification for collapse gating is defined in the Systems & Mechanics Manual under "Phase 3C --- Exhaustion → Collapse Gating (Design Freeze)".*

## 7. Operations and Preparation

### 7.1 Corps operations

Corps operations are the primary mechanism through which offensive action occurs. A corps operation designates target OSIDs, assigns participating brigades (up to 12), and coordinates the attack sequence across multiple turns. Operations are corps-level: the corps commander selects targets from the full corps directive and draws brigades from the entire corps pool. Contiguity is enforced from the corps' full front (all sectors), not a single sector. Probes (small recon-by-force) remain sector-scoped.

### 7.2 Operation preparation

Before an operation executes, it passes through a **five-phase preparation state machine**:

Every operation spends at least one full turn in planning. Once prepared and staged, it may enter execution before its declared `planning_duration` expires; the duration is the marching/preparation budget and anti-paralysis deadline, not a mandatory delay after readiness. Readiness and attack-executability requirements remain binding, and only an explicit player force-launch may bypass readiness.

1. **Intel Gathering:** The corps collects intelligence on the target sector. Sector intel confidence must reach the commander's threshold before proceeding. During this phase, the player may order **reconnaissance-in-force probes** — limited engagements (max 2 brigades at 40% combat power) that test enemy defenses and improve intelligence confidence. Probes cost 5 corps exhaustion. The enemy may detect incoming probes and gain a counter-probe confidence boost (+0.15).

2. **Force Staging:** Participating brigades move into position. The operation cannot proceed until sufficient forces are staged near the objective.

3. **Supply Check:** This step always passes in 1.0 (supply is connection, not stock); a formation cut off from supply (Critical) is dropped from the force at launch.

4. **Assessment:** The operation commander evaluates all gathered information and issues a **go/no-go recommendation** based on intel confidence, force ratio, supply status, and their own personality. The assessment score is computed against the commander's go-threshold (aggressive commanders launch at lower scores).

5. **Ready:** The operation is cleared for execution. It transitions to the active execution phase on the next turn.

**Commander personality and preparation tempo:** The assigned commander's ratings directly shape preparation:
- **Aggressive commanders** (aggressiveness 5) complete preparation in as few as 3 turns and require lower intel confidence (0.38) and force ratios (1.25).
- **Cautious commanders** (aggressiveness 1) take up to 7 turns and demand higher confidence (0.74) and force ratios (1.65).
- **Competent commanders** require slightly higher confidence but also demand better force ratios, reflecting thoroughness.

**Postponement and abort:** If the commander's assessment is negative, the operation may be postponed. A maximum of 2 postponements are allowed before the operation is forced to a final go/no-go decision. The player can **force-launch** an operation at any preparation phase, overriding the commander's recommendation — at the risk of attacking with incomplete intelligence and insufficient forces.

**Operation commanders:** Each operation is assigned a named officer from the reserve pool. Selection prioritizes regional match (home corps), then competence, then aggressiveness. During execution, participating brigades use the operation commander's combat modifier instead of their corps commander's. Enclave-locked officers can only command operations within their enclave.

### 7.3 Operation execution

Once launched, the operation enters execution. Brigades march toward the objective through friendly territory first; attacking through enemy territory is a last resort when no friendly path exists. Operations track total failures (max 5) and consecutive failures on the current target (max 3). Movement-only stalls are capped at 4 turns. When an operation stalls or exhausts its failure budget, it concludes and participating brigades return to normal sector duties.

Operations move through proposed, planning, executing, recovery, completed, and archived states. **Records** is the authoritative operational ledger and shows active, completed, archived, and player-generated operations. **Chronicle** is narrative memory: it adds one narrative entry for each completed operation shown by the ledger, but it does not replace the ledger or duplicate its receipts. An AAR credits an objective as captured only when the operation's attack record caused the capture; merely holding the objective when the operation closes is not credited as an operational capture. An operation with no attack attempts is filed as a one-star `No Assault Attempted` result and receives no reward for ending quickly. An advance verdict requires a causally captured objective, and ending-force-versus-start scoring cannot exceed 100 when reinforcements joined during the operation.

### 7.4 Event Conditions (v0.6.0 expansion)

**v0.6.0 expansion:** 11 additional condition types (`supply_below/above` retired 2026-11-17; `corridor_severed` retired 2026-11-18): `territory_percentage`, `dimension_above/below`, `flag_equals/not_set`, `patron_pressure_above`, `war_crimes_above`, `morale_average_below`, `week_since_event`, `event_fire_count`, `enclave_supply_status`.

## 8. Authority and Governance

### 8.1 Authority vs control

Authority represents the ability to govern and organize. Control represents the ability to enforce power locally.

A faction may control territory without effectively governing it. Loss of authority can be as dangerous as military defeat.

### 8.2 Legitimacy and degradation

Authority degrades under stress and may diverge from control. Legitimacy erosion can trigger internal resistance and command disobedience.

## 9. Fragmentation and Enclaves

### 9.1 Municipal fragmentation

Municipalities may split into multiple control zones during the war when settlement connectivity is severed and authority collapses.

### 9.2 Enclave dynamics

Enclaves are isolated areas under pressure that generate humanitarian and political consequences beyond their military value.

## 10. Population and Recruitment

### 10.1 Population as resource and constraint

Population is both a resource and a constraint. Recruitment depends on authority, legitimacy, and exhaustion.

The recruitment list and the final activation check use the same current-turn eligibility: faction, availability, existing formation, home-municipality control and manpower, recruitment capital, and equipment. The staff recruit automatically for the player's faction at every autonomy level, Full Control included, as they would with no president; the player may still raise an eligible brigade sooner from Recruitment, or hold one so the staff do not raise it (amended 2026-11-25, player-override model). Other factions and fully headless campaigns continue deterministic automatic recruitment.

### 10.2 Displacement effects

Displacement permanently weakens long-term capacity even if short-term manpower increases.

## 11. Supply and Logistics

### 11.1 Supply tracing

Military operations depend on supply traced through settlements and corridors.

### 11.2 Corridors

Corridors have states (Open, Brittle, Cut) and affect supply flow. Loss of corridors can have cascading effects across entire regions.

### 11.3 Local production

Local production can partially offset supply shortages, but degrades over time.

## 12. Diplomacy and Local Truces

### 12.1 Graz Accords (RS-HRHB Non-Aggression)

In May 1992 (approximately week 4 of the war), Bosnian Serb leader Karadzic and Bosnian Croat leader Boban met in Graz, Austria, and agreed to partition Bosnia between them. This produces a de facto RS-HRHB non-aggression pact that holds in Herzegovina and around Kiseljak, while fighting continues in the Posavina corridor, Jajce, and central Bosnia where all three factions are entangled.

**Two-component truce structure:**

1. **Herzegovina corps-pair truce:** Specific RS and HRHB corps are bound by a ceasefire. The western pair (VRS 2nd Krajina Corps and HVO Tomislavgrad) observes the truce immediately from week 4. The eastern pair (VRS Herzegovina Corps and HVO Southeast Herzegovina Corps) begins the truce only after initial fighting for east Mostar and Stolac concludes. These corps will not generate attack orders against each other's territory while the truce holds.

2. **Kiseljak OSID exclusion:** A set of HRHB-held OSIDs near Kiseljak are protected from VRS attack, and a corresponding set of VRS-held OSIDs bordering Kiseljak are protected from HRHB attack. This reflects the local power-sharing arrangement in the Kiseljak pocket.

**What the Graz Accords do NOT cover:** The Posavina corridor (where RS and HVO fought throughout 1992), central Bosnia outside the Kiseljak pocket, and Krajina HRHB cells including Jajce. In these areas, RS and HRHB forces may fight each other normally.

**Cold fronts:** Front edges between Graz-covered corps pairs are classified as "cold fronts." Cold fronts do not generate passive frontline attrition or bombardment fire. This means RS and HRHB forces facing each other in Herzegovina conserve strength rather than grinding each other down.

**Player agency:** The player can choose to break the truce — either the Herzegovina component or the Kiseljak exclusion — by ordering an attack against protected territory. Breaking the truce is recorded in state. Designed: the wronged faction receives a +0.25 aggression modifier for 6 turns, representing the retaliatory response. Current build: this modifier is not applied to bot aggression; wiring is deferred post-1.0 (realism audit F6). Both RS and HRHB automatically accept the Graz Accords (bot behavior); future implementation will allow the player to accept or decline.

**Strategic significance:** The Graz Accords are a major structural feature of the early war. They free RS and HRHB forces in Herzegovina to concentrate against ARBiH, while RBiH faces potential hostility from both sides. Breaking the accords is a high-risk decision that opens a new front but may be necessary if the truce partner is exploiting the peace to consolidate against you.

## 13. Exhaustion

### 13.1 Nature of exhaustion

Exhaustion represents cumulative military, political, and societal strain. Exhaustion is irreversible and shapes all other systems.

### 13.2 Effects on capabilities

As exhaustion rises, actions become harder to execute and outcomes more unpredictable.

## 14. External Actors

### 14.1 Patron relationships

External patrons provide conditional support and apply pressure. Patron objectives may change over time and may not align fully with player goals.

Support and pressure are two separate things (§6 E4, 2026-11-17). **Patron support** is how much material and political backing the patron gives; event choices raise or lower it (the `patron_support` effect, positive = backing rises), and it is the base of the faction's patron confidence. Condemnation, UN, NATO and atrocity events do not raise a perpetrator's patron support. **Patron pressure** is how hard the patron pushes the faction toward peace. It is the patron override, recomputed every turn, and it already reflects war crimes and atrocities. The `patron_pressure_above` event condition is named for pressure because it reads the override, not support.

Each patron change is charged once (§6 E4 round 3, 2026-11-17): an event choice that moves patron support does not also move patron confidence. **Belgrade's break follows a rejection.** Belgrade breaks with Pale (support falls, sanctions start) only after Republika Srpska has rejected the Contact Group plan; if Pale accepts the plan, neither the break nor the Belgrade embargo decision comes. Sanctions no longer wear support down week after week: the break is charged once. A cost that would take support below zero is not lost; the remainder lowers the faction's patron confidence instead.

## 15. Negotiation and War Termination

### 15.1 Opening negotiation windows

The war ends through negotiation, collapse, or imposed settlement. Military success influences negotiations but never guarantees victory.

### 15.2 Peace treaty mechanics

Peace treaties contain territorial clauses (transfer_settlements or recognize_control_settlements) which are peace-triggering. If accepted, peace ends the war and sets the end state; all war dynamics stop thereafter.

For the Vance-Owen plan, the peace-plan response is the single player choice. The campaign records one decision receipt and one peace-plan history entry; it does not present or record a duplicate event decision for the same response.

For an RBiH player considering Owen-Stoltenberg, the Presidency review and Assembly ratification are successive historical stages rather than duplicate prompts. Conditional acceptance by the Presidency keeps the proposal alive; only the Assembly response records RBiH's final peace-plan disposition.

### 15.3 Territorial clauses

Territorial clauses define settlement control transfers and recognition of control.

### 15.4 Institutional competences

Treaties may allocate competence IDs (e.g., police_internal_security, defence_policy, education_policy, health_policy, customs, indirect_taxation, currency_authority, airspace_control, international_representation).

Certain competences are bundled and must be allocated together:
- Customs + indirect_taxation
- Defence_policy + armed_forces_command

### 15.5 Brčko special status

Any peace-triggering treaty must explicitly include brcko_special_status. Otherwise it is rejected with rejection_reason = brcko_unresolved.

### 15.6 Acceptance computation

Acceptance is computed, not guaranteed. The acceptance breakdown is deterministic and includes competence_factor derived from static per-faction valuations.

### 15.7 End states

Different end states reflect different balances of exhaustion, control, and external pressure. No total victory exists.

**The October 1995 ceasefire (2026-11-14, council fix 3).** When Sarajevo accepts Holbrooke's ceasefire demand, the general ceasefire holds for every party from the following week until Dayton is signed, imposed or declined. No new offensive is launched, planned or put to the president; offensives still being prepared are called off; an offensive already under way may take only the objective each of its engaged axes is currently on and then stands down; every corps stands on the defensive and no army-wide offensive is ordered; and no attack is made, counter-attacks included. Refusing the demand keeps the war going; declining Dayton reopens it (Systems Manual §6.4 implementation-note; Engine Invariants "October 1995 ceasefire ownership").

A peace ends on the agreed map, not on the front line: when every party accepts a plan, or Dayton is signed or imposed, the settlement follows that plan's map and gives each party the status the plan granted it (for example, only Dayton recognises Republika Srpska by name with the Posavina corridor). The final Dayton map leaves no isolated pockets except the Federation's Posavina canton. Details: Systems Manual §20.2, `WAR_TERMINATION_SPEC.md`, `VICTORY_AND_PYRRHIC_SCORING.md`.

## 16. Player Agency and Limitations

### 16.1 Command friction

Players do not have absolute control. Orders may be delayed, partially executed, or ignored as command cohesion erodes.

### 16.2 Consequences

Some actions are possible but carry severe long-term consequences.

### 16.3 War-phase player agency

War-phase player control is real but bounded. The player does not micromanage battles; the player shapes intent, commitment, and risk.

In practice, this means the player can:
- answer corps and OG stance matters (confirm, countermand, or constrain the commander's change), at the cost of the commander's goodwill and, depending on the faction, a Main Staff delay or Zagreb's displeasure (§5.5); brigade posture stays the commanders', and attacks flow through corps operations (ops-only)
- shape corps operations with tempo, artillery preparation, launch discipline, and target focus
- review operation readiness during preparation: intelligence confidence, supply status, force ratio estimates, and commander assessment (launch/postpone/abort recommendation)
- select operation commanders from the reserve officer pool, with regional fit and personality affecting preparation tempo and launch thresholds
- order reconnaissance-in-force probes during operation preparation to improve intelligence before committing to execution
- make go/no-go decisions on operations: force early launch, accept commander recommendation, postpone (up to 2x), or abort
- manually assign corps commanders from the reserve pool (subject to alignment and reassignment delays)
- accept or decline officer succession recommendations, choosing replacements from the available pool
- request elite brigades from the Army HQ reserve pool for critical operations, and manually recall them when the need has passed
- accept or break the Graz Accords (RS-HRHB non-aggression pact), weighing the cost of a new front against the strategic opportunity
- use information-warfare tools such as OPSEC, feints, and probes
- make constrained supply-agency decisions such as municipality support. Enclave airdrops, smuggling allocation and humanitarian convoy decisions are not modelled in 1.0 (supply is connection, not stock: Fable consult 6, 2026-11-17; F1i, 2026-11-16).

These tools expand agency without overriding command friction, logistics, exhaustion, or international consequences.

### 16.4 Sensitive decisions left to the staff

(Amended 2026-11-25, player-override model; Sensitive History Design Gate §3 and §6.) The two sensitive standing decisions follow the same rule as every other decision: if the player gives no order, the staff apply the side's historical default, on the turn and in the way the side would without a president, at every autonomy level. The player's explicit act overrides it and stands until they change it.
- **Paramilitary deployment (RBiH, RS, HRHB).** With no order of the player's, the side's forces send the rear-area sweeps its historical default sends (the RS default sends them, the RBiH default refuses them). An opening policy card left unanswered is answered by the staff as the historical default when it fires. A refusal the player gives (Always deny, or a request refused) binds at every level and is never lifted by the staff. At Full Control the player can also choose Review each deployment and decide each request; a request left undecided when the turn is advanced is resolved by the staff under the standing default, and recorded as such.
- **The HRHB halt card.** Its staff apply the side's historical default unless the player orders the halt when the card comes, the week after the war with the ARBiH begins and before the first wave. Left unanswered, the staff answer it with the default. A halt, once ordered, holds for the rest of the war.
Every act carried out under the standing default counts against the player's side exactly as one the player ordered; the record names the side's forces, says the staff proceeded under the standing default, and says that the refusal was available.

## 17. Player's Turn Guide

A phase-by-phase summary of player actions each turn. For system details, see the relevant sections above. *Implementation-note: This section satisfies pipeline backlog item 1.2 (Player's Turn Guide); confirmed 2026-02-24.*

### 17.1 War phase (Early War)

Each turn the player:
1. **Reviews** the situation: control map, militia emergence, authority states, alliance status
2. **Answers corps and OG stance matters** (autonomy 2) or stance proposals (autonomy 0-1) when formations exist (§5.5). Brigade postures (hold, defend, defend_at_all_costs, elastic_defense, counterattack, dig_in, attack, assault) are set by the commanders and are not reviewed by the president.
3. **Authorizes/requests corps operations** (autonomy-dependent — see §17.3 item 3); brigades never attack independently
4. **Monitors** JNA withdrawal, alliance strain, and early-war transition conditions
5. **Responds** to the Graz Accords event (week 4): accept or decline the RS-HRHB non-aggression pact
6. **Ends turn** — stance answers take effect; commanders set postures; battles resolve; control may flip; displacement triggers

The player commands through answering commanders' stance changes and proposals and through the operation levers, not direct posture-setting or unit movement. Command friction may degrade order execution.

An operation authorization is tied to one named corps plan. Once the player approves or declines it, that exact plan does not return as the same unanswered decision. Approval stays in force while the general completes the launch process; a temporary staff delay does not require the president to authorize the same plan again. Whether a staff-generated plan is put to the president for authorization at all depends on the autonomy level — see §17.3 item 3.

### 17.3 War phase (Mid-War to Late-War)

Each turn the player:
1. **Reviews** reports: front status, exhaustion, supply pressure, corps operations, recent battles, officer status
2. **Answers corps and OG stance matters.** At autonomy 2 a commander's corps stance change, or an OG's move into or out of Active Defense, is already in force when it reaches the president; he confirms, countermands or constrains it before the turn advances, and silence lets it stand (§5.5; Engine Invariants §14.10c). At autonomy 0-1 the corps commander's recommended stance arrives as a proposal to approve or decline; at autonomy 1 either answer holds the corps at the stance he chose for four turns, and a historical operation for that corps waits while the hold keeps it at Defensive or below (Engine Invariants §14.10c). Brigade posture is never put to the president. Note: brigades do not attack independently — all attacks flow through corps operations (see §6.4).
3. **Exercises presidential operation authority**: authorizes or rejects concrete corps plans, requests an operation against a strategic objective, and orders an operation stopped when required. Corps commanders own brigade assignments, attack axes, tempo, preparation, and launch execution. Commander personality (competence x aggressiveness) shapes preparation tempo, recommendations, and institutional resistance. **This authority is autonomy-dependent (clarified 2026-09-05).** At autonomy 1 the president reviews the concrete corps plans their staff puts to them: silence applies the staff's plan, refusal is free, and backing costs Authority and clears a hold they set on that corps (amended 2026-11-25, player-override model; Engine Invariants §14.10b). At every level the staff plan and launch for their faction exactly as with no president unless they act; the level only decides what is put to them. The autonomy level governs only the president's own faction: every other faction's generals, allied or hostile, plan and launch their operations at every level and never wait on their authorization (clarified 2026-11-14, PK1; Engine Invariants §14.10b). At autonomy 2 and above they have delegated that decision: staff-generated corps plans launch without their authorization, and their operation lever is the stop order rather than the authorization — they do not approve the offensive, but they can halt one, at a cost in command authority. Requesting an operation and stopping one remain available at every autonomy level, as does authorization of authored historical operations, which never delegates. See §1 (Presidential Command Model), Systems Manual §6.5 "Player automation boundary", and Engine Invariants §14.10b.
4. **Manages the officer corps**: responds to succession events, appoints or replaces corps commanders through the presidential personnel process, and reviews officer combat records. Operation-command appointments and brigade assignments remain staff responsibilities rather than direct player controls.
5. **Manages army reserves**: reviews elite brigade loan requests from corps commanders, approves or denies deployments, recalls loaned brigades when the need has passed.
6. **Allocates constrained supply agency**: municipality support and related relief choices where available. Enclave airdrops, smuggling focus and humanitarian convoy decisions are not modelled in 1.0.
7. **Monitors** exhaustion, recruitment, equipment degradation, alliance dynamics, truce status (Graz Accords), and international visibility pressure consequences
8. **Responds** to events: ceasefire conditions, Washington Agreement preconditions, enclave integrity, officer succession notifications (implementation-note: enclave protection for Srebrenica/Gorazde/Cazin is not yet implemented; see CALIBRATION_REPORT_BOT_AI_FEB_2026.md §7)
9. **Ends turn** — brigade movement resolves (brigade_movement_orders.ts); attacks resolve; supply/exhaustion update; recruitment accrues. *(ZoC-constrained movement removed 2026-03-02.)*

War phase adds operational depth (corps, fronts, supply, officer management, army reserves) but reduces tactical flexibility (frontage cap, exhaustion, friction).

### 17.4 General Principles

- **No undo:** Once the turn ends, consequences are permanent.
- **Incomplete information:** Fog of war limits what the player sees; some events are revealed only after the fact.
- **No total control:** Orders may be degraded by command friction, supply shortages, or low cohesion.
- **Consequences accumulate:** Displacement, exhaustion, and international pressure compound over time.
- **Officers matter:** Commander quality shapes operation tempo, launch decisions, and combat effectiveness. Losing a good commander is a strategic setback.

### 17.5 Event Decisions and the Metagame

The event system presents the player with political and strategic decisions throughout the war. Events fire from game state conditions through the **pressure system** (not calendar triggers).

**Decision events** offer 2-4 options. Each option:
- Has immediate mechanical effects (morale, supply, equipment changes)
- Sets **event flags** that downstream events read
- Shifts **strategic dimensions** (6 per faction: military_credibility, territorial_legitimacy, international_standing, patron_confidence, internal_cohesion, negotiating_leverage)

**Foundational decisions** (w1-7) define faction identity:
- RS: Six Strategic Goals — the reach of the war aims and the scope of offensive operations (the paramilitary standing order is a separate decision)
- RBiH: State identity — multi-ethnic recruitment, international standing
- HRHB: Political goal — alliance with ARBiH, relationship with Zagreb

**Event constraints** — some events impose military restrictions:
- **Operation blocks:** faction cannot launch new operations for N turns
- **Scope restrictions:** offensive targets limited to specific municipalities
- **Doctrine overrides:** forced defensive/offensive posture

**Recurring decisions** — some events fire again after a cooldown. Where an event escalates (front visits and strategic posture reviews), a later fire unlocks an additional option. The address to the nation and the decoration of a unit are renewable but static: each use offers the same choices, priced at 20 Authority with a 52-turn cooldown, and the calendar allows about three uses in a war. All four leadership gestures (front visit, strategic posture review, address to the nation, decoration of a unit) become available from week 84, their events' first trigger week, for bots and the human President alike.

**Maximum 4 events per turn.** Candidates are sorted by priority, trigger week, then event id. Events sharing a `mutex_group` cannot co-fire in the same turn; only the first candidate in canonical order remains eligible. Events delayed only by the four-event cap are persisted as an overflow queue and rechecked on later turns before they can fire.

## 18. Victory Conditions

### 18.1 No total victory

There is no total victory. Success is measured by survival, leverage, and the terms under which the war ends.

### 18.2 Faction-specific paths

Different factions face different paths to acceptable outcomes.

## 19. v0.4 Player-Facing Additions (Systems 1-11)

### External Constraints
- International pressure and patron constraints shape what is possible; they do not grant victory.
- Diplomatic isolation and visibility raise exhaustion and increase pressure to negotiate.
- Patron behavior is time-indexed and cannot be commanded by the player.

### Equipment and Sustainment
- Heavy equipment degrades with use; sustaining it is costly and constrained by supply and maintenance.
- Arms embargo effects are asymmetric by faction and evolve over time.
- Ammunition resupply limits prolonged offensives.

### Governance and Legitimacy
- Political control is not the same as legitimate governance.
- Low legitimacy reduces recruitment and increases exhaustion.
- Long-term control without legitimacy is possible but unstable.

### Enclaves and Sarajevo
- Enclaves are liabilities that generate humanitarian pressure.
- Sarajevo is exceptional: it degrades slower but costs more; any treaty must address it.
- Enclave collapse triggers large displacement and diplomatic fallout.

### Negotiation
- Negotiation operates as a constrained spending system.
- Ceding liabilities is cheaper than ceding assets; required clauses and red lines apply.
- Treaty acceptance is computed deterministically, not player choice.
- Negotiation capital is finite and decreases as exhaustion rises.

### Doctrine and Progression
- Factions have distinct tactical doctrines and different capability trajectories.
- Postures are constrained by equipment, supply, and faction profile.
- Doctrine postures can be unavailable when eligibility gates are not met.
- Capabilities evolve over time; early-war advantages are not permanent.

### Contested Control
- Initial control can be secure, contested, or highly contested based on early-war stability.
- Highly contested areas are fragile in early war.

## 20. v0.7 Systems Summary

This document (v0.7.0) adds the following systems implemented since v0.6:

- **Graz Accords / Local Truces** (§12.1): RS-HRHB non-aggression pact from week 4 with corps-pair truces, Kiseljak exclusion zone, cold front mechanics, and player truce-break agency.
- **Operation Preparation** (§7.2): Five-phase state machine (intel gathering, force staging, supply check, assessment, ready) with commander personality-driven tempo, reconnaissance probes, and player go/no-go decisions.
- **Named Officers and Succession** (§5.8, §5.9): Historical commanders with competence/aggressiveness/defensive skill ratings, combat casualties, enclave locks, war crimes records, and player-choice succession for the player faction.
- **Reactive Sector Defense** (§6.3): Distance-weighted reserve contributions with home-municipality motivation bonus, five sector stances (Fortify/Defend/Elastic/Active Defense/Screening), and casualty distribution weighted by contribution, with each reserve off the attacked settlement capped at its distance share and the rest borne by the local militia.
- **Army HQ Reserve Pool** (§5.10): Elite brigade loan system with priority-based allocation, operation-tied lifecycle, force-recall conditions, and player manual control.
- **Brigade Survivability** (§5.6): Brigades are never destroyed — emergency retreat with penalties (60% personnel retained, -20 cohesion, 3 turns disrupted) to home_osid, fallback_osid, corps HQ, or any friendly OSID.
- **Ops-Only Attack Doctrine** (§6.4): All attacks flow through corps operations. Counter-attacks (retake lost position) are the sole brigade-level exception.

## 21. v0.8 / v0.9 Systems Summary

This document (v0.9.0) adds the following systems and player-facing surfaces implemented since v0.7. Mechanical detail lives in the Systems Manual; this section is the player-facing index.

**v0.8 Command Chain (closed):**
- **Corps Commander Intelligence** (v0.8.0): named officers exercise interpretation authority over corps directives — they may delay, escalate, or dissent rather than execute orders mechanically. The player issues *intent*; the named officer translates intent into a corps plan filtered by competence, aggressiveness, and the corps situation.
- **Commander Maturity** (v0.8.1): commanders carry persistent belief state, motive stack, and a per-turn decision trace. Their reasoning becomes inspectable in the player command-review surfaces.
- **Political Leader Bot** (v0.8.2): bot factions have a political layer (foundational decisions, patron management, faction identity) that drives the army-level commander's strategic-priorities packet — rather than the army layer fabricating its own goals.
- **Order Interpretation** (v0.8.3): explicit semantic gap between the player's order and the named officer's interpretation. Subordinates may *delay*, *partial-execute*, *refuse*, or *escalate-to-context* — and the player sees that interpretation in the Pre-Advance Review surface before the turn commits.
- **Autonomy Depth** (v0.8.4): named-officer autonomy operates within a deterministic envelope; the optional Claude-API integration may add narrative texture but cannot change the autonomous decision once recorded.

**v0.9 product spine:**
- **Decision Room and Command Loop**: Army HQ Decision Room collects the cards the player must address before advancing — Strategic Priorities, opportunity dossiers, source handoffs to operational SITREP, command briefing, Turn Aftermath records, active cost summary, and Chronicle entries. Each card carries a canonical action target rather than spawning a parallel action queue.
- **Pre-Advance Review and Turn Aftermath**: the player reviews staged orders against named-officer interpretation before advancing the turn; after the turn, the Turn Aftermath surface captures what happened, whose orders survived, and which interpretations were recorded.
- **Chronicle**: a persistent narrative record of the war emergent from gameplay — major battles, atrocities, displacement waves, officer succession, treaty offers — surfaced in Army HQ and folded into the Verdict / Wrapped at endgame.
- **Cost Ledger** (`v0.9.0`): ICTY-style prosecutorial endgame narrative, drawing on the war-crimes counter, displacement records, casualty ledger, and rupture consequences. Wording constrained by `SENSITIVE_HISTORY_DESIGN_GATE.md` §4.
- **Endgame Comparison and Dynamic Codex** (`v0.9.1`): your war vs the historical war, side-by-side; ghost essay sections that note where your campaign diverged from history.
- **Tutorial / Onboarding** (`v0.9.2`): first-session guided steps; restart IPC for tutorial-aware new-game.
- **Map That Scars / Refugee Column / Corridor Heartbeat** (`v0.9.4`): visual layers that make the war's accumulated cost visible on the tactical map.

**Sensitive-history gate (canonical, see `SENSITIVE_HISTORY_DESIGN_GATE.md`):**
- Atrocity is a **consequence**, never a **lever**. The Pyrrhic score does not invert under any input.
- Sensitive-history features live in exactly one of three rings: modeled mechanically (Ring 1), represented narratively (Ring 2), or refused (Ring 3). The boundaries are explicit and binding.
- Rupture consequences (currently only `srebrenica_genocide_1995`) fire only on emergent satisfaction of a discrete game-state condition — never on calendar-window heuristics. Counterfactual silence (no rupture in an ahistorical campaign that did not produce the trigger condition) is canonically correct; the historical record remains in Ring 2 (essays + codex) regardless.

This version supersedes Rulebook_v0_7_0.md.
