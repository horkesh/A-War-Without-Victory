## 2026-12-02 — FREEZE CANDIDATE: B re-derived from the control arms; CHECKPOINT_ATTRIBUTED and IDLE_ATTRIBUTED emptied (hash-neutral)

- **Rulings:** §117 D, §158.5, §164.5, §170; Fable consult 20 appendix B step 4. Lane B s59.
- **Candidate:** main `2475e148b` (pins hist `542ff63d36c62473`, emer `1560fdeddaba4826`). Determinism run 2 equals the pins, and resumes from w20, w104 and w170 reach them in both modes.
- **The arms:** eight per mode, every run from w0 with the trace `corps_plan,commander_creation`. They are the three code kinds (k_spawn, k_rate, k_bfsd) and five data nudges: +10 men on `arbih_101st_mountain`, `rs_11th_dubica_infantry` and `hrhb_101st_oraje_brigade`, and +10 available on the `tesanj:RBiH` and `novi_grad_sarajevo:RS` pools at w0. All are throwaway edits, never committed. Part A passes on all 16 runs.
- **Ranges (16 runs):** jan1993 688-690, apr1994 680-690, apr1995 677-685, oct1995 626-650; idle op-weeks 31-43; non-repeat battles hist 389-440, emer 382-428.
- **B (`data/calibration/engine_health_thresholds.json`, hand-edited, noted):**
  - checkpoint floors (lowest arm less 3): 685 / 677 / 674 / 623;
  - `matched_osids_min` = the October floor, 623;
  - idle ceiling (highest arm plus 3): 46;
  - battle floor (lane B s48's rule, read by the merge bar): hist 378, emer 371.
- **Lists:** `CHECKPOINT_ATTRIBUTED` and `IDLE_ATTRIBUTED` are empty, so the gate reads raw. The former entries are kept as `*_RETIRED` test fixtures. The candidate reads 688/687/684/641 hist and 688/688/680/639 emer, idle 43/39, inside every net.
- **No sim code changes.** CI's pins are the proof.
- Evidence: `AWWV-coordination/evidence/laneb_s59_20261202/`.
