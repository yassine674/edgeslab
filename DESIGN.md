---
name: EdgesLab
description: An instrument for running and measuring local LLMs on edge devices, dressed in the Windows 11 Fluent language (Mica, acrylic, accent bar), where every model meets the real RAM of a device.
colors:
  mica: "#1d1f24"
  mica-tint-1: "rgb(64 104 178 / 0.34)"
  mica-tint-2: "rgb(118 82 170 / 0.2)"
  card: "rgb(255 255 255 / 0.052)"
  card-hover: "rgb(255 255 255 / 0.078)"
  raised: "rgb(255 255 255 / 0.064)"
  raised-2: "rgb(255 255 255 / 0.092)"
  inset: "rgb(255 255 255 / 0.058)"
  inset-focus: "#1c1d21"
  hairline: "rgb(255 255 255 / 0.072)"
  hairline-strong: "rgb(255 255 255 / 0.1)"
  stroke-bottom: "rgb(255 255 255 / 0.52)"
  ink: "#ffffff"
  ink-2: "rgb(255 255 255 / 0.78)"
  ink-3: "rgb(255 255 255 / 0.6)"
  accent: "#60cdff"
  accent-hover: "#5bbde9"
  accent-ink: "#001a28"
  ok: "#6ccb5f"
  warn: "#fce100"
  danger: "#ff99a4"
  acrylic: "rgb(40 42 48 / 0.82)"
  smoke: "rgb(0 0 0 / 0.42)"
  m-poids: "#60cdff"
  m-kv: "#c2a0ff"
  m-calcul: "#4fd1c5"
  m-moteur: "#8b8d94"
  nav-1: "#60cdff"
  nav-2: "#c2a0ff"
  nav-3: "#4fd1c5"
  nav-4: "#6ccb5f"
  nav-5: "#ffb454"
  nav-6: "#ff8a9c"
  mica-light: "#eef0f4"
  card-light: "rgb(255 255 255 / 0.7)"
  hairline-light: "rgb(0 0 0 / 0.062)"
  ink-light: "#1a1a1a"
  ink-2-light: "rgb(0 0 0 / 0.66)"
  ink-3-light: "rgb(0 0 0 / 0.58)"
  accent-light: "#005fb8"
  accent-ink-light: "#ffffff"
  acrylic-light: "rgb(252 252 252 / 0.85)"
typography:
  page-title:
    fontFamily: "Geist Variable, system-ui, Segoe UI, sans-serif"
    fontSize: "28px"
    fontWeight: 600
    lineHeight: 1.25
    letterSpacing: "-0.01em"
  dialog-title:
    fontFamily: "Geist Variable, system-ui, Segoe UI, sans-serif"
    fontSize: "20px"
    fontWeight: 600
    lineHeight: 1.3
  body-strong:
    fontFamily: "Geist Variable, system-ui, Segoe UI, sans-serif"
    fontSize: "14px"
    fontWeight: 600
    lineHeight: 1.5
  body:
    fontFamily: "Geist Variable, system-ui, Segoe UI, sans-serif"
    fontSize: "14px"
    fontWeight: 420
    lineHeight: 1.5
    fontFeature: "\"tnum\""
  caption:
    fontFamily: "Geist Variable, system-ui, Segoe UI, sans-serif"
    fontSize: "12px"
    fontWeight: 450
    lineHeight: 1.45
  code:
    fontFamily: "Geist Mono Variable, ui-monospace, monospace"
    fontSize: "12.5px"
    fontWeight: 420
    lineHeight: 1.5
rounded:
  control: "4px"
  overlay: "8px"
  pill: "999px"
spacing:
  row-gap: "3px"
  control-gap: "8px"
  group: "12px"
  section: "32px"
  page-gutter: "40px"
components:
  button:
    backgroundColor: "{colors.raised}"
    textColor: "{colors.ink}"
    rounded: "{rounded.control}"
    height: "32px"
    padding: "0 12px"
  button-accent:
    backgroundColor: "{colors.accent}"
    textColor: "{colors.accent-ink}"
    rounded: "{rounded.control}"
    height: "32px"
  field:
    backgroundColor: "{colors.inset}"
    rounded: "{rounded.control}"
    height: "34px"
    borderBottom: "{colors.stroke-bottom}, accent when focused"
  setting-row:
    backgroundColor: "{colors.card}"
    rounded: "{rounded.overlay}"
    minHeight: "52px"
  nav-item:
    rounded: "{rounded.control}"
    height: "38px"
    activeIndicator: "3px x 16px accent bar on the left"
  dialog:
    backgroundColor: "{colors.acrylic}"
    backdrop: "blur(60px) saturate(1.6)"
    rounded: "{rounded.overlay}"
    width: "760px max"
---

# Design System: EdgesLab

## Overview

The user pinned the look on 2026-11-30 with two screenshots of the Windows 11 Settings app
("l'effet glass moderne de Windows 11"), alongside the earlier T3 Code / Grok / OpenMausBot
family. EdgesLab now speaks Fluent: a tinted **Mica** backdrop that everything sits on, a
navigation pane with no frame, translucent **setting rows** separated by 3 px, one **accent**
(Windows blue), and **acrylic** glass for windows that interrupt (add a device, toasts).
It stays an Operate surface: dense, honest numbers, every automatic value editable. The
signature is unchanged: the memory strip, one bar per model-on-device against the real RAM.

## Colors

- **Mica** (body background): base `mica` plus two soft radial tints (blue top-left, violet
  top-right), fixed. Never a flat grey; never a loud gradient.
- **Layers**: `card` for rows and panels, `raised` for controls, `raised-2` for hover/selected,
  `inset` for fields. All translucent white (dark) or translucent white over light mica (light).
- **Ink**: three levels (`ink`, `ink-2`, `ink-3`), all ≥ 4.5:1 on mica.
- **Accent** (`#60cdff` dark, `#005fb8` light): selection bar, focus underline, accent button,
  live data, current step. Nothing decorative.
- **Navigation icons** take the six `nav-*` hues, one per section, like Windows 11 Settings.
- **Device identity** hues (`id-*`) stay reserved to device marks and their chart series.

## Typography

Geist Variable (self-hosted) stands in for Segoe UI Variable, which cannot be shipped.
Page titles 28/600 directly on mica (no title bar). Dialog titles 20/600. Body 14, captions 12.
Numbers use tabular figures. Geist Mono only for commands, file names and fingerprints.

## Elevation & Depth

Depth comes from translucency and strokes, not shadows: rows and panels are flat layers with a
hairline. Only overlays cast shadows: dialogs `0 32px 64px` + `0 2px 21px`, toasts and flyouts
`0 8px 16px`. Windows open with a 280 ms decelerate (scale 1.05 to 1, fade).

## Shapes

4 px for controls (buttons, fields, nav items), 8 px for overlays and cards (rows, dialogs).
Pills only for tags and state chips.

## Components

- **Navigation**: items 38 px, colored icon, active = `raised` fill + 3×16 px accent bar on the
  left (also on the selected device in the side list). On phones the bar sits under the icon.
- **Buttons**: standard = `raised` with a slightly darker bottom stroke; accent = the one
  primary action per screen or dialog; ghost for tertiary.
- **Fields**: `inset` fill, bottom stroke, accent underline and solid fill when focused.
- **Setting rows**: `.cadre.liste` renders each `.ligne` as its own 8 px row-card, 3 px apart.
- **Segmented control and tabs**: selected item carries a 14–16 px accent pill underneath.
- **Dialog (ContentDialog)**: smoke backdrop, acrylic panel, header with title and a 4-step
  stepper (number, name, filling accent track; done steps show a check), scrolling body,
  footer band with Back on the left and the accent action on the right. On phones it becomes
  a bottom sheet. Escape closes; a running installation continues in the background.
- **InfoBar / error**: soft tint with a 1 px tinted stroke, 8 px radius.
- **Memory strip**: unchanged signature; segments separated by a mica hairline.

## Do's and Don'ts

Do: keep everything on the mica; one accent action per screen; show estimated values with "≈";
keep the stepper for multi-step tasks.

Don't: no emojis; no colored side borders on cards; no glass on ordinary rows (acrylic is for
overlays only); no second accent; no flat grey admin cards.
