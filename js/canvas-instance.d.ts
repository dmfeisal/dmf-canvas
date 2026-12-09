/** Extraction preview contracts. No compatibility promise before the first release. */
export type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };
export interface MoveSession {
  /** Screen-pixel deltas from gesture start; bounds may be infinite. */
  limits: { left: number; right: number; top: number; bottom: number };
  move(dx: number, dy: number): void;
  finish?(): void;
}
/** `n` and `s` exist only on free-resize owners (shapes). */
export type TransformHandle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w' | 'rotate';
/** Single-handle prototype session, not yet the production group-transform API. */
export interface TransformSession {
  pointer(dx: number, dy: number, shift: boolean): void;
  step(direction: number, shift: boolean): void;
  finish?(): void;
}
export interface EditSession {
  editor: HTMLElement;
  finish(): void;
  focus?(): void;
}
export interface CanvasOwner<T extends JsonValue = JsonValue> {
  name?: string;
  /** Finite JSON, at most 64 KiB. No DOM or shared mutable references. */
  capture(): T;
  /** Does not select globally, save or publish. */
  restore(state: T): void;
  beginMove?(): MoveSession | null;
  beginTransform?(kind: TransformHandle, point: { clientX: number; clientY: number } | null): TransformSession | null;
  beginEdit?(): EditSession | null;
  /** Required only for visit-local created registrations. */
  setPresent?(present: boolean): void;
  /** Camera hosts call this after the zoom changes, for chrome sized from the drawn size (handle spacing). Write styles only; never read layout. */
  cameraChanged?(): void;
  paperColor?: { read(): string; set(value: string): boolean };
  /** Shapes: read the kind and style; prepare a patch of the keys this kind supports, or null when none apply. */
  shapeStyle?:{read():CanvasShapeStyle&{shape:'rectangle'|'ellipse'|'diamond'|'line'|'arrow'};prepare(patch:CanvasShapeStylePatch):{apply():void}|null};
  description?: {read():string;set(value:string):boolean};
  imageSize?:Readonly<{width:number;height:number}>;
  geometry?:{read():CanvasGeometry|null;prepare(target:CanvasGeometry):(()=>void)|null};
  textStyle?:{read():(Omit<CanvasTextStyleView,'editable'>&{family?:string})|null;prepare(field:CanvasTextStyleField,value?:string|number):{apply():void;finish():void}|null};
  serialize?(): CanvasObjectDocument;
  dispose(): void;
}
export type CanvasTool = 'text' | 'sticky' | 'image' | 'pencil' | 'shapes' | 'clipboard' | 'group' | 'arrange' | 'layers' | 'lock' | 'delete' | 'duplicate' | 'files' | 'history' | 'paperColor';
/** A shape's changeable style; `corners` only on rectangles. */
export interface CanvasShapeStyle {ink:'primary'|'blue'|'red';strokeWidth:2|4|8;fill:'none'|'tint';corners?:'sharp'|'round';}
export type CanvasShapeStylePatch=Partial<CanvasShapeStyle>;
/** Shared style of a selection made only of unlocked shapes. A null key is mixed or does not apply; `canFill`/`canRound` say whether any closed shape or rectangle is selected. */
export interface CanvasShapeStyleView {readonly ink:CanvasShapeStyle['ink']|null;readonly strokeWidth:CanvasShapeStyle['strokeWidth']|null;readonly fill:CanvasShapeStyle['fill']|null;readonly corners:'sharp'|'round'|null;readonly canFill:boolean;readonly canRound:boolean;}
/** Pointer-drag snapping: `align` to other objects' edges and centres (default true), `grid` to the 24px background dots (default false). Never saved in boards. */
export interface CanvasSnapping { readonly align:boolean; readonly grid:boolean; }
/** Explicit zoom limits on a camera host (defaults 0.2 and 4). They always include 100%: minScale 0.05–1, maxScale 1–8. */
export interface CanvasCameraLimits { readonly minScale:number; readonly maxScale:number; }
/** Camera options for `createCanvas`: `world` is a direct child of the host that covers it and holds the objects. The package never moves authored nodes into it. */
export interface CanvasCameraOptions extends Partial<CanvasCameraLimits> { world:HTMLElement; }
/** The camera: `x`/`y` is the world point at the world element's top-left, `scale` the zoom. Never saved, never in history or change events. */
export interface CanvasCamera { readonly x:number; readonly y:number; readonly scale:number; }
export interface CanvasEmbedSettings { readonly readOnly:boolean; readonly tools:Readonly<Record<CanvasTool,boolean>>; readonly snapping:CanvasSnapping; /** Name and size labels around the selection (default true). */ readonly labels:boolean; /** Zoom limits, or false on hosts without a camera (the default). */ readonly camera:CanvasCameraLimits|false; }
export interface CanvasSettingsPatch { readOnly?:boolean; tools?:Partial<Record<CanvasTool,boolean>>; snapping?:Partial<CanvasSnapping>; labels?:boolean; /** Camera hosts only: change the zoom limits. The world, and whether there is a camera, are fixed at creation (false is accepted only where there is none). */ camera?:Partial<CanvasCameraLimits>|false; }
export type CanvasChangeSource = 'text' | 'text-style' | 'move' | 'transform' | 'reset' | 'create' | 'duplicate' | 'delete' | 'erase' | 'paste' | 'lock' | 'paper-color' | 'shape-style' | 'image-description' | 'group' | 'ungroup' | 'bring-forward' | 'bring-front' | 'send-backward' | 'send-back' | 'align-left' | 'align-center' | 'align-right' | 'align-top' | 'align-middle' | 'align-bottom' | 'distribute-horizontal' | 'distribute-vertical' | 'undo' | 'redo' | 'open';
export interface CanvasChange { readonly revision:number; readonly dirty:boolean; readonly source:CanvasChangeSource; }
export interface CanvasState {
  readonly imageDescription:string|null;
  readonly canDescribeImage:boolean;
  readonly imageDimensions:Readonly<{width:number;height:number}>|null;
  readonly revision:number;
  readonly dirty:boolean;
  readonly settings:CanvasEmbedSettings;
  /** The current camera, or null on hosts without one. */
  readonly camera:CanvasCamera|null;
  /** Camera hosts: 'tool' while Hand is armed (H), 'space' while Space is held, otherwise null. Always null without a camera. */
  readonly hand:'tool'|'space'|null;
  readonly mounted: boolean;
  readonly focused: boolean;
  readonly objects: number;
  readonly selection: number | null;
  readonly selectionIds: readonly number[];
  readonly selectionCount: number;
  readonly multiple: boolean;
  readonly editing: boolean;
  readonly creating: boolean;
  readonly selectionName: string | null;
  readonly paperColor: string | null;
  /** Null unless the selection is only unlocked shapes and the `shapes` tool is on. */
  readonly shapeStyle: CanvasShapeStyleView | null;
  readonly canCreate: boolean;
  readonly canDelete: boolean;
  readonly canDuplicate: boolean;
  readonly canCopy: boolean;
  readonly canPaste: boolean;
  readonly canGroup: boolean;
  readonly canUngroup: boolean;
  readonly selectionGroups: number;
  readonly canAlign: boolean;
  readonly canDistribute: boolean;
  readonly canSave: boolean;
  readonly canBringForward: boolean;
  readonly canSendBackward: boolean;
  readonly canLock: boolean;
  readonly selectionLocked: boolean | null;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
}
export interface CommandResult {
  readonly ok: boolean;
  readonly reason: 'stale-revision' | 'read-only' | 'disabled' | 'destroyed' | 'busy' | 'invalid-delta' | 'invalid-color' | 'invalid-description' | 'invalid-style' | 'unsupported' | 'empty-history' | 'resource-limit' | 'bounds' | 'overlap' | 'invalid-camera' | 'empty' | null;
}
/** Portable version 2 adds Highlighter strokes and version 3 adds shapes; documents use the lowest version their content needs. */
export interface CanvasPortableDocument {format: "dmf-canvas-portable";version:1|2|3;nodes:{id:string;data:CanvasObjectDocument;source?:{format:"excalidraw";id:string}}[];}
/** A rectangle in host-local CSS pixels, from the padding box's top-left corner. */
export interface CanvasBox { readonly left:number; readonly top:number; readonly right:number; readonly bottom:number; }
/** Read-only guide state (docs/prd/RULERS.md): `selection` is the selected objects' box (null when nothing is selected, editing or creating), and `snap` the lines a pointer drag currently snaps to on each axis (null when not snapping). Never saved. */
export interface CanvasGuides { readonly selection:CanvasBox|null; readonly snap:{readonly x:number|null;readonly y:number|null}; }
export interface CanvasInstance {
  savePortableDocument():CanvasPortableDocument;
  loadPortableDocument(input:unknown):CommandResult;
  getTextStyle():Readonly<CanvasTextStyleView>|null;
  execute(command:'text-style',value:CanvasTextStyleCommand):CommandResult;
  /** Camera hosts: set any of x, y and scale (clamped to the limits). Works read-only and while editing; busy during a gesture. */
  execute(command:'camera',value:Partial<CanvasCamera>):CommandResult;
  /** Camera hosts: multiply the zoom (`by`) or set it (`to`), keeping the host-local screen point `around` (default: the centre) in place. */
  execute(command:'zoom',value:{by:number;to?:never;around?:{x:number;y:number}}|{to:number;by?:never;around?:{x:number;y:number}}):CommandResult;
  /** Camera hosts: Fit all (never past 100%) or Zoom to selection (never past maxScale); either may go below minScale so everything fits. */
  execute(command:'fit'|'zoom-to-selection'):CommandResult;
  /** Camera hosts: arm (true) or disarm the Hand tool, which pans on drag and never moves objects. */
  execute(command:'hand',value:boolean):CommandResult;
  /** Restyle every selected shape as one history step; needs the `shapes` tool. Fill skips lines and arrows, corners apply to rectangles. */
  execute(command:'shape-style',value:CanvasShapeStylePatch):CommandResult;
  getInspector():Readonly<{x:number;y:number;width:number;height:number;rotation:number;relativeRotation:boolean;editable:boolean}>|null;
  /** Layers, front to back. `element` is the object to pass to select(); visit-local and never saved. */
  getLayers():readonly Readonly<{id:number;name:string;typeName:string;renamed:boolean;locked:boolean;group:number|null;selected:boolean;element:HTMLElement}>[];
  /** Visit-local display name for one layer (from getLayers id). A null or empty name restores the type name. Never saved, never dirties the board; one Undo step. */
  execute(command:'rename',value:{id:number;name:string|null}):CommandResult;
  /** Reset the selection to its start state (owner content, lock, layer, visit-local name). One Undo step; it changes the board. */
  execute(command:'reset-object'):CommandResult;
  /** Remove visit-local objects that are not locked, and return the rest to their start states. One Undo step; it changes the board. */
  execute(command:'reset-canvas'):CommandResult;
  execute(command:'inspect',value:{field:'x'|'y'|'width'|'height'|'rotation';value:number}):CommandResult;
  /** One provisional creation at a time; cancellation owns preview cleanup. */
  beginCreation(cancel: () => void, kind?: 'text' | 'sticky' | 'image' | 'pencil' | 'shapes'): Readonly<{ cancel(): void; commit<T extends JsonValue>(element: HTMLElement, owner: CanvasOwner<T>): Readonly<{ dispose(): void }> | null }> | null;
  /** Observational events delivered in order after the current JavaScript stack. No initial event. */
  subscribeChanges(listener:(change:Readonly<CanvasChange>)=>void):()=>boolean;
  /** Acknowledge only the revision actually persisted by the host. */
  markSaved(revision?:number):CommandResult;
  configure(patch:CanvasSettingsPatch):CommandResult;
  getState(): Readonly<CanvasState>;
  /** The current guide state. Measures the selection on demand. */
  /** The current camera (a frozen copy), or null on hosts without one. Cheap; never builds the object list. */
  getCamera(): Readonly<CanvasCamera> | null;
  getGuides(): Readonly<CanvasGuides>;
  /** Calls the listener when the selection box or a snapped line changes. There is no initial call. Returns an unsubscribe function. */
  subscribeGuides(listener:(guides:Readonly<CanvasGuides>)=>void):()=>void;
  /**
   * Visit-local guide lines that objects snap to during pointer drags (align snapping must be on). `x` lines are vertical
   * and `y` lines horizontal, in host-local CSS pixels. Each axis takes up to 50 finite values within ±100,000. Never saved.
   * Returns a failed result once the canvas is destroyed. Throws TypeError or RangeError for invalid lines.
   */
  setGuideLines(lines:{readonly x?:readonly number[];readonly y?:readonly number[]}):CommandResult;
  saveDocument(): CanvasDocument;
  loadDocument(document: unknown): CommandResult;
  focus(): boolean;
  select(element: HTMLElement | null): boolean;
  selectMany(elements: HTMLElement[]): boolean;
  setMultiple(value: boolean): boolean;
  execute(command: 'lock', value?: boolean): CommandResult;
  execute(command: 'move', value: { dx: number; dy: number }): CommandResult;
  execute(command: 'image-description', value: string): CommandResult;
  execute(command: 'paper-color', value: string): CommandResult;
  /** Stroke eraser: of 1-50 elements, removes the created, unlocked, ungrouped Drawings as one history action and keeps the rest; fails only when none qualify. Needs the `delete` tool. */
  execute(command: 'erase', value: HTMLElement[]): CommandResult;
  execute(command: 'copy' | 'paste' | 'group' | 'ungroup' | 'align-left' | 'align-center' | 'align-right' | 'align-top' | 'align-middle' | 'align-bottom' | 'distribute-horizontal' | 'distribute-vertical' | 'bring-forward' | 'send-backward' | 'bring-front' | 'send-back' | 'undo' | 'redo' | 'cancel' | 'edit' | 'finish-edit' | 'contain' | 'select-all' | 'delete' | 'duplicate'): CommandResult;
  register<T extends JsonValue>(element: HTMLElement, owner: CanvasOwner<T>, options?: { created?: boolean; locked?:boolean }): Readonly<{ dispose(): void }>;
  subscribe(listener: (state: Readonly<CanvasState>) => void): () => boolean;
  destroy(): void;
}
export interface CanvasGeometry {
  centerX:number;centerY:number;localWidth:number;localHeight:number;scale:number;angle:number;minScale:number;maxScale:number;
  bounds:{left:number;right:number;top:number;bottom:number};
}
export type CanvasTextFont='original'|'sans'|'serif'|'mono';
export type CanvasTextStyleField='font'|'size'|'weight'|'align'|'wrap'|'reset';
export type CanvasTextStyleCommand={field:'font';value:CanvasTextFont}|{field:'size';value:number}|{field:'weight';value:400|500|600|700}|{field:'align';value:'original'|'left'|'center'|'right'}|{field:'wrap';value:'auto'|'fixed'}|{field:'reset'};
export interface CanvasTextStyleSnapshot {font:CanvasTextFont;size:number|null;weight:400|500|600|700|null;align:'original'|'left'|'center'|'right';wrap:'original'|'auto'|'fixed';}
export interface CanvasTextStyleView {font:CanvasTextFont|null;size:number|null;weight:number|null;align:CanvasTextStyleSnapshot['align']|null;wrap:'auto'|'fixed'|null;weights:readonly number[];editable:boolean;}
export interface CanvasObjectDocument {
  type: 'text' | 'sticky' | 'drawing' | 'image' | 'shape';
  locked?:boolean;
  layer?:number;
  group?:number;
  layout: {left:number;top:number;width:number;height:number;fontSize:number;lineHeight?:number|'normal';fontWeight?:number};
  state: {x:number;y:number;scale:number;angle:number;width:string;/** Shapes only: the box height, for example `'120px'`. */height?:string;/** Shapes only: mirrors the record's style so Open can restore it. */style?:CanvasShapeStyle;content:string|null;alt?:string;paperColor?:string;typography?:CanvasTextStyleSnapshot};
  text?:string;
  image?:{src:string;alt:string;width:number;height:number};
  points?:{x:number;y:number}[];
  strokeWidth?:number;
  ink?:string;
  /** Drawing records only: omitted for Pencil; `highlighter` requires schema 3. */
  tool?:'highlighter';
  /** Shape records only (schema 4): kind, fill (`none` for lines and arrows) and rectangle corners. Shapes also use `ink`, `strokeWidth` and, for lines and arrows, two `points`. */
  shape?:'rectangle'|'ellipse'|'diamond'|'line'|'arrow';
  fill?:'none'|'tint';
  corners?:'sharp'|'round';
}
export interface CanvasDocument {
  /** 1 plain records, 2 adds Text formatting, 3 adds Highlighter strokes, 4 adds shapes. */
  format:'dmf-canvas';version:1|2|3|4;
  originals:{id:number;data:CanvasObjectDocument}[];
  objects:CanvasObjectDocument[];
}
export interface CanvasDocumentAdapter {
  validate(value:unknown):CanvasObjectDocument;
  create(host:HTMLElement,value:CanvasObjectDocument):{element:HTMLElement;owner:CanvasOwner};
}
export function createCanvas(host: HTMLElement, options?:Omit<CanvasSettingsPatch,'camera'> & {documents?:CanvasDocumentAdapter;clipboard?:CanvasObjectClipboard;camera?:CanvasCameraOptions|false}): CanvasInstance;

export interface CanvasObjectTransfer {
  format:'dmf-canvas-clipboard';version:1|2|3|4;
  objects:{data:CanvasObjectDocument;bounds:{left:number;top:number;width:number;height:number}}[];
}
export interface CanvasObjectClipboard {
  readonly count:number;
  read():CanvasObjectTransfer|null;
  write(value:CanvasObjectTransfer):void;
  clear():void;
  subscribe(listener:()=>void):()=>void;
}
