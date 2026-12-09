---
title: "Rulers"
status: accepted
owner: product
last_reviewed: 2026-12-05
source_of_truth: true
related:
  - NAVIGATION.md
  - EDITING-PRECISION.md
  - ../API.md
  - ../CANVAS-PACKAGE-BOUNDARY.md
  - ../INSPECTOR.md
---

# Rulers

Optional rulers along the top and left edges of a Canvas host. They show a scale in **screen pixels**, so a reader can judge distances on screen at any zoom. Accepted 5 December 2026 and shipped as a prerelease, `0.8.0-alpha.1`, in [PR #52](https://github.com/dmfeisal/dmf-canvas/pull/52). The delivery status below lists what is still open.

## Decisions

- **Units: screen pixels.** Ticks are labelled in CSS pixels, measured from the host's top-left edge. Zooming changes what a tick is worth in world units, but the ruler still shows screen distance, so a reader can judge what they see. World units are not shown on the rulers, because the inspector already reports world units on camera hosts, and two scales on one screen would confuse readers.
- **Opt-in, host-mounted.** Rulers are off by default. A host mounts them with its own control, and they live outside core, so importing the core package never draws them.
- **Not saved.** Rulers state (on or off, tick density) is host view state. It never enters board files, clipboard transfers, drafts or portable documents.
- **Works with or without the camera.** On a camera host the ticks follow pan and zoom. On a bounded host the ticks run from the host's own edges and stay fixed.

## Behaviour

- **Edges:** one horizontal ruler along the top and one vertical ruler along the left. Each is a fixed-size strip that sits over the host edge and does not reflow the canvas.
- **Ticks:** major ticks at round steps (for example 10, 50, 100, 500 px) chosen from the current zoom so labels never overlap. Minor ticks sit between majors.
- **Pointer:** only the two strips take pointers. A drag from the top ruler draws a red horizontal guide, and a drag from the left ruler draws a red vertical one. Dragging a guide moves it, and dropping it back over its ruler removes it. Everywhere else, pointer events pass through to the canvas. Rulers never create an object or change the camera. (Changed in 0.8.0-alpha.2; see decision 6.)
- **Camera changes:** the ticks update on every camera change, using the same screen-to-world mapping as [navigation](NAVIGATION.md). They are redrawn at most once per frame.
- **Resize:** the rulers follow the host's size, and a resize redraws them.

## Access and layout

- No fixed minimum size for the strips or their labels. Size comes from font and padding, as the [package rules](../CANVAS-PACKAGE-BOUNDARY.md) require.
- Labels are text, not canvas content, and are announced as a decorative element (`aria-hidden`) because the canvas already has the same information through the inspector.
- Works in RTL: the vertical ruler stays on the host's left, and the horizontal ruler's origin stays at the host's top-left, matching the canvas.
- No dark-mode hard-coding: tick and label colours read the `--dmf-color-*` tokens with the fallbacks in [AGENTS.md](../../AGENTS.md), so hosts without dmf-ui still render correctly.

## Package shape

Rulers ship as a new entrypoint, `dmf-canvas/rulers`, with a `createCanvasRulers(host, {canvas})` factory in the same style as `dmf-canvas/export`. The factory takes no `camera` option in 0.8.0-alpha.1. Core exposes read-only `getGuides()` and `subscribeGuides()` for the selection span and snap lines, and draws nothing itself. Adding an entrypoint needs, in the same change: `package.json` `exports` and `files`, a `.d.ts`, the [API](../API.md) entry, type tests, and a package-boundary check that importing it mounts nothing.

## Decisions (accepted 5 December 2026)

1. **Origin on a bounded host: host top-left. Accepted.** Matches the canvas.
2. **Tick density: fixed steps. Accepted for 0.8.0-alpha.1.** Labels every 100 px in screen pixels, with fixed minor and major ticks. No host-chosen density yet.
3. **Shipping: prerelease `0.8.0-alpha.1`. Accepted.**
4. **Added beyond this PRD: selection span and snap marks.** Shipped through `getGuides()`/`subscribeGuides()`. They are read-only and never saved.
5. **Ticks that follow zoom and pan: decided in 8.** The `camera` option is still omitted.
6. **Guides from the rulers (0.8.0-alpha.2).** Dragging out of a ruler draws a red guide line, and objects snap to it during pointer drags when align snapping is on. Guides are host-local screen pixels, so they stay put while the camera moves, matching the rulers' screen-pixel units. They are visit-local and never saved. This changes the earlier "read-only, pointer-through" decision: the strips now take pointers, so a 20px band along the top and left edges no longer reaches the canvas. Keyboard creation and movement of guides are not part of this version (decision 7 adds them).
7. **Keyboard guides (0.8.0-alpha.3).**
8. **Ticks follow the camera (0.8.0-alpha.4).** On a camera host each label reads the screen-pixel distance from the world origin, so 0 moves with pan and zoom. Labels stay 100px apart on screen at every zoom, so the spacing does not depend on zoom and the zoom-based step sizes in the behaviour section are not used. Hosts without a camera keep labels from the host's top-left. Guides remain host-local screen positions and do not follow the camera. Resolved the follow-up in decision 5 for ticks. The rulers are no longer hidden from assistive technology. Each strip is a named button that adds a guide at the middle of the host on Enter or Space. A focused guide is a separator that moves 1px per arrow key (10px with Shift) and is removed with Delete or Backspace, which returns focus to its ruler. Guide keys stop at the rulers, so they never nudge objects or trigger canvas shortcuts. Labels, the selection span and snap marks stay decorative (`aria-hidden`). This changes the earlier `aria-hidden` decision for the rulers container.

## Delivery

1. **Done:** approval, as recorded in the decisions above.
2. **Partly done:** `dmf-canvas/rulers` has unit and type tests, including the no-mount import check and host validation. The browser suite (`npm run test:rulers:browser`, 8 checks on `tests/fixtures/rulers.html`) covers mounting and labels, pass-through pointers, the selection span, snap marks during a real drag, camera off and on, RTL, the no-mount import and destroy. It does not check ticks at several zoom levels, because ticks do not follow zoom in this version.
3. **Done:** the configurator has a per-preview Rulers (View) checkbox, and the shared custom host has one per consumer. The Astro, React and Vue examples import `dmf-canvas/rulers.css`.
4. **Done:** package files, types, API docs, changelog and the compatibility note (no format change, in `docs/COMPATIBILITY.md`) are updated.
