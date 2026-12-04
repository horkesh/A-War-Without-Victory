## 2026-12-04 — CALIBRATION PASS EXIT: B re-derived; 33 signed lines (hash-neutral)

- **Rulings:** §176 (Fable consult 25), §201.5 steps 2-4, amended by the orchestrator on 2026-12-04 (the CALIBRATION_MASTER update is a coordination commit). Lane B s81.
- **The pass ends with seven rows landed:**
  - stage 1: row 2 attempt 3 (the Krupa takeover), row 5b (Hrušta 2) and Donje Žešće;
  - stage 2: W1 (Cincar takes Goravci), row 15 (Uragan 95) and W2 (Sana's 517th gated on Sanski Most);
  - stage 4: CINCAR-CARD.
  - Stages 3 and 5 closed on paper with no row.
- **Final pins:** hist `a0eb0cc6afa217b0`, emer `8fbae11e973f14f2`; arms k_rate emer `cb7a26ef2aa6fea0`, k_bfsd hist `82887211a9f52ef2`; structural fingerprint `21d61adcaf536476`.
- **Final scores (raw checkpoint matches out of 712, jan1993/apr1994/apr1995/oct1995):** hist 689/685/678/641, emer 689/690/680/643. Idle op-weeks 36/43; non-repeat battles 420/429.
- **B, re-derived once at the exit** (Fable 25 §5 B) from lane B s78's 16-arm band on 7a10ad5a9. That tree equals the landed 2dffe89af, and #954 left every pin unchanged (§201.4). The rules are #947's. Where a rule would loosen, the value is held at #947's, because no per-cell list shows the lost cells were defect-bought:
  - jan1993 685 → 686, apr1994 677 → 679 (both tighten);
  - apr1995 stays 674 and oct1995 stays 623 (the rule gives 671 and 622);
  - `matched_osids_min` stays 623;
  - idle stays 46 (the rule gives 53);
  - the non-repeat battle floor goes 378/371 → 380/382.
  - The pair passes the strict health gate under the new values.
- **The signed-lines sitting** covers §178.3-§202: historian, operations-expert, scenario-creator-runner-tester and game-designer; war-or-game takes no seat.
  - All 33 lines are SIGNED 4/4, "accept as final", with no objection. The owner's signature is delegated to the panel.
  - Facts about game behaviour are read from the shipped pair.
  - Seven hash-neutral copy follow-ups are registered: 8, 12, 18, 20, 21, 22 and 26.

### The signed lines

1. SPAWN-PATH-IGNORES-OOB: The spawn path does not take a formation's start turn, home cell or size from its OOB entry. This is frozen engine logic, accepted as final. (§178.3, §180)
2. ROW1-TRAVNIK-HOME-CELL: The HVO Travnik Brigade stands on Putićevo 2 in 0 of weeks 1-52. No authored field keeps it there while the t0 front distribution is frozen. Sources kept: Kordić TJ ¶605-606; BB2 pp.421-422. (§179)
3. ROW9-5TH-PODRINJE-HOME: A Višegrad home from t0 is anachronistic and counts the Višegrad brigade twice; the sourced Goražde home has no legal RS cell. No home is set. (§180)
4. ROW4-BREZA-PODGORA: SRK's Kamen group takes unmanned Podgora at t25 on every run. No source records a 1992 capture, a manned cell still loses, and no literal exists. (§185.2)
5. ROW8-DONJI-VAKUF-1992-MARGIN: History takes the town on 17 April 1992 (t2); the model takes it at t33, inside HARD [2,37]. The only multiplier is refused: it fits a defender still inside Jajce. (§185.3, §185.4)
6. ROW7-OPERATION-FOCA: Patkovina and Ustikolina stay RBiH all war; history has them Serb-held in 1992. Taking them bleeds the Goražde rim and breaks Pracha, the larger error. The fix is engine or OOB, out of the freeze. (§190)
7. OFF-CELL-LOPARE-SELO: Lopare Selo 2 is manned in 10 of 188 weeks. The only lever, a roster change, pushes emer idle brigades to 48 against a ceiling of 46, so it was reverted. (§186.1)
8. ROW11-ZVEZDA-94: Zvezda 94 never launches on the frozen engine. No single literal launches it without pulling brigades off the Srebrenica and Žepa rings. (§194.2)
9. CAJNICE-1992-TAKEOVER: Miljeno 2 and Batotići stay RBiH all war; history has RS take them at t4-5 (Krajišnik TJ ¶619/621). Both RS axes stall beside the rim brigades, so no lever exists. (§194.3, §195.3)
10. ROW16-FAILED-PROBE-LOSS-RATIO: Failed attacks cost the attacker about 6:1 in killed. The source counts killed and wounded, so the target is unsourced and PROBE_FAILED_ATTACKER_LOSS_MULT is not changed. (§195.2, §196.4)
11. ROW17-ESTIMATE-THRESHOLDS-NEVER-DECIDE: The operation-estimate abort never fires (0 in 538 AARs). Operations still end on the separate defender-power check, about 45 a run. Dead lever. (§195.3)
12. STANCE-NEVER-REACHES-ENTRENCHMENT: Every sector reads 'defend', because the sector rebuild (sector_building.ts:691) writes it ahead of every reader. Stance has no effect on entrenchment. Engine ordering defect, final behaviour. (§195.3)
13. ROW19-COOLDOWN: The attack cooldowns bind. No source gives a target, and a longer cooldown would cut battles, so they keep their values. (§195.3)
14. ROW20-W3-NEVER-BINDS: W3 never binds. The divisor that would make it bind moves Washington to t140-158, outside the HARD window t88-106. Dead lever. (§195.3)
15. ROW21-CONCENTRATION-BONUS-PER-BRIGADE: The bonus keeps its value. Zero cuts emer battles under the floor and loses two cells, and no source gives a value in between. (§195.3)
16. ROW22-789-CASUALTY-WEEK: One t104 Lopare Selo 2 battle costs several hundred men in a week (722 to 789), more than one VRS brigade lost in 21 months (BB2 p.464). No source or lever exists; accepted as final. (§195.3)
17. WASHINGTON-EARLY-READ: Washington signs at t91-97 against history's t100, inside HARD t88-106. The January 1994 fighting changes no cell at game grain, so the early week is cell grain, not a defect. (§197.2)
18. HIST-BUGOJNO-AND-TRAVNIK: On hist the Bugojno card never fires (Medini turns at t82, after its window); the Travnik card never fires. History is July 1993, inside the window; widening it is dead. (§196.3)
19. BACKCHANNEL-FLOOR-OVERRIDES-AHMICI-CEILING: Where the Backchannel floor and the Ahmići ceiling on RBiH-HRHB trust meet, the floor wins. This is inferred from runs, not read from code. (§196.5)
20. BIHAC-CARD-KUPRES-RECAPTURED-DEAD-MODIFIER: The 5th Corps Bihać card fires at t129, before Kupres falls at t135, so its +0.5 Kupres bonus never applies. Dead modifier. (§199.2)
21. FED-OFFENSIVE-STRUCTURAL-GATE-CARD: The federation ground offensive card is a structural gate: the 1995 ceasefire, the US halt and the Holbrooke demand all require it. It fires at t179; its text is corrected separately. (§200.4)
22. WEST-1995-JAJCE-MRKONJIC-KLJUC-NEVER-FALL: Jajce (t26) and Ključ (t6) fall in 1992, as in history. The 1995 recapture of Jajce, Mrkonjić Grad and Ključ never happens on any run, and no data lever reaches it. (§200.6, §201.2)
23. EMER-FARZ-SHAPE-REDEAL: On emer the Ozren cells fall to different operations from hist, after a split at t56. This is a re-deal, a draw, and no literal is credited. (§201.2)
24. KB-KUPRES-2: On the k_bfsd hist arm Kupres 2 falls at t174, because a probe brigade in a shared battle vetoes the flip. History and the shipped pair have t135. No worse than base. (§193.2)
25. KRAJINA-SECTOR-SPLIT-1995: On one arm the VRS 2nd Krajina's western sector ends the war in three pieces. The shipped pair passes final consistency. The engine is frozen, so this is final. (§192.3)
26. HIST-SANSKI-MOST-NEVER: On hist the Sana axis never spawns, so Sanski Most is never retaken; emer retakes it at t184. Kupres 2 falls at t135 and T4 passes. These are late-war re-deals. (§184.1, §193.3)
27. U1 ROW10-GORNJA-ROVNA: Gornja Rovna stays RBiH all war. No source names the unit or its strength, so no value is changed. (§178.2, §184.5)
28. U5 ROW2-KRUPA-EARLY-RETAKE: RS holds Bosanska Krupa from t3 to t100-108; history holds it to about t180. The early retake is the price of the landed Krupa takeover. (§184.4, §187.2)
29. U6 SLACK-0-2-CARDS: Six cards fire with 0 to 2 weeks of slack, so a one-week shift would stop them. All fire on both shipped runs and stay as authored. (§196.5)
30. U7 MOSTAR-BRIDGE-CARD-PIN: The Mostar bridge card fires at t83; the Old Bridge fell on 9 November 1993 (t84). One week of cell grain, not a defect. (§196.5)
31. U8 PAINT-QUERY-UZDOL-2: History has Uzdol go to the HVO on 24 January 1994 (t95); the game and the painted reference keep it RBiH. Cell grain or a paint slip; nothing is changed. (§197.4)
32. U9 ROW5B-PODGRAB-AND-WESTERN-TOWN-READS: Podgrab stays struck. The five 1995 western town reads stay off the protected list, because the frozen run does not reproduce them. (§178.2, §178.3)
33. U10 REGISTER-NOTES: The registered paint and placement notes (Kolovarice, Ustiprača 2, the 705th and 329th, rim proxies, Vranjevići 2, Bijela 2 and others) were never ruled and stay as authored. Initial control is never overridden. (§185.5, §186.5, §190.3)
