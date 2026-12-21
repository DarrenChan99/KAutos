# Kalipso Scout: art style handoff

**Kalipso Scout** is the scouting and vision web app for FTC 23346 (BIOBUZZ), built with Next.js and Tailwind v4. This doc describes the visual language as it ships today, so a designer or a new agent can extend it without drifting. Written 2026-12-20 from the code on `main`.

**Source of truth:** `web/app/globals.css` (`@theme` tokens), then `specs/012-ui-redesign/spec.md`. If this doc and the code disagree, the code wins.

---

## 1. The idea in one line

**Arcade shapes × Fieldside lavender, on deep charcoal, with deep space as a quiet backdrop.**

- **Arcade:** chunky, tactile controls. They have thick borders and a solid offset "lip" shadow under them, so they look physically pressable.
- **Fieldside lavender:** a single soft lavender primary, `#C7B8FF`, used on a near-black ground. Every other hue has a strict meaning (see §3).
- **Deep space:** animated ASCII and pixel art (nebulae, stars, a ringed planet, a throwable alien) for atmosphere and delight. Keep it **small, dim or ambient**. It is never the theme and never competes with data.

**What we rejected (don't reintroduce):** uniform flat "AI-looking" cards, small type with no hierarchy, ASCII as the whole theme, pixel fonts, the Telemetry, Almanac and Cockpit directions, and the old palette (`#6E50FF`, `#9D86FF`, `#1A1826`, `#14121D`). The app is **dark-only**.

---

## 2. Palette

### Surfaces (darkest → lightest)
| Token | Hex | Use |
|---|---|---|
| `--color-ink` | `#0A0A0C` | Chunk shadow under dark tiles and buttons |
| `--color-inset` | `#0E0E10` | Inputs, bar tracks, segmented-control track |
| `--color-canvas` / `sidebar` | `#121214` | Page ground |
| `--color-card` | `#18181C` | Panels |
| `--color-tile` | `#1C1C20` | Chunky tiles, secondary buttons |
| `--color-raised` | `#232328` | Active nav row |
| `--color-hairline` | `#26262C` | Panel border (as a 2px box-shadow ring) |
| `--color-control-border` | `#34343B` | Button and input borders |
| ASCII scene ground | `#0B0B10` | Behind canvas art |

### Text
| Token | Hex |
|---|---|
| `--color-text` | `#F2F2F4` (headings, key numbers) |
| `--color-text-body` | `#D4D4D8` |
| `--color-text-secondary` | `#A1A1AA` |
| `--color-text-label` | `#8A8A93` (uppercase labels) |

### Lavender (the only "brand" hue)
| Token | Hex | Use |
|---|---|---|
| `--color-primary` | `#C7B8FF` | Primary fills. **Dark text on top** (`--color-on-primary` `#15112B`) |
| `--color-primary-hover` | `#D3C7FF` | |
| `--color-primary-lip` | `#8E7CD9` | Lip shadow under primary fills |
| `--color-action` / `primary-deep` | `#8466FF` | Links, focus, data marks |
| `--color-data` | `#B5A3FF` | Chart marks, focus ring |
| `--color-selected` / `-text` | `#2A2440` / `#D9D0FF` | Selected list rows |
| `--color-selection` | `#4B3A99` | Text selection |

---

## 3. Color semantics (hard rules)

1. **Win chance, predictions, "who's favored":** alliance **red `#F2555A` vs blue `#3B9EFF`** only. Never green/red.
2. **Difficulty and performance (schedule strength, steady vs erratic):** **green `#3DD68C` = good, orange `#FF8A3D` = bad**, plus muted variants (`#2A8F5F`, `#B5652E`) and neutral `#6E6D7A`. Never use red for "bad". Always pair with ▲▼ or ±.
3. **Everything else is lavender.** That covers strength tiers, EPA chips (dark text on a lavender scale, lighter = higher EPA) and member avatars.
4. **Status pills:** done = green on `#0F2A1E`; needs review = amber `#F5B83D` on `#33270B`; processing = lavender on `#2A2440`; queued = gray outline.
5. **Award colors (each award has its own color):** Winning `#FFC94D`, Finalist `#D3DAE6`, Inspire `#F59BFF`, Think `#7CC8FF`, Connect `#FF8FC1`, Innovate `#5FE0CF`, Control `#A98BFF`, Motivate `#FFAD7A`, Design `#E4EE7A`. The color is used for the icon tile, top stripe, bars and "most likely" pills.
6. **Strength tiers:** Elite (top 5%) = crown on light lavender with a ring; Strong (top 25%) = bolt on mid purple; the rest = dot on gray. Developing keeps the sprout icon.

---

## 4. Typography

| Role | Font | Notes |
|---|---|---|
| Headings, numbers, display | **Lexend** 500–800 | Page titles 800, `letter-spacing: -0.03em`; event title 60px (36px on phone) at -0.04em. Numbers use `.num` (tabular-nums). |
| Body | **Figtree** 400–700 | Base size 14px |
| ASCII art only | **JetBrains Mono** | Never for UI text (one exception: tiny key hints under practice pills) |

- Labels (`.lbl`): 12px, weight 600, uppercase, `letter-spacing: .12em`, label gray.
- Table headers use the same treatment at `.1em`.
- **No pixel fonts.** Pixel look lives only in the art.

---

## 5. Shapes: the "chunky" system

- **Radii:** card 20, tile 18, panel 14, control 12, marker 7. Where `corner-shape: squircle` is supported, every corner becomes a superellipse and radii go up slightly (24/20/16/13). Pills, dots and circles stay round.
- **Borders:** 2px on buttons and tiles.
- **Lip shadow:** a solid bottom shadow of 3–5px with no blur. Dark elements use `0 3–4px 0 #0A0A0C`. Primary elements use `0 4px 0 #8E7CD9`. Tiles use a **hard 4px/4px offset** (`4px 4px 0 #0A0A0C`).
- **Pressed state = the lip collapses:** `translateY(3px)` plus `box-shadow: none`. Generic pressables scale to `0.97` instead.
- **Cards:** card fill with a 2px hairline ring (box-shadow, not border).
- **Hero stat tile:** the first stat in an event header is solid lavender with dark text, a 22px radius and a 6px lip. It is the one loud element per screen.
- **Segmented controls:** inset track. The active segment is a lavender fill with a 3px lip. On Practice, the highlight is a **sliding pill** that moves between options (`.34s cubic-bezier(.22,1,.36,1)`).
- **Key-cap badges (`.kb`):** 20px outlined keycaps (1.5px `#5A5A63` border, 5px radius, 11px semibold). They appear on tabs (1–7), counters and table hints, never on the side nav, and are hidden on touch devices.
- **Field screens:** touch targets are at least 44px. Practice pads are big 24px-radius tiles with 30px/800 Lexend labels.

---

## 6. Materials and motion

- **Glass chrome:** `rgb(18 18 20 / .88)` with `saturate(1.6) blur(20px)`. It falls back to solid under `prefers-reduced-transparency`.
- **Popovers** (themed `Select`): near-opaque glass, a 1px control-border ring and a deep drop shadow. They enter with `translateY(-4px) scale(.98)` over 140ms.
- **Easing:** `--ease-out: cubic-bezier(0.23, 1, 0.32, 1)` is critically damped, with **no overshoot or bounce in UI**. Sheets use `cubic-bezier(0.32, 0.72, 0, 1)`.
- **Page transitions ("voyage"):** new pages rise 8px from a 2px blur over 0.9s. Tab switches inside an event stay instant.
- **Reduced motion is mandatory everywhere:** transitions drop to 0ms, art shows a still frame, and pages appear without fades. Art also pauses when offscreen or when the tab is hidden.
- **Working states:** use the `thinking-orbs` package (`PillOrb`, `WorkingPanel`) for anything where the Mac is processing. The full-screen loader uses status words that **scramble in** from random glyphs ("Plotting trajectories…", "Calibrating thrusters…", "Docking…").

---

## 7. Art layer: deep space

Art is drawn at runtime on `<canvas>`, mostly through **`ascii.rest`** (`mount()` plus `ascii.rest/kit` noise: `fbm`, `noise2`, `hash`, `worley`, `twinkle`). Each frame is a **pure function of `t`**, so the reduced-motion still is just one chosen moment. Cells are 8px wide and twice as tall, so circle math uses `y*2` to stay round.

**Shared art palette:** violet stars (`#2e2342 → #dcc8ff`), violet nebula (`#171127 → #2c1f52`), teal nebula accents (`#0c2226`, `#11343a`), comet and shooting-star cyan (`#c9f6ff`). Shade ramps use glyph strings such as `" .:-=+*%#@"`.

| Piece | File | Where | Character |
|---|---|---|---|
| **Ambient weather** | `components/ascii/ambient.ts`, `Space.tsx` | Behind every app page | Very dim, with no subject. Each area has its own scene: `haze` (events list), `clouds` (an event), `flow` (teams), `mist` (record), `aurora` (team space). Most of the screen stays empty; tables always win. Changing area crossfades over about 2s. |
| **Deep space** | `ascii/deepSpace.ts`, `Ascii.tsx` | Home/login, loader (compact) | Aurora, nebula, parallax stars, shooting stars, a moon, an orange-gold **black hole** with a photon ring, and a comet. |
| **Ringed planet + satellite** | `ascii/Planet.tsx` | Event header (hidden under 900px) | A 72×26 ASCII planet lit from the upper left with a tilted ring. A 2-row satellite (white body, gold panels, blinking antenna) passes behind the planet. Ticks at 80ms. |
| **Practice ringed planet** | `ascii/ringedPlanet.ts` | Practice start screen | The sky is ASCII. **The planet, ring and match clock are true square pixels** (`fillRect`, 2×2 Bayer dither), because glyph blocks leave seams. The purple planet stays fixed and only its day side turns toward the cursor. The ring is thin with a pink glint (`#e9b8ff`). The clock uses a 3×5 block font and digits scramble briefly when they change. |
| **Cursor bold** | `ascii/hover.ts` | All ASCII backgrounds | Within about 7 cells of the pointer, glyphs swap to heavy versions (`. → •`, `- → ━`, `+ → ╋`) in a brighter color. Stars dodge the cursor, and clicks send ripples (`#8e7cd9`). |
| **Pixel alien** | `components/pixelAlien.ts`, `AlienShip.tsx` | Practice start (resident); home (ASCII saucer variant) | A 32×32 sprite shown at 2× with hard pixels: a green alien in a glass helmet and purple suit, with a gold badge and antenna bulb and a dark `#160d2e` outline. Moods are `fly`, `held`, `thrown`, `dizzy` and `grumpy`. **You can grab and throw it:** it tumbles, bounces off edges, gets dizzy and flies home. |
| **Glitch easter egg** | `components/AsciiGlitch.tsx`, globals `ufo-*` | Home search bar | Throw the saucer hard into the search bar and the bar swallows it. A comic-multiverse glitch follows, animated "on twos": torn rows, block-glyph bands, and violet `#7d62ff` / teal `#4fb3bf` channel split. A team name then scrambles out of the noise. |

### Rules for new art
- Keep it dim and behind content. The ground is `#0B0B10`, and palette values stay low until something is the subject.
- Draw it, don't import it: procedural canvas, no image assets, no GIFs.
- One subject per screen at most, small or ambient. Data screens get ambient weather only.
- Use **pixels for solid shapes and ASCII for texture and sky.**
- Interaction should be playful but optional (hover, throw, click ripples) and never needed to use the app.
- Nothing should move by tilting the whole view or following the mouse; it was "too trippy". Only lighting, star-dodge and glyph weight react to the cursor.
- Every piece needs a still frame for reduced motion and must pause when offscreen.

---

## 8. Icons and small details

- **Fixed icons:** Matches = crossed swords, Record = video camera. They are used everywhere: sidebar, tabs and phone bar.
- Menu items carry icons.
- **Phone layout:** a bottom tab bar with Record as a round center button.
- **Live indicator:** a green 6px dot pulsing at 1.4s next to green text.
- **Focus:** a 2px `--color-data` outline with 2px offset.

---

## 9. Where to look

```
web/app/globals.css             tokens, buttons, tiles, pills, glass, motion, squircles
web/scout/scout.css             event/scouting views (.ks scope, aliases global tokens)
web/practice/practice.css       practice screens (.pr scope), sliding pills, pads
web/components/ascii/*          all ASCII scenes + hover + loader
web/components/pixelAlien.ts    sprite
web/components/AlienShip.tsx    throw physics
specs/012-ui-redesign/spec.md   the agreed design requirements (FR-1…FR-11)
```

Original design boards (rounds 3–5, boards G–W): https://claude.ai/artifact/TtYPfxP1mLgxgMCpmznE4b

**Before shipping a screen:** text contrast ≥ 4.5:1, no horizontal scroll at 390px, ≥ 44px targets on field screens, reduced motion and reduced transparency honored, and no old-palette hex values.
