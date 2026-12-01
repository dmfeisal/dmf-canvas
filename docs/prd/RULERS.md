---
title: "Rulers"
status: proposed
owner: product
last_reviewed: 2026-12-01
source_of_truth: true
related:
  - NAVIGATION.md
  - EDITING-PRECISION.md
  - ../API.md
  - ../CANVAS-PACKAGE-BOUNDARY.md
  - ../INSPECTOR.md
---

# Rulers

Proposed optional rulers along the top and left edges of a Canvas host. They show a scale in **screen pixels**, so a reader can judge distances on screen at any zoom. The proposal is not on the [roadmap](../product/PRODUCT-ROADMAP.md) yet; this page records the proposal for approval before code.

## Decisions

- **Units: screen pixels.** Ticks are labelled in CSS pixels, measured from the host's top-left edge. Zooming changes what a tick is worth in world units, but the ruler still shows screen distance, so a reader can judge what they see. World units are not shown on the rulers, because the inspector already reports world units on camera hosts, and two scales on one screen would confuse readers.
- **Opt-in, host-mounted.** Rulers are off by default. A host mounts them with its own control, and they live outside core, so importing the core package never draws them.
- **Not saved.** Rulers state (on or off, tick density) is host view state. It never enters board files, clipboard transfers, drafts or portable documents.
- **Works with or without the camera.** On a camera host the ticks follow pan and zoom. On a bounded host the ticks run from the host's own edges and stay fixed.

## Behaviour

- **Edges:** one horizontal ruler along the top and one vertical ruler along the left. Each is a fixed-size strip that sits over the host edge and does not reflow the canvas.
- **Ticks:** major ticks at round steps (for example 10, 50, 100, 500 px) chosen from the current zoom so labels never overlap. Minor ticks sit between majors.
- **Pointer:** the rulers are read-only. They never start a drag, create an object or change the camera. Pointer events pass through to the canvas.
- **Camera changes:** the ticks update on every camera change, using the same screen-to-world mapping as [navigation](NAVIGATION.md). They are redrawn at most once per frame.
- **Resize:** the rulers follow the host's size, and a resize redraws them.

## Access and layout

- No fixed minimum size for the strips or their labels. Size comes from font and padding, as the [package rules](../CANVAS-PACKAGE-BOUNDARY.md) require.
- Labels are text, not canvas content, and are announced as a decorative element (`aria-hidden`) because the canvas already has the same information through the inspector.
- Works in RTL: the vertical ruler stays on the host's left, and the horizontal ruler's origin stays at the host's top-left, matching the canvas.
- No dark-mode hard-coding: tick and label colours read the `--dmf-color-*` tokens with the fallbacks in [AGENTS.md](../../AGENTS.md), so hosts without dmf-ui still render correctly.

## Package shape

Rulers ship as a new entrypoint, `dmf-canvas/rulers`, with a `createCanvasRulers(host, {canvas, camera})` factory in the same style as `dmf-canvas/export`. Adding an entrypoint needs, in the same change: `package.json` `exports` and `files`, a `.d.ts`, the [API](../API.md) entry, type tests, and a package-boundary check that importing it mounts nothing.

## Open questions

1. **Origin on a bounded host:** start at the host's top-left (proposed) or at the document origin?
2. **Tick density:** fixed steps (proposed), or chosen by the host?
3. **Shipping:** a prerelease such as `0.8.0-alpha.1`, since it is a new entrypoint and not part of the 0.7.x line.

## Delivery

1. Approve this proposal.
2. Build `dmf-canvas/rulers` with a browser suite covering: ticks at several zoom levels, pass-through pointer events, the camera-off case, RTL, and the no-mount import check.
3. Wire the configurator and custom host behind a View toggle.
4. Update the package files, types, API docs, changelog and compatibility note (no format change).
