## 2026-12-04 — UI font floor: essential text raised to 12 px (hash-neutral)

- **Why:** R8 dry run 2 (lane B s84) failed the harness readability gate on `#main-menu-language-note`, 11.2 px on the opening screens. The orchestrator ruled a separate hash-neutral UI PR after a sweep (lane B s85).
- **Sweep:** every font-size under 12 px in player-visible CSS and TSX inline styles. The harness (`tools/ui/paradox_local_qa.cjs` `textDiagnostics`) fails any visible text node of 3+ characters under 12 px, unless it is `aria-hidden` or under `data-readability-ignore`.
- **Raised to 0.75rem / 12 px (8):** `.main-menu-opening__locale-note`, `.record-list__meta`, `.command-error`, `.command-palette__status/__help`, `.command-palette li small`, the Dayton room hotspot label's clamp floor, the onboarding step counter, and the onboarding restart button.
- **Left alone:** the splash "Enter / Esc" hint and the faction-rail marker (both `aria-hidden`), the legacy warroom main menu at heights under 760 px (recovery path only), the counter stack badge (1-2 characters), the deck.gl map labels (canvas, zoom LOD), and the Dayton signing plate captions (the harness's recorded known finding).
- No sim, state or data change; all pins unchanged.
