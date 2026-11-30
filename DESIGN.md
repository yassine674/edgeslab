---
name: EdgesLab
description: An instrument for running and measuring local LLMs on edge devices, where every model meets the real RAM of a device.
colors:
  ground: "#121214"
  panel: "#0d0d0f"
  card: "#18181b"
  raised: "#222226"
  raised-2: "#2a2a2f"
  inset: "#0f0f11"
  hairline: "#26262b"
  hairline-strong: "#34343a"
  edge: "#1c1c20"
  ink: "#ececef"
  ink-2: "#a8a8b0"
  ink-3: "#8c8c95"
  accent: "#82a8ff"
  accent-ink: "#0b1226"
  ok: "#4cc893"
  warn: "#ebb553"
  danger: "#f07070"
  m-poids: "#82a8ff"
  m-kv: "#b490ff"
  m-calcul: "#4dbfcf"
  m-moteur: "#6f6f7a"
  m-libre: "#2a2a30"
  m-systeme: "#3a3a42"
  id-0: "#ef7b8c"
  id-1: "#58c796"
  id-2: "#eaa956"
  id-3: "#74abf2"
  id-4: "#bb92f3"
  id-5: "#52c4c4"
  ground-daylight: "#fbfbfa"
  panel-daylight: "#f3f3f1"
  card-daylight: "#ffffff"
  raised-daylight: "#ececea"
  raised-2-daylight: "#e4e4e1"
  inset-daylight: "#f1f1ef"
  hairline-daylight: "#e4e4e0"
  hairline-strong-daylight: "#d4d4cf"
  edge-daylight: "#e8e8e5"
  ink-daylight: "#17171a"
  ink-2-daylight: "#52525a"
  ink-3-daylight: "#6a6a72"
  accent-daylight: "#3360d6"
  accent-ink-daylight: "#ffffff"
  ok-daylight: "#1d8556"
  warn-daylight: "#9a6400"
  danger-daylight: "#c43636"
  m-poids-daylight: "#3d6be0"
  m-kv-daylight: "#8455e0"
  m-calcul-daylight: "#1e95a6"
  m-moteur-daylight: "#9a9aa3"
  m-libre-daylight: "#e9e9e6"
  m-systeme-daylight: "#d3d3cf"
  id-0-daylight: "#d3475c"
  id-1-daylight: "#1f9a63"
  id-2-daylight: "#c0790e"
  id-3-daylight: "#2f74d0"
  id-4-daylight: "#8a55d6"
  id-5-daylight: "#158f91"
typography:
  headline:
    fontFamily: "Geist Variable, system-ui, -apple-system, Segoe UI, sans-serif"
    fontSize: "22px"
    fontWeight: 620
    lineHeight: 1.3
    letterSpacing: "-0.015em"
  title:
    fontFamily: "Geist Variable, system-ui, -apple-system, Segoe UI, sans-serif"
    fontSize: "15px"
    fontWeight: 600
    lineHeight: 1.5
    letterSpacing: "-0.005em"
  body:
    fontFamily: "Geist Variable, system-ui, -apple-system, Segoe UI, sans-serif"
    fontSize: "14px"
    fontWeight: 420
    lineHeight: 1.5
    fontFeature: "\"tnum\""
  body-reading:
    fontFamily: "Geist Variable, system-ui, -apple-system, Segoe UI, sans-serif"
    fontSize: "14.5px"
    fontWeight: 420
    lineHeight: 1.65
  control:
    fontFamily: "Geist Variable, system-ui, -apple-system, Segoe UI, sans-serif"
    fontSize: "13.5px"
    fontWeight: 500
    lineHeight: 1.5
  label:
    fontFamily: "Geist Variable, system-ui, -apple-system, Segoe UI, sans-serif"
    fontSize: "12px"
    fontWeight: 500
    lineHeight: 1.5
  figure-lg:
    fontFamily: "Geist Variable, system-ui, -apple-system, Segoe UI, sans-serif"
    fontSize: "30px"
    fontWeight: 560
    lineHeight: 1.15
    letterSpacing: "-0.02em"
    fontFeature: "\"tnum\""
  figure:
    fontFamily: "Geist Variable, system-ui, -apple-system, Segoe UI, sans-serif"
    fontSize: "20px"
    fontWeight: 560
    lineHeight: 1.3
    fontFeature: "\"tnum\""
  figure-sm:
    fontFamily: "Geist Variable, system-ui, -apple-system, Segoe UI, sans-serif"
    fontSize: "17px"
    fontWeight: 560
    lineHeight: 1.3
    fontFeature: "\"tnum\""
  code:
    fontFamily: "Geist Mono Variable, ui-monospace, SF Mono, Menlo, monospace"
    fontSize: "12.5px"
    fontWeight: 420
    lineHeight: 1.5
    letterSpacing: "0"
rounded:
  xs: "4px"
  sm: "6px"
  md: "8px"
  lg: "12px"
  pill: "999px"
spacing:
  xs: "8px"
  sm: "12px"
  md: "16px"
  lg: "28px"
  section: "32px"
components:
  button:
    backgroundColor: "{colors.card}"
    textColor: "{colors.ink}"
    typography: "{typography.control}"
    rounded: "{rounded.md}"
    padding: "0 12px"
    height: "32px"
  button-hover:
    backgroundColor: "{colors.raised}"
  button-primary:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.ground}"
    typography: "{typography.control}"
    rounded: "{rounded.md}"
    padding: "0 12px"
    height: "32px"
  button-ghost:
    backgroundColor: "transparent"
    textColor: "{colors.ink-2}"
    rounded: "{rounded.md}"
    padding: "0 12px"
    height: "32px"
  button-small:
    rounded: "{rounded.md}"
    padding: "0 9px"
    height: "28px"
  field:
    backgroundColor: "{colors.inset}"
    textColor: "{colors.ink}"
    typography: "{typography.body}"
    rounded: "{rounded.md}"
    padding: "0 11px"
    height: "34px"
  tag:
    backgroundColor: "{colors.raised}"
    textColor: "{colors.ink-2}"
    typography: "{typography.label}"
    rounded: "{rounded.pill}"
    padding: "0 8px"
    height: "22px"
  frame:
    backgroundColor: "{colors.card}"
    rounded: "{rounded.lg}"
    padding: "16px"
  nav-item:
    backgroundColor: "transparent"
    textColor: "{colors.ink-2}"
    rounded: "{rounded.md}"
    padding: "0 10px"
    height: "34px"
  nav-item-active:
    backgroundColor: "{colors.raised}"
    textColor: "{colors.ink}"
  memory-strip:
    backgroundColor: "{colors.m-libre}"
    rounded: "{rounded.xs}"
    height: "12px"
  device-mark:
    rounded: "{rounded.md}"
    size: "30px"
---

# Design System: EdgesLab

## Overview

**Creative North Star: "The Bench Instrument"**

EdgesLab reads like a measuring instrument on a lab bench, not a chat app with stats bolted on. Its surfaces are neutral ink on ground, in the T3 Code / OpenMausBot family: Midnight (dark, default) and Daylight (light) are equal citizens, three ink levels carry all hierarchy, and hairlines rather than shadows separate regions. A slightly darker sidebar layer frames the work; the main area is dense listing (rows, tables, fact grids) at a 14px base.

One device of meaning recurs everywhere a model meets a device: the memory strip, a horizontal bar of the model's memory parts laid over that device's real RAM, with the system's existing usage hatched and the usable limit drawn as a thin ink tick. Color is rationed: one cool accent for selection, focus and live data; one identity hue per device; and red only when a real threshold has been crossed.

Numbers are the content. They are set in the text face with tabular figures so columns align without the width of a monospace; estimated values carry "≈", measured ones are labelled measured. Everything ships in French and English; no emojis anywhere, icons are lucide line icons at 14 to 16px, stroke 1.8.

**Key Characteristics:**
- Neutral ink-on-ground surfaces, dark and light both first-class.
- Three ink levels (ink, ink-2, ink-3) carry hierarchy; weight changes are small (420 / 500 / 560 / 600 / 620).
- Hairline borders and tonal layers instead of shadows.
- Ink pill as the primary action; one cool accent for selection, focus and live data only.
- The memory strip as the signature, identical in language wherever a model meets a device.
- Geist with tabular figures for every number; Geist Mono only for code, commands and file names.

## Colors

A near-achromatic neutral ramp with one cool blue accent, a fixed memory-part palette, six device identity hues, and three status colors held in reserve.

### Primary
- **Instrument Blue** (accent; Daylight: accent-daylight): selection, focus rings, links, live-data series, progress bars, the "working" pulse dot, and the selected table row (as accent-soft, 14% / 10% alpha). Never a fill for buttons or decorative panels.

### Secondary
- **Memory part palette** (m-poids, m-kv, m-calcul, m-moteur): the four model parts of the memory strip, in that order: weights (blue, shares the accent hue), KV cache (violet), compute buffer (teal), engine overhead (grey). m-libre is the strip's empty track; m-systeme is the hatch stroke for memory already used by the system.

### Tertiary
- **Device identity hues** (id-0 to id-5): rose, green, amber, blue, violet, teal. Each device gets one, assigned by a stable hash of its id. It colors only that device's mark (icon tinted at full hue on a 14% wash) and that device's series in live traces and dashboard charts.

### Neutral
- **Midnight Ground** (ground): the main canvas. **Sidebar Shade** (panel): the sidebar, one step darker than ground in dark mode and one step greyer in Daylight.
- **Card** (card): frames, tables, fact grids, toasts. **Raised / Raised-2** (raised, raised-2): active nav item, pressed segment, hover and active button fills, tags, skeletons. **Inset** (inset): input wells, code blocks, segmented-control track.
- **Hairline / Hairline-strong / Edge** (hairline, hairline-strong, edge): row dividers and frame borders; button and field strokes; shell seams (sidebar edge, topbar bottom).
- **Ink / Ink-2 / Ink-3** (ink, ink-2, ink-3): primary text and the primary button fill; secondary text and idle nav; captions, units, axis labels, table headers.
- **Status** (ok, warn, danger, each with a soft 9-13% alpha wash): verdict tags "Tient" / "Juste" / "Trop gros", task states, device health.

### Named Rules
**The One Cool Voice Rule.** The accent marks selection, focus and live data, nothing else. Primary actions are ink, not accent.

**The Identity Belongs To The Device Rule.** id-0..id-5 color only a device's own mark and its own series. They are never reused for models, categories or decoration.

**The Earned Red Rule.** Red appears only past a real threshold: swap above 64 MB, temperature at or above 80 °C, live RAM above 92 %, an estimate past the usable limit (the strip's model parts turn danger at 85 % opacity), a "Trop gros" verdict, or an actual error. Below the threshold the same readout uses ink-3 or the device hue.

## Typography

**Body Font:** Geist Variable (with system-ui, -apple-system, Segoe UI)
**Mono Font:** Geist Mono Variable (with ui-monospace, SF Mono, Menlo)

**Character:** One quiet grotesque does everything, from page title to the 30px live speed; the hierarchy is carried by ink level and small weight steps rather than size jumps. Both faces are self-hosted (fontsource) so the app works offline.

### Hierarchy
- **Headline** (620, 22px, -0.015em): page titles inside content.
- **Title** (600, 15px, -0.005em): topbar title, section headings, empty-state headings.
- **Body** (420, 14px, 1.5): everything by default, tabular figures on globally. Subtitles cap at 70ch.
- **Body reading** (420, 14.5px, 1.65, max 75ch): model descriptions and chat answers rendered from markdown.
- **Control** (500, 13.5px): buttons, tabs, table cells and frame headers (frame headers at 560).
- **Label** (500 / 420, 12-12.5px, ink-3): fact-grid terms, table headers, legends, tags, sidebar captions. Sentence case, no tracking.
- **Figure** (560, tabular): 30px / -0.02em for the single live headline number (chat writing speed), 20px for the three-figure proposal readout, 17px for live device readouts. Units sit beside the figure in ink-3 at 12-13px.
- **Code** (Geist Mono, 12.5px): code blocks, install commands, pairing codes, file names, kbd.

### Named Rules
**The Proportional Figures Rule.** Numbers use Geist with tabular figures, never Geist Mono: mono figures read too wide in dense tables. Geist Mono is reserved for code, commands and file names.

**The Ink Not Size Rule.** Demote with ink-2 / ink-3 before shrinking. Labels are sentence case with no tracking; headings take only slight negative tracking, and positive tracking appears only on the mono pairing code.

## Layout

A fixed two-column shell: a 252px sidebar (brand row, six-item nav, the live device list with state dots and thin RAM bars, a footer with connection dot, version, language and theme) and a main column with a 52px topbar (breadcrumb, title, actions right-aligned) above a scrolling page. Content centers at max 1180px (1440px for wide dashboards) with 28px side padding and 64px bottom.

Pages compose with a two-column grid (main plus a right rail, 28px gap) that collapses to one column under 1100px; the chat view drops its conversation list under 1100px. Under 860px the sidebar becomes a horizontal icon bar (labels, device list and section captions hidden). Under 760px rows reflow to wrapping flex, panes stack, three-figure readouts stack, and secondary columns hide.

Rhythm: 32px between sections, 12px under section heads, 16px frame padding, 12px x 16px list-row padding, 14px row gaps. Density is listing-first: lists and tables in single frames, fact grids with shared hairlines, not grids of separate KPI cards.

## Elevation & Depth

Flat. Depth comes from tonal layers (panel below ground, card above it, raised above card, inset sunk into it) and 1px hairlines. Shadow exists only where something truly floats or is pressed.

### Shadow Vocabulary
- **Float** (`box-shadow: 0 12px 32px -12px rgb(0 0 0 / 0.6), 0 2px 6px -2px rgb(0 0 0 / 0.4)`; Daylight `0 12px 28px -14px rgb(20 20 30 / 0.22), 0 2px 6px -2px rgb(20 20 30 / 0.08)`): toasts only.
- **Pressed segment** (`box-shadow: 0 1px 2px rgb(0 0 0 / 0.12)`): the selected option of a segmented control.
- **Focus halo** (`box-shadow: 0 0 0 3px` accent-soft): focused fields.

### Named Rules
**The Hairline Rule.** Regions separate by a 1px hairline or a tonal step, never by a drop shadow.

## Shapes

Gently rounded and consistent: 8px for controls, nav items, fields, device marks and info/error blocks; 12px for frames, fact grids, empty states and toasts; 6px for segment buttons and skeletons; 4px for the memory strip, kbd and inline code; full pills only for tags. Borders are 1px; empty states use a dashed hairline-strong border. The offline state dot is a hollow 1.5px ring.

## Components

### Buttons
Quiet and compact.
- **Shape:** 8px radius, 32px tall (28px small, square icon variants 32 / 28px).
- **Default:** card fill, hairline-strong stroke, ink text, 13.5px / 500, lucide icon left with 7px gap.
- **Primary:** ink fill with ground text (an ink pill); hover drops to 90% opacity. One per view, in the topbar or at the end of a form.
- **Ghost:** transparent, ink-2 text; hover gains the hover wash and ink text. Danger ghost uses danger text only.
- **States:** hover raised, active raised-2, disabled 45% opacity; transitions 0.15s.

### Tags
- **Style:** 22px pill, 12px / 500. Neutral on raised / ink-2; status variants on the soft wash of ok, warn or danger with the solid color as text; accent variant for selection-related labels.

### Cards / Containers
- **Corner Style:** 12px.
- **Background:** card, 1px hairline border, no shadow.
- **Header:** 12px x 16px, 13.5px / 560, hairline beneath. **Body:** 16px.
- **Fact grid:** auto-fill columns (min 190px) or three equal, cells divided by shared hairlines; term in label style, value in body or figure style.

### Inputs / Fields
- **Style:** 34px, inset fill, hairline-strong stroke, 8px radius; selects carry a drawn chevron in ink-3. Search fields are 38px with a leading icon.
- **Focus:** border turns accent plus a 3px accent-soft halo. Global focus-visible elsewhere: 2px accent outline, 2px offset.

### Navigation
- **Sidebar items:** 34px, 8px radius, ink-2 with a 16px lucide icon; hover takes the hover wash; current page sits on raised with ink text. No accent bar.
- **Tabs:** 36px text tabs on a hairline; the selected tab gets ink text and a 2px ink underline.
- **Segmented control:** inset track with hairline border, 28px options; the pressed option is raised with the pressed-segment shadow.

### Lists and Tables
- **Rows:** 12px x 16px, hairline between rows, whole row clickable with the hover wash.
- **Tables:** 13.5px cells, 12.5px ink-3 headers, numeric columns right-aligned; selected row on accent-soft.

### State Dots
8px dots: working is accent with a pulsing accent-soft ring (1.6s), ready and done are ok, idle is ink-3, waiting is warn, error is danger, offline is a hollow ink-3 ring.

### Device Mark
A 30px (24px small) rounded square with the device family's lucide icon (Cpu, CircuitBoard, Laptop, Monitor, Smartphone, Server) in the device's identity hue over a 14% wash of the same hue.

### Memory Strip (signature)
The single language for "model meets device". A 12px track (6px fine in lists and the sidebar, 18px thick on the run panel) on m-libre, 4px radius. From the left: memory already used by the system as a -45deg hatch of m-systeme (3px stroke, 6px period); then weights, KV cache, compute buffer and engine overhead as solid segments, separated by a 1px card-colored inset seam; a 2px ink tick, overhanging the track by 3px top and bottom, marks the usable limit. Segment widths and the tick animate (0.45s, ease-out expo) whenever a setting changes, so the verdict updates in place. The legend below lists each part with its size in tabular figures, then "Utilisé par le système", "Limite utilisable" and total RAM right-aligned in ink-3. Past the limit the model parts turn danger. The fine list variant shows system hatch plus a single model segment (m-poids, warn when tight, danger when it does not fit); the live RAM bar is ink-2, warn above 80%, danger above 92%.

### Charts
SVG, axis lines and dashed gridlines in hairline, 11px ink-3 tabular labels. One series per device in its identity hue (2px line, 3px hollow points on card); live traces are 1.5px lines over a 22%-to-0 gradient fill. Estimate-versus-measure plots add a dashed ink-3 diagonal for "perfect".

## Do's and Don'ts

### Do:
- **Do** show every model-on-device pairing as the memory strip against that device's real RAM, with the system hatch and the "Limite utilisable" tick.
- **Do** set numbers in Geist with tabular figures; prefix estimates with "≈" and label measurements as measured.
- **Do** keep the primary action an ink pill, and keep the accent for selection, focus and live data.
- **Do** color a device's mark and series with its identity hue and nothing else with it.
- **Do** ship every string in French and English and check every surface in Midnight and Daylight.
- **Do** use lucide line icons at 14-16px, stroke 1.8.

### Don't:
- **Don't** use emojis anywhere, including labels, empty states and toasts.
- **Don't** set figures in Geist Mono; mono is for code, commands and file names only.
- **Don't** turn anything red before a real threshold is crossed (swap > 64 MB, temperature >= 80 °C, RAM > 92 %, over the usable limit, or an actual error).
- **Don't** reuse device identity hues for models, categories or decoration.
- **Don't** build grids of same-size KPI cards; group figures in one frame with shared hairlines.
- **Don't** separate regions with drop shadows; shadows are for toasts, the pressed segment and the focus halo.
