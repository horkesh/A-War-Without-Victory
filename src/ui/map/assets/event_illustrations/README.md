# Event illustrations

Documentary-realism 16:9 stills shown above the narrative in `EventModal` when an
event authors an `image` key (resolved by `src/ui/map/data/eventIllustrationArt.ts`).

**Thirty stills ship here** (since 2026-06-10). Drop a `<basename>.webp` here and
any event whose `image` key ends with that basename renders it — no code edit
needed. Events without an `image` render text-only. The §6-gated stills were
approved for placement in `docs/40_reports/governance/20260610_SECTION6_ART_SIGNOFF.md`
and wired to their events in #410 (ledger 2026-06-10); the Phase F asset QA packet
(`docs/40_reports/proposals/20261105_VISUAL_POLISH_PHASE_F_ASSET_QA_PACKET.md`)
records the current inventory.

Style canon: **documentary realism** — desaturated war-photography register, no
oil-paint, no sepia. See:
- `docs/plans/2026-05-24-gui-ai-asset-brief.md`
- `docs/30_planning/design/VISUAL_ASSET_STRATEGY.md`

## Provenance of later stills

| File | Event | Source | Reviewed |
|---|---|---|---|
| `event_travnik_june_1993.webp` | `battle_of_travnik_1993` | Codex image generation (`codex exec`), brief `AWWV-coordination/evidence/content_hvo_war_3/art/brief_set2.md`, 2026-12-11; 800×450 WebP q72 | content lane, native scale: no people, text, plates, flags or insignia |
| `event_bugojno_july_1993.webp` | `battle_of_bugojno_1993` | same brief and date | same review |
| `event_zagreb_ceasefire_1994.webp` | `zagreb_orders_hrhb_ceasefire` | same brief and date | same review |

§6 note: atrocity-adjacent event stills (camps, Srebrenica/Žepa, Ahmići, Drina,
Markale aftermath) are SENSITIVE-GATED and must be individually owner + §6
approved before generation. Do NOT add them here without that sign-off.

## Provenance: 2026-12-11 onset stills (CONTENT_NEEDS B7, B18)

Source: Codex CLI image generation (`codex exec`), from a direct brief by the
content-hvo-war-1 lane; brief and copies in AWWV-coordination
`evidence/content_hvo_war_1/art/` (`brief_set1.md`). Reviewed at full size (no
people, readable text, flags or insignia). Generated for this project and placed by
a unanimous Pyrrhic panel (B2, `evidence/content_hvo_war_1/panel.md`). 800×450 WebP.

| file | event (decision card) | alt text |
|---|---|---|
| `event_lasva_roadblock_autumn_1992.webp` | `ahmici_roadblock_1992` | A log-and-drum roadblock across a wet valley road in autumn, a truck beside it, a village below. |
| `event_prozor_standoff_1992.webp` | `hvo_arbih_tensions_rise_1992` (the baked I4 Prozor onset, §575) | A road barrier and parked trucks below a hill town with a ruined fort, late autumn. |
| `event_gornji_vakuf_standoff_1993.webp` | `gv_attack_1993` | A snowy town street with sandbag positions facing each other; a minaret and a church tower beyond. |
| `event_busovaca_standoff_1993.webp` | `busovaca_attack_1993` | A sandbagged checkpoint at a winter crossroads by a small river bridge. |

The four record cards that follow these decisions (`ahmici_attack_oct_1992`,
`prozor_attack_oct_1992`, `gv_attack_jan_1993`, `busovaca_attack_jan_1993`) are
text-only by panel ruling: a calm still of the place beside a record of killings or
burning would soften it. Panel conditions: keep the Prozor barrier striped (never a
chequerboard) and the Gornji Vakuf APC olive and unmarked (never UN white).
