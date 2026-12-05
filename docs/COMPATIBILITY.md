# Compatibility baseline: 0.1.0

Native ESM, explicit CSS and browser DOM objects are required. The runtime has no framework dependency or build step. Node 22/24 are the configured CI validation matrix, not browser runtimes. Import-only and declaration consumers are checked without mounting DOM UI.

Local interactive coverage uses Ego Lite/Chromium. Native Popover, ResizeObserver, pointer events and modern DOM APIs are required by optional controllers and example hosts. Other browser engines, real touch hardware and cross-origin iframes are not certified. Clipboard permission may require native-copy fallback. No universal minimum browser version is claimed.

HTML, Astro, React and Vue recipes install packed archives. Existing checks cover Astro ClientRouter cleanup, React development Strict Mode replay, framework unmounts, mobile RTL and repeated disposal. Generated configurator integrations are built and checked separately. This does not promise arbitrary SSR, hydration, HMR, router or host-CSS compatibility. Factories run only after a connected DOM host exists.

The standalone baseline includes bounded Text/Sticky Note/Drawing/Image objects, selection and transforms, locks/groups/arrangement/layers, history, page-local clipboard, local board files, Pencil, themes, permissions and optional drafts. It excludes camera controls, general shapes, Highlighter, Eraser, PNG export and production-owner migration. Production portfolio/Guestbook storage contracts remain separate.

The package stays private. Source licensing and public distribution decisions remain unresolved; bundled Lucide notices remain required. A local archive or Git tag is not registry publication or a public compatibility promise.

Unreleased inspector work uses native Popover and the existing owners' untransformed-host coordinates. It does not establish camera, CSS-transformed-ancestor, iframe or additional browser-engine support. The configurator's generated files must be paired with the corresponding unreleased package source until a new version is released.

## Camera (0.5.0-alpha.1, experimental)

The opt-in camera changes no data format. Its position and zoom are host view state: they are never written to board, clipboard, draft or portable files, never enter history and never trigger change events. Hosts without `camera` behave exactly as in 0.4.0. On camera hosts, objects live in world coordinates inside the host-marked world element and are not clamped to the host, so a board saved from a camera host can hold positions outside the host's visible area, always within the ±100,000 layout and translation range readers accept; opening it on a bounded host clamps them as before. On camera hosts, the inspector reports world units.

## Rulers (0.8.0-alpha.1, experimental)

The opt-in `dmf-canvas/rulers` entrypoint changes no data format. Rulers are host view state: they are never written to board, clipboard, draft or portable files, never enter history and never trigger change events. Core adds only read-only `getGuides()` and `subscribeGuides()`, so hosts without the entrypoint behave exactly as in 0.7.1. The rulers' ticks are in screen pixels, so they do not follow zoom or pan in this version.

## Portable documents (version 4, experimental)

Portable documents (`dmf-canvas-portable`, experimental and not in a released archive) use **version 4** when a record carries schema 5 styling; version 1 is the base, 2 adds Highlighter strokes and 3 adds shapes. Writers choose the lowest version the content needs, so plain documents are written exactly as before. Readers accept versions 1–4 and refuse a lower claimed version that carries styling, rather than dropping it. Node IDs are random (`node-` plus 32 hex characters); migrated schema 1–4 files get `legacy-s<version>-<index>` IDs. Board loading refuses styling in a version 4 board. See the [portable identity RFC](architecture/PORTABLE-IDENTITY-RFC.md).

## Text ink, line height and letter spacing (schema 5)

0.7.0-alpha.1 adds three Text properties to the typography record: `ink` (`primary`, `blue` or `red`, the Pencil inks), `lineHeight` (`normal` or 0.8–3) and `letterSpacing` (−0.08 to 0.3, in em). Board, clipboard and draft writers use schema 5 only when a record sets one of them; records that keep the defaults are written exactly as before. Readers accept boards and clipboard transfers at versions 1–5, and older readers reject version 5 rather than dropping the styling. Records saved before this release load with the defaults. Sticky notes may also use sixteen paper keys (`red` to `magenta`, as well as the original `yellow`, `blue` and `pink`); a note with a new key is written as schema 5, and older readers reject it.

## Shapes (schema 4)

Board files and clipboard transfers that contain a shape use **schema 4**; portable documents use **version 3**. Content without shapes is written exactly as before (schema 1–3, portable 1–2). Readers accept schemas 1–4 and portable versions 1–3, and reject a lower version that claims a shape. Draft envelopes stay version 1 and carry the board's own schema.

Older readers (0.3.0-alpha.2 and earlier) reject schema 4 and portable version 3 instead of dropping shapes. Shape records persist only semantic `shape`, `ink`, `strokeWidth`, `fill`, `corners` (rectangles) and two box-local `points` (lines and arrows), plus the resized box as `state.width` and `state.height` in pixels; only shapes may carry `state.height`. `state.style` mirrors the record's `ink`, `strokeWidth`, `fill` and `corners` so Open can restore the style of authored shapes; it must match the record when present and is filled in when absent.

## Highlighter (schema 3)

Board files and clipboard transfers that contain a Highlighter stroke use **schema 3**; otherwise saving keeps schema 1 or 2 exactly as before. Portable documents use **version 2** only when they contain a highlight. Readers accept schemas 1–3 and portable versions 1–2. A schema 1 or 2 board or transfer, or a version 1 portable document, that claims a highlight is rejected. Draft envelopes stay version 1 and carry the board's own schema.

Older readers (0.2.0 and earlier 0.3.0-alpha.1 builds) reject schema 3 boards and transfers instead of drawing highlights as solid Pencil ink. Highlight records persist only semantic `tool`, `ink` and `strokeWidth` keys. An explicit `tool:'pencil'` is accepted and normalized away, so Pencil records are unchanged.
