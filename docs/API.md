# Private 0.2.0 API contract

The package export map and installed TypeScript declarations define supported names and payloads. Deep imports under `js/`, example helper properties and portfolio globals are implementation details, not supported consumer APIs. This is an initial development contract; it is not a stable 1.0 promise.

## Entry points

| Import | Responsibility |
| --- | --- |
| `dmf-canvas` | `createCanvas`, `resolveSettings`, `canvasToolNames`, instance and owner types |
| `dmf-canvas/owners` | Text, Sticky Note, Drawing, Image and Shape owners; document adapter |
| `dmf-canvas/pencil` | Optional scoped Pencil input controller |
| `dmf-canvas/clipboard` | Explicitly shared page-local object clipboard |
| `dmf-canvas/toolbar` | Optional action toolbar |
| `dmf-canvas/export` | Optional PNG export with a host renderer (0.7.0-alpha.2) |
| `dmf-canvas/theme` | Scoped System/Light/Dark/Inherit theme adapter |
| `dmf-canvas/drafts` | Optional host-injected local draft storage |
| `dmf-canvas/images` | Raster validation, dimensions and encoding helpers |
| `dmf-canvas/canvas.css` | Object, selection, handles and cursor styles |
| `dmf-canvas/toolbar.css` | Optional toolbar styles |

## Instance lifecycle

Call `createCanvas(host, options)` with a connected, positioned and sized HTML surface. One live instance owns one surface. Inject document and clipboard adapters explicitly; core does not mount a toolbar, access storage or upload content. Importing entry points does not require a DOM; calling DOM factories does.

Register each element with an explicit owner. `register` returns a disposer; owners implement bounded capture/restore/dispose and optional movement, transform, editing, serialization, presence, paper color or image description capabilities. Capabilities determine command availability. Created-object presence and retained history are instance-scoped. See the installed `CanvasOwner` declaration and owner-adapter guide for exact signatures.

`getState()` returns a read-only snapshot. `subscribe()` has no initial callback: render once yourself. `subscribeChanges()` delivers ordered completed-change notifications after the current stack, with no initial event. Retain and call unsubscribe functions. `markSaved(revision)` acknowledges only the revision persisted by the host.

`configure(patch)` changes read-only/tool policy and snapping while preserving omitted values.

## Rulers and guide state (0.8.0-alpha.4, experimental)

`setGuideLines({x, y})` sets visit-local guide lines that pointer drags snap objects to, in host-local screen pixels: `x` lines are vertical, `y` lines horizontal. Each axis takes up to 50 finite numbers within ±100,000, and a bad value throws a `TypeError` or `RangeError`. Snapping to a guide needs `snapping.align`, and lines are never saved, in history or in drafts. It returns `{ok, reason}`, and `{ok: false, reason: 'destroyed'}` after `destroy()`.

`getGuides()` returns the current, frozen `{selection, snap}` state in host-local screen pixels: `selection` is the selected objects' box as `{left, top, right, bottom}` or `null` (null when nothing is selected, editing or creating), and `snap` holds the `{x, y}` lines a pointer drag currently snaps to, each a number or `null`. `subscribeGuides(listener)` calls `listener(guides)` on each change and returns an unsubscribe function; it throws a `TypeError` for a non-function. Guide state is read-only.

`dmf-canvas/rulers` (`rulers.js`, `rulers.css` at `dmf-canvas/rulers.css`) exports `createCanvasRulers(host, {canvas})`:

- `host` must be a connected `HTMLElement` that is positioned (for example `position: relative`). The rulers mount inside it. Only their two strips take pointers; the rest of the host passes them through to the canvas.
- `canvas` must provide `getGuides`, `subscribeGuides` and `setGuideLines`; otherwise the factory throws a `TypeError`.
- The rulers use screen pixels. On a camera host the labels count screen pixels from the world origin, so 0 moves with pan and zoom; labels stay 100px apart on screen at every zoom. Hosts without a camera label from the host's top-left (0, 100, 200 ...). The rulers read `getCamera()` and re-measure on the canvas's general `subscribe` notifications; `canvas.getCamera()` is new in 0.8.0-alpha.4 and is cheap, unlike `getState()`.
- Dragging out of the top ruler draws a horizontal guide, and dragging out of the left ruler draws a vertical one. The guide is red (`--canvas-rulers-guide`, default `#d92d20`). Dragging a guide moves it, and dropping it back over its ruler removes it. Guides are passed to `setGuideLines`, so objects snap to them. They are visit-local and never saved. Keyboard users focus a ruler strip (a named button) and press Enter or Space to add a guide at the middle of the host. Arrow keys move the focused guide 1px (Shift for 10px) along its axis, and Delete or Backspace removes it and returns focus to its ruler. Guide keys stop at the rulers, so they never nudge objects.
- It returns a frozen `{clearGuides(), destroy()}`. `clearGuides()` removes every guide and tells the canvas. Calling `destroy()` more than once is safe, and it removes the guides too. Importing the module mounts nothing. `snapping: {align, grid}` (0.4.0-alpha.1; default `{align: true, grid: false}`, also accepted by `createCanvas`) snaps pointer drags of a selection: `align` within 6px of other objects' left, centre and right (and top, middle and bottom) edges, up to 80 peers, and `grid`, when nothing aligns, to the 24px background dots. Alt/Option held during a drag bypasses it. Shift pressed after a pointer drag starts locks movement to the dominant axis once it has moved 4px from where Shift took effect, anchored at the last applied position; snapping then applies only along that axis, the other axis's guide hides, the canvas status announces the lock, and releasing Shift returns to free movement. Shift held at pointer-down still toggles selection. Alt/Option held before a mouse or pen drag starts (not on a handle) duplicates the selection in place once the pointer moves 4px and drags the copies; it needs what `execute('duplicate')` needs, keeps snapping on for the copy, and records creation and placement as one presence Undo step (Undo removes the copies and reselects the originals, Redo returns them where they were dropped). An Alt-click without movement, Escape or pointer cancellation leaves no copy and no history; touch is ignored. With the canvas, an object or a handle focused, `]` selects and focuses the next object and `[` the previous one in reading (DOM) order, like Tab; a group is one stop, nothing selected starts at the first (`]`) or last (`[`) object, both wrap at the ends, and the canvas status announces the position (for example "Rectangle 2 of 5 selected"). Native fields and text editing keep the keys; modified and repeated keys are ignored. `labels` (default `true`, on `createCanvas` and `configure()`, in `getState().settings`) shows the selection's name above its top-left (the owner's `name`, or "N objects") and its width × height below its centre: one object's own scaled size, or several objects' combined visible bounds. Labels follow moves, resizes and rotation, stay inside the host (flipping inside the selection near an edge), hide during text editing and creation, are pointer-inert and `aria-hidden` (`.canvas-instance-label`), and are measured at most once per animation frame, never inside a pointer-move handler. Keyboard nudges, resize and rotate never snap, and a snap that would leave the containment area is skipped. `getState().settings.snapping` reports it; it never enters saved data. While a snapping drag runs, core shows a vertical and a horizontal guide on the line each axis snapped to, and pink gap guides labelling the nearest non-overlapping distance (screen pixels, to a tenth, up to 1000px) to a peer that shares the other axis. Guides are reused, pointer-inert, `aria-hidden` overlays inside the host (`.canvas-instance-guide`, `.canvas-instance-gap`), hidden on drop, Alt and cancellation, and removed by `destroy()`. Policy guards interactions and commands, not merely visible controls. `select`, `selectMany`, `setMultiple` and `focus` return booleans; provisional `beginCreation` may return null. `execute` and other declared command-result methods return `{ok, reason}`; consumers must inspect the result rather than assume success. Invalid schemas and mounting/registration misuse may throw; do not treat every method as a result-only API.

Commands cover movement, editing, selection, locks, grouping, arrangement, layer order, copy/paste, duplicate/delete, history, paper colors, image descriptions, containment, cancellation and, on camera hosts, the camera. Use the installed `CanvasInstance` overloads for command names and payloads. Export commands remain outside this baseline.

`saveDocument()` returns a bounded board document; `loadDocument(unknown)` validates before applying it. Styled records and font sizes over 200px require board/clipboard schema 2. Otherwise saves/transfers remain schema 1; both are readable, and schema 1 rejects typography. Draft envelopes remain version 1. Clipboard sharing is opt-in within a page, not OS clipboard or cross-origin messaging. See `TEXT-FORMATTING.md` for migration details.

Dispose optional draft/Pencil subscriptions before destroying the canvas, then dispose visual adapters. `destroy()` is idempotent and releases instance state; hosts still own their listeners, observers, pending frames, file reads, object URLs and framework lifecycle. Host resize handlers cancel active gestures then contain objects. Native fields and editing retain their own keyboard behavior. Use the tested framework recipes for lifecycle examples.

## Text typography (0.7.0-alpha.1)

`getTextStyle()` reports `ink` (`primary`, `blue` or `red`), `lineHeight` (`normal` or 0.8–3) and `letterSpacing` (em, −0.08 to 0.3) alongside font, size, weight, alignment and wrapping. Change them with `execute('text-style', {field, value})`, for example `{field: 'ink', value: 'blue'}`, `{field: 'lineHeight', value: 1.5}` or `{field: 'letterSpacing', value: 0.1}`. Values are validated and refused when out of range, and a change is one Undo step. Boards that set any of the three use schema 5; see [compatibility](COMPATIBILITY.md).

## PNG export (0.7.0-alpha.2)

`createCanvasExport(canvas, {host, render})` from `dmf-canvas/export` exports the selection (`scope: 'selection'`) or the visible host (`scope: 'visible'`) as a PNG, through a renderer the host supplies. The package has no runtime dependencies, so it never rasterises content itself and never downloads anything.

- `exportPng({scope, scale, signal})` resolves to `{blob, width, height, scale, reduced}`. `scale` defaults to 1 and is capped at 2. Output is at most 4096px per side and 12 megapixels; a larger request reduces the scale and reports `reduced: true`.
- `render({elements, bounds, width, height, scale, signal})` returns a `image/png` Blob of the requested size. A different type is refused.
- Limits: 1200 objects and 64 images per export, and a 25 second timeout. A cancelled, timed-out or destroyed export rejects with `AbortError`. One export runs at a time, and a second request rejects with "already running".
- Read-only canvases can export. An empty selection, with `scope: 'selection'`, is refused.
- `planExport({width, height, scale})` is exported for hosts that want the same plan up front.

## Camera (0.5.0-alpha.1, experimental)

Phase 2 of dmf-web parity ([navigation](prd/NAVIGATION.md)) adds an opt-in camera. Hosts without one are unchanged.

- **Turning it on:** pass `camera: {world}` to `createCanvas`, where `world` is a direct child of the host that covers it (for example `position:absolute; inset:0`). Register objects that are children of `world`, and pass `world` as the host to owner factories such as `createTextOwner`, `createStickyNote` and `createShape`. Optional `minScale` (default 0.2, 0.05–1) and `maxScale` (default 4, 1–8) bound explicit zoom. `getState().settings.camera` reports the limits, or `false`. `configure({camera: {minScale, maxScale}})` changes the limits later; the world, and whether there is a camera, are fixed at creation.
- **State:** `getState().camera` is `{x, y, scale}`, where `x`/`y` is the world point at the world element's top-left, or `null` without a camera. The camera is one CSS transform on the world element. It never enters board, clipboard or draft data, history or `subscribeChanges()`; `subscribe()` listeners see it change.
- **Commands** (allowed read-only and while editing, `busy` during a gesture):
  - `execute('camera', {x?, y?, scale?})` sets it, with the scale clamped to the limits.
  - `execute('zoom', {by} | {to}, around?)` multiplies or sets the zoom, keeping the host-local screen point `around` (default: the centre) in place.
  - `execute('fit')` (Fit all, never past 100%) and `execute('zoom-to-selection')` (never past `maxScale`) centre the objects with 32px of room, going below `minScale` only when they would not fit otherwise. `fit` returns `empty` with no objects.
  - Zoom changes announce "Zoom N%" in the canvas status.
- **Behaviour at any zoom:**
  - Pointer drags keep objects under the pointer.
  - Keyboard nudges move 1 or 10 screen pixels.
  - The snap distance stays 6 screen pixels, and grid snapping uses the 24px world lattice.
  - Transform handles stay 24 screen pixels.
  - The host's dotted background follows the camera (inline `background-size` and `background-position`, restored on `destroy()`).
- **Unbounded world:** on camera hosts, dragging, transforms, Duplicate and paste never clamp objects to the host, and `contain` leaves them where they are. Duplicate offsets copies by 24 world units. The world stops at ±100,000 world units, the range board files accept. The camera keeps the visible centre inside it, owners keep their position inside it (drags stop at the edge), and new objects, pastes and drawings are placed inside it, so a camera host can always be saved.
- **Owners:** built-in owners keep world units in their state and convert the screen-pixel deltas core gives them. Custom owners inside a camera world must do the same: movement limits and deltas stay in screen pixels. Owners may implement `cameraChanged()`, which core calls after each zoom change (style writes only); built-in owners use it to keep handle spacing and small-box handle hiding right at the drawn size. Text editing anchors are kept in world coordinates, so panning or zooming while editing never moves the text.
- **Inspector:** on camera hosts, `getInspector()` and `execute('inspect')` use world units, and the Selection inspector panel says so. Any pan or zoom closes the panel.
- **New objects and paste:** `createStickyNote` and `createImageObject` (without a layout) place new objects at the centre of what the host shows, in world units. Paste centres the copies there and keeps their arrangement. The camera does not move. Owner factories read the camera from the world's inline `--canvas-instance-camera-x`, `-y` and `-scale` properties.
- **Drawing:** Pencil, Highlighter, Eraser and Shapes map pointer input into the world. They sample at least 0.5 world units apart, draw the preview inside the world, commit world coordinates with no containment, and cancel an unfinished stroke, shape or erase when the camera changes. `createDrawing` accepts world points in any direction on a camera world.
- **Hand and input** (mouse and pen):
  - H arms the Hand tool, and V or Escape returns to Select. `execute('hand', true|false)` does the same, and `getState().hand` reports `'tool'`, `'space'` (Space held) or `null`.
  - Hand drags pan even when they start over an object, and never move it. Pencil and Hand disarm each other, and Space held over an armed Pencil pans instead of drawing.
  - The wheel pans (Shift for horizontal on a plain wheel). Pinch, or Ctrl/⌘ with the wheel, zooms around the pointer, about 1.28× per wheel notch. The canvas consumes the wheel only over a camera host, so the page never scrolls as well.
  - Canvas keys: `+`/`=` and `-` zoom by 1.2×, `0` returns to 100%, Shift+1 is Fit all and Shift+2 is Zoom to selection. Arrow keys with nothing selected pan by 50 screen pixels.
  - Camera writes are coalesced into one animation frame, and layout is read only there. Wheel and pinch zoom announce "Zoom N%" once they settle (after 400ms).
- **Touch** (camera hosts only; bounded hosts still ignore touch). Camera hosts set `touch-action: none` on the host, restored on `destroy()`.
  - One finger on an object drags it once it moves 4px. One finger on empty space, a handle or a locked object pans.
  - Two fingers take the camera: an object drag already applied finishes as its normal Undo step, a marquee is cancelled, and the pair then pinches around its midpoint and pans with it.
  - A third finger or a replaced pair rebases without a jump, and lifting to one finger keeps panning until every finger is up.
  - Up to ten contacts are tracked. Native fields and controls never start touch gestures, and geometry is read only at handoff and rebase.
  - Checked with emulated multi-touch only so far; a physical-device check is part of the 0.5.0 promotion.
- **Full screen:** `createCanvasFullscreen` in `dmf-canvas/toolbar` (below).
- **Layers** (0.6.0-alpha.1): `getLayers()` lists objects front to back. `execute('rename', {id, name})` sets a visit-local display name (null restores the type name; one Undo step; never dirties the board). `createCanvasLayers(container, {canvas, trigger})` from `dmf-canvas/toolbar` shows them in a popover with search, Rename, F2 and Reset. `execute('reset-object')` returns the selection to its start state, and `execute('reset-canvas')` removes unlocked visit-local objects and restores the rest; each is one Undo step, and each changes the board.

## Compatibility changes

All modules, CSS and declarations share one package version. Before 1.0, compatible fixes increment patch; features or incompatible contracts increment minor. Breaking changes require migration notes. After 1.0 use Semantic Versioning. Released archives and tags are immutable; file schema changes need explicit validation/migration policy independently of package bumps.

## Selection inspector (0.2.0)

`getInspector()` returns visible selection bounds (`x`, `y`, `width`, `height`), `rotation`, `relativeRotation` and `editable`, or null for no selection, unsupported owners, active editing/creation/gestures or destruction. Locked/read-only selections remain measurable but not editable. Values use CSS screen pixels relative to the surface inside its border. Current owners support untransformed host surfaces; no new camera or CSS-transformed-ancestor support is claimed.

`execute('inspect', {field, value})` accepts one of `x`, `y`, `width`, `height` or `rotation`, and a finite numeric value. Width/height scale proportionally around the visible top-left, not text reflow or image stretching. Single rotation is absolute; multiple-object rotation is a relative turn around the combined center and its UI resets to zero. Plans intersect owner scale/bounds limits; translation and size clamp to applicable limits. Rotation that cannot fit is rejected. Successful batches create one history step, failures restore every captured owner, and subpixel no-ops create no history. Read actual values after applying. Existing serialization captures the geometry without a file-schema change.

Custom owners opt in through `geometry.read()` and `geometry.prepare(target)`. Read returns a finite `CanvasGeometry` with center, unscaled border-box dimensions, scale, angle, permitted scale range and bounds in the same surface coordinate space. Prepare must not mutate; it returns one apply closure or null. The closure applies geometry only, preserving content, metadata and style capabilities. Core captures/restores owner snapshots and owns the batch/history. One unsupported or locked member prevents the whole batch. There is no DOM fallback for unknown owners.

`createCanvasFullscreen(target, {canvas, onChange})` from `dmf-canvas/toolbar` (0.5.0-alpha.1) puts a canvas's chrome container, not just the canvas, into native full screen, so toolbars, menus, the inspector and help stay visible.
- `getState()` reports `{supported, active, pending}`; `onChange` receives it after every change, including the browser's own exit (Escape).
- `supported` is false without the Fullscreen API or in an iframe without permission; hide the action then.
- `toggle()`, `enter()` and `exit()` return promises of whether they changed anything. Entering needs a user gesture, such as a click or F.
- F on the focused target toggles it, but not while typing, editing, creating or inside a native control or menu.
- `dispose()` removes its document `fullscreenchange` listener and its key listener, and exits full screen if it is active.
- The camera keeps its position across the change; core needs nothing new. Hosts that resize objects on host resize keep doing so.

`createCanvasInspector(container, {canvas, trigger})` from `dmf-canvas/toolbar` mounts one optional native popover for a contained HTML button. Call its `toggle()` from the trigger's existing dispatcher, load `toolbar.css`, and dispose it before the canvas/toolbar. It restores trigger attributes and disabled state. The caller owns trigger dispatch; the inspector owns fields, subscriptions and dismissal listeners. No storage, persistence service or publication is added. See the configurator for the complete host recipe.

## Pencil and Highlighter (0.3.0-alpha.1)

`createPencil(canvas, host, onChange)` is one input controller for every drawing tool (Pencil, Highlighter, stroke Eraser and Shapes), so at most one is armed. `setTool('pencil'|'highlighter')` switches tools without arming; `setActive(true)` arms the current tool. Each tool keeps its own settings: Pencil widths 2/4/8 with `primary`/`blue`/`red` ink; Highlighter widths 12/20/32 (default 20) with `yellow`/`pink`/`blue` ink (default yellow), drawn at 32% opacity to match feisal.id. `setWidth`/`setColor` validate against the current tool. `getState()` reports `active`, `tool`, `width`, `color` and `drawing`. Keys on the focused canvas: P toggles Pencil, Shift+P toggles Highlighter, E toggles the stroke Eraser, V or Escape return to Select. The existing `pencil` tool permission governs Pencil, Highlighter and Eraser (the Eraser also needs `delete`); there is no separate `highlighter` setting.

`setTool('shape')` arms the Shapes tool (0.3.0-alpha.3), governed by the `shapes` tool permission. `setShape(kind)`, `setFill('none'|'tint')` and `setCorners('sharp'|'round')` set what the next shape uses, with the Pencil inks and widths through `setColor`/`setWidth`; `getState()` also reports `shape`, `fill` and `corners` (null for other tools). Dragging on empty space draws a shape (Shift keeps a square or circle, or snaps lines and arrows to 45°), a click places a 120 × 80px default, and Enter places one at the centre of the visible surface. Keys R, O, D, L and A arm rectangle, ellipse, diamond, line and arrow. Each shape is created through `beginCreation(cancel, 'shapes')`, selected and focused, and the controller returns to Select. Touch input is ignored, as for Pencil.

`setTool('eraser')` arms the stroke Eraser: dragging marks touched Pencil/Highlighter strokes (faded through `data-canvas-instance-erasing`) and release calls `execute('erase', elements)`; pointer cancellation and Escape restore them. `execute('erase', elements)` takes 1–50 elements, removes the created, unlocked, ungrouped Drawings among them as one history action (change source `erase`), keeps the rest, and fails with `unsupported` only when none qualify. For an Eraser, `getState()` reports `width` and `color` as null and `drawing` during the gesture.

`drawingPalettes` from `dmf-canvas/pencil` lists each tool's semantic inks with display colours and its thin/medium/bold widths, for host swatches. Boards still store only the semantic keys.

A highlight is a Drawing owner (`createDrawing(host, points, {tool:'highlighter', width, color})`) named "Highlight", with the same geometry, locks, layers, grouping, Duplicate, Copy/Paste and history. Its record is `type:'drawing'` plus `tool:'highlighter'` and semantic `ink`/`strokeWidth`; resolved colours are never stored. See [compatibility](COMPATIBILITY.md#highlighter-schema-3) for versioning.

## Shapes (0.3.0-alpha.3)

`createShape(host, style, layout)` from `dmf-canvas/owners` creates a geometry-only shape owner: `rectangle`, `ellipse`, `diamond`, `line` or `arrow` (`shapeKinds`). `style` takes the Pencil `ink` (`primary`, `blue`, `red`) and `strokeWidth` (2, 4, 8), `fill` `none` (default) or `tint` for closed shapes, `corners` `sharp` (default) or `round` for rectangles, and two box-local `points` for lines and arrows. `layout` places the box in host pixels. Register the result like any owner. Shapes have eight resize handles plus rotate: sides change one dimension, corners change both (Shift keeps the ratio), the opposite edge or corner stays fixed even when rotated, and the artwork is redrawn so strokes keep their width while line points stretch with the box. Keyboard steps are 10px (Shift 40px). Side handles hide while the box is under 48px in that direction. Shapes share geometry, locks, layers, grouping, Duplicate, Copy/Paste and history, and the stroke Eraser never removes them. Records are `type:'shape'` with only these semantic keys; SVG, CSS and resolved colours are never stored. See [compatibility](COMPATIBILITY.md#shapes-schema-4).

`TransformHandle` adds `n` and `s` for these free-resize owners, and `createTextOwner` takes `freeResize` and `onBox(width, height)` to build them. The Selection inspector's Width and Height still scale proportionally. Hosts draw shapes with the Shapes tool in `createPencil` (above). `execute('shape-style', patch)` restyles every selected shape as one history step (change source `shape-style`); `patch` takes any of `ink`, `strokeWidth`, `fill` and `corners`. Each shape applies only the keys its kind supports (fill skips lines and arrows, corners apply to rectangles). The command needs the `shapes` tool, fails with `unsupported` if the selection contains anything that is not an unlocked shape or if nothing applies, and with `invalid-style` for unknown keys or values. `getState().shapeStyle` reports the selection's shared `ink`, `strokeWidth`, `fill` and `corners` (null when mixed or not applicable) with `canFill` and `canRound`, or null unless the selection is only unlocked shapes. Custom owners opt in with `shapeStyle.read()` and `shapeStyle.prepare(patch)`, which returns `{apply}` or null. Excalidraw mapping follows the [Shapes proposal](prd/SHAPES.md).

## Toolbar and More menu (0.3.0-alpha.1)

`createCanvasToolbar(container, {actions, label, orientation, moreLabel})` renders a roving-focus toolbar of icon buttons with one shared tooltip. `orientation:'vertical'` (default `horizontal`) renders a tool rail with Up/Down navigation and side tooltips. An action with `menu:true` moves into one generated More menu (`moreLabel`, default `More actions`): a manual native popover with `role="menu"`, sections named by each action's `group`, icon/label/shortcut rows, contextual hiding via `update(id,{hidden})`, checked rows via `pressed`, keyboard navigation, outside-press/scroll dismissal and focus return to More. The id `more` is reserved. Generated buttons and menu rows carry `data-toolbar-action="<id>"` as a stable host and test hook. `toolbar.css` also provides optional `.canvas-embed-chrome` slots (`tools`, `history`, `selection`, `help`) for the floating layout. Groups, icons, labels and placement follow the [toolbar standard](design/TOOLBAR.md); hosts still own commands, state and layout.

## Text formatting (0.2.0)

`getTextStyle()` returns common `font`, `size`, `weight`, `align`, `wrap`, supported `weights` and `editable`; mixed values are null. It returns null during editing/creation/gestures or when any selected owner lacks the explicit textStyle capability. Original font choices compare actual families for mixed selections; alignment is physical Left/Center/Right, including RTL. Read-only, disabled Text and any lock prevent formatting.

`execute('text-style', {field, value})` supports Font (`original`, `sans`, `serif`, `mono`), Size (8-320 CSS px), Weight (400/500/600/700), Alignment (`original`, `left`, `center`, `right`) and Wrapping (`auto`, `fixed`). `{field:'reset'}` restores each owner's initial text styles and wrapping. Invalid inputs return `invalid-style`; values are never coerced from CSS or URL strings. The inspector exposes these controls only for complete eligible Text selections.

Custom owners opt in with `textStyle.read()` and mutation-free `textStyle.prepare(field, value)`, returning `{apply, finish}` or null. Core captures every owner before preparation, applies all writes, then finishes anchor compensation/containment and records one bounded history action. Application failures restore the entire batch. Current Text owners preserve local top-left anchors through reflow/rotation/scale; canvas bounds take precedence. Reset retains text content and current transform except necessary containment. Copies use their cloned appearance as their reset baseline. No font service, network font loading, new storage service or arbitrary CSS capability is introduced.

## Experimental portable documents (local development)

`savePortableDocument()` returns a bounded `dmf-canvas-portable` document at the lowest version its content needs: 1, 2 when it contains a Highlighter stroke, 3 when it contains a shape, or 4 when a record carries schema 5 styling (see [compatibility](COMPATIBILITY.md#portable-documents-version-4-experimental)). Node IDs are random (`node-` plus 32 hex characters) and kept across save and load, and optional provenance is included. `loadPortableDocument(unknown)` validates before loading and currently requires a host with no authored originals; otherwise it returns `unsupported` without changing the board. Existing `saveDocument` / `loadDocument` schema-1/schema-2 behavior remains available. This is a local experiment, not a public stable API release.

`dmf-canvas/documents` exports `validatePortableDocument`, deterministic `migrateLegacyDocument` (board schemas 1–5, node IDs `legacy-s<version>-<index>`), and `importExcalidraw`. The importer accepts bounded version-2 scenes and returns `{adapter, adapterVersion, document, report}` without mutating a canvas. Adapter version 2 (0.3.0-alpha.3) converts Text, freehand, rectangles, ellipses, diamonds and unbound two-point lines and arrows; each Converted row lists what was approximated (ink, width, roughness, fill style, dash, opacity, arrowhead style, bound text). Documents that contain shapes are portable version 3. Bound arrows, multi-point lines and every other unsupported, deleted or malformed source element receive an Unsupported row with a reason. See the [document contract](architecture/CANVAS-DOCUMENT-SPEC.md) for limitations.
