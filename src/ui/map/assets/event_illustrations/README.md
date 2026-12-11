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
