import {validatePortable, isSchema5Record, portableVersion, newPortableId} from './canvas-portable-data.js';
import { createChangeTracker } from './canvas-instance-changes.js';
import { resolveSettings } from './canvas-instance-settings.js';
import { validateTransfer } from './canvas-instance-clipboard.js';
import {combinedGeometry,validGeometry,planInspector} from './canvas-instance-inspector-plan.js';
import {defaultTextStyle,resolveTextStyle,hasSchema5Style} from './canvas-instance-text-style.js';
import {legacyStickyColors} from './canvas-instance-sticky.js';
// Internal lifecycle spike. Production object owners still use DMFCanvasTools.
// No document/window listeners, storage or owner geometry writes. The optional camera transforms one host-marked world element;
// camera hosts add a host wheel listener, one pending frame and one zoom-announcement timer, all released on destroy().
const mounted = new WeakMap(), registrations = new WeakMap();
const nativeControl = 'input,textarea,select,button,a,[contenteditable]:not([contenteditable="false"]),dialog,[popover]';
const result = (ok, reason = null) => Object.freeze({ ok, reason });

export function createCanvas(host, { documents = null, clipboard = null, readOnly = false, tools = {}, snapping = {}, labels = true, camera = false } = {}) {
  const view = host?.ownerDocument?.defaultView;
  if (!view || !(host instanceof view.HTMLElement) || ['HTML', 'BODY'].includes(host.tagName)) {
    throw new TypeError('Canvas needs a dedicated HTML host.');
  }
  for (let ancestor = host; ancestor; ancestor = ancestor.parentElement) {
    if (mounted.has(ancestor)) throw new Error('Canvas hosts must be independent.');
  }
  if ([...host.querySelectorAll('*')].some(child => mounted.has(child))) {
    throw new Error('Canvas hosts must be independent.');
  }

  if(clipboard&&(!['read','write','subscribe'].every(key=>typeof clipboard[key]==='function')||!Number.isInteger(clipboard.count)||clipboard.count<0||clipboard.count>50))throw new TypeError('Canvas needs an explicit object clipboard.');
  // Camera (docs/prd/NAVIGATION.md): opt-in. The host marks one world element, a direct child of the host that covers
  // it; objects live inside it in world coordinates and the package never moves authored nodes into it.
  let world=null,cameraLimits=false;
  if(camera!==false){
    if(!camera||Object.getPrototypeOf(camera)!==Object.prototype)throw new TypeError('Invalid canvas camera.');
    const {world:element,...limits}=camera;
    if(!(element instanceof view.HTMLElement)||element.parentElement!==host)throw new TypeError('Canvas camera needs a world element that is a direct child of the host.');
    world=element;cameraLimits=limits;
  }
  let settings=resolveSettings({readOnly,tools,snapping,labels,camera:cameraLimits});
  const changes=createChangeTracker(error=>view.reportError(error));
  let unsubscribeClipboard=null;
  let root = host;
  let status = host.ownerDocument.createElement('output');
  let alive = true;
  let focused = root.contains(root.ownerDocument.activeElement);
  let selected = null, gesture = null, editing = null, creation = null, serial = 0, groupSerial = 0;
  let multiple=false, batchRegistration=false;
  const selection=new Set(), originalMultiple=host.getAttribute('data-canvas-instance-multiple'),originalReadOnly=host.getAttribute('data-canvas-instance-readonly');
  root.toggleAttribute('data-canvas-instance-readonly',settings.readOnly);
  const owners = new Map(), undo = [], redo = [], subscribers = new Set();
  const addedTabIndex = !root.hasAttribute('tabindex');
  if (addedTabIndex) root.setAttribute('tabindex', '0');
  status.className = 'canvas-instance-status';
  status.setAttribute('data-canvas-instance-status', '');
  status.setAttribute('aria-live', 'polite');
  status.textContent = focused ? 'Canvas focused' : 'Canvas ready';
  root.append(status);
  let done = host.ownerDocument.createElement('button');
  done.type='button';done.className='canvas-instance-edit-done';done.dataset.canvasInstanceDone='';
  done.textContent='Done editing';done.hidden=true;root.append(done);

  const usable = entry => alive && entry?.alive && entry.present && root.contains(entry.element) && entry.element.isConnected;
  // Objects live in the world element on camera hosts and directly in the host otherwise.
  const container = () => world ?? root;
  const clone = value => {
    const encoded = JSON.stringify(value, function(key, current) {
      const raw = this[key];
      if (current === undefined || ['function','symbol','bigint'].includes(typeof current) || (typeof current === 'number' && !Number.isFinite(current)) ||
        (raw && typeof raw === 'object' && !['[object Object]','[object Array]'].includes(Object.prototype.toString.call(raw)))) throw new TypeError('Owner snapshots must be finite JSON data.');
      return current;
    });
    if (!encoded || encoded.length > 65536 || new TextEncoder().encode(encoded).byteLength > 65536) throw new RangeError('Owner snapshot exceeds 64 KiB.');
    return JSON.parse(encoded);
  };
  const capture = entry => clone(entry.adapter.capture());
  // Display names: plain text, control characters and runs of whitespace collapsed, at most 100 characters. Empty or
  // null restores the type name (null). Anything else is refused (undefined).
  function normalizeLabel(value){
    if(value===null)return null;
    if(typeof value!=='string')return undefined;
    const clean=value.replace(/[\u0000-\u001f\u007f]/g,' ').replace(/\s+/g,' ').trim().slice(0,100);
    return clean||null;
  }
  const stack = () => [...owners.values()].sort((a,b)=>a.layer-b.layer||a.id-b.id);
  function layerPlan(command) {
    const all=stack(),before=all.filter(entry=>entry.present);
    if(!selection.size||[...selection].some(entry=>!usable(entry)||entry.locked||entry.element.parentElement!==container())||before.some(entry=>entry.present&&entry.element.parentElement!==container()))return null;
    const after=[...before], chosen=entry=>selection.has(entry);
    if(command==='bring-front')after.splice(0,after.length,...before.filter(entry=>!chosen(entry)),...before.filter(chosen));
    else if(command==='send-back')after.splice(0,after.length,...before.filter(chosen),...before.filter(entry=>!chosen(entry)));
    else if(command==='bring-forward'){
      for(let i=after.length-2;i>=0;i--)if(chosen(after[i])&&!chosen(after[i+1]))[after[i],after[i+1]]=[after[i+1],after[i]];
    }else if(command==='send-backward'){
      for(let i=1;i<after.length;i++)if(chosen(after[i])&&!chosen(after[i-1]))[after[i],after[i-1]]=[after[i-1],after[i]];
    }else return null;
    const changed=after.some((entry,index)=>entry!==before[index]);
    let index=0;return {before:all,after:all.map(entry=>entry.present?after[index++]:entry),changed};
  }
  function applyLayers(entries) {
    entries.forEach((entry,index)=>{entry.layer=index;entry.element.style.setProperty('z-index',String(index+1));});
  }
  const arrangeEligible = count => alive&&!settings.readOnly&&settings.tools.arrange&&!editing&&!creation&&!gesture&&selection.size>=count&&[...selection].every(entry=>usable(entry)&&!entry.locked&&!entry.group&&typeof entry.adapter.beginMove==='function');
  const state = () => Object.freeze({ mounted: alive, focused, settings, camera:world?Object.freeze({...cameraView}):null,hand:world?(handTool?'tool':handSpace?'space':null):null, ...changes.state(), objects: [...owners.values()].filter(entry=>entry.present).length, selection: selected?.id ?? null, selectionName:selection.size>1?`${selection.size} objects`:selected?.name??null,
    selectionIds:Object.freeze([...selection].map(entry=>entry.id)), selectionCount:selection.size, multiple,
    imageDescription:selection.size===1&&usable(selected)?selected.adapter.description?.read()??null:null,
    canDescribeImage:alive&&!settings.readOnly&&settings.tools.image&&!editing&&!creation&&!gesture&&selection.size===1&&!selected?.locked&&usable(selected)&&!!selected.adapter.description,
    imageDimensions:selection.size===1&&usable(selected)&&selected.adapter.imageSize?Object.freeze({...selected.adapter.imageSize}):null,
    paperColor:!settings.readOnly&&settings.tools.paperColor&&selection.size===1&&!selected?.locked?selected?.adapter.paperColor?.read()??null:null, shapeStyle:shapeStyleView(), canCreate:alive&&!settings.readOnly&&(settings.tools.text||settings.tools.sticky||settings.tools.image||settings.tools.pencil||settings.tools.shapes)&&!editing&&!gesture&&!creation&&owners.size<50, editing: !!editing, creating:!!creation,
    canDelete:alive&&!settings.readOnly&&settings.tools.delete&&!editing&&!creation&&!gesture&&selection.size>0&&[...selection].every(entry=>usable(entry)&&entry.created&&!entry.locked),
    canCopy:alive&&settings.tools.clipboard&&!editing&&!creation&&!gesture&&!!documents&&!!clipboard&&selection.size>0&&[...selection].every(entry=>usable(entry)&&!entry.locked&&typeof entry.adapter.serialize==='function'),
    canPaste:alive&&!settings.readOnly&&settings.tools.clipboard&&!editing&&!creation&&!gesture&&!!documents&&!!clipboard&&clipboard.count>0&&owners.size+clipboard.count<=50,
    canDuplicate:alive&&!settings.readOnly&&settings.tools.duplicate&&!editing&&!creation&&!gesture&&!!documents&&selection.size>0&&owners.size+selection.size<=50&&[...selection].every(entry=>usable(entry)&&!entry.locked&&typeof entry.adapter.serialize==='function'),
    canLock:alive&&!settings.readOnly&&settings.tools.lock&&!editing&&!creation&&!gesture&&selection.size>0&&[...selection].every(usable),
    selectionLocked:selection.size&&[...selection].every(entry=>entry.locked)?true:selection.size&&[...selection].every(entry=>!entry.locked)?false:null,
    canBringForward:alive&&!settings.readOnly&&settings.tools.layers&&!editing&&!creation&&!gesture&&!!layerPlan('bring-forward')?.changed,
    canSendBackward:alive&&!settings.readOnly&&settings.tools.layers&&!editing&&!creation&&!gesture&&!!layerPlan('send-backward')?.changed,
    canGroup:alive&&!settings.readOnly&&settings.tools.group&&!editing&&!creation&&!gesture&&selection.size>=2&&[...selection].every(entry=>usable(entry)&&!entry.locked&&!entry.group&&typeof entry.adapter.beginMove==='function'),
    canUngroup:alive&&!settings.readOnly&&settings.tools.group&&!editing&&!creation&&!gesture&&selection.size>0&&[...selection].every(entry=>usable(entry)&&!entry.locked)&&[...selection].some(entry=>entry.group),
    selectionGroups:new Set([...selection].map(entry=>entry.group).filter(Boolean)).size,
    canAlign:arrangeEligible(2), canDistribute:arrangeEligible(3),
    canSave:alive&&settings.tools.files&&!editing&&!creation&&!gesture&&!!documents,
    canUndo: !settings.readOnly&&settings.tools.history&&!editing && !creation && !!undo.length, canRedo: !settings.readOnly&&settings.tools.history&&!editing && !creation && !!redo.length });
  // Selection labels (docs/prd/EDITING-PRECISION.md): the name above the selection's top-left and width x height
  // below its centre. Two reused, pointer-inert, aria-hidden nodes; status and the inspector carry the same facts.
  // They are measured at most once per animation frame, never inside a pointer-move handler.
  let labelNodes = null, labelFrame = null;
  function scheduleLabels() {
    if (labelFrame !== null || !alive) return;
    labelFrame = view.requestAnimationFrame(() => { labelFrame = null; renderLabels(); });
  }
  // Guide state (docs/prd/RULERS.md): read-only, host-local CSS pixels from the padding box's top-left. Core measures it
  // only while someone subscribes, in the same frame as the labels, and never draws it.
  const guideListeners = new Set();
  let guideSelection = null, guideSnap = { x: null, y: null };
  // Visit-local guide lines from the rulers (setGuideLines): host-local CSS pixels, never saved or in history.
  let guideLines = { x: [], y: [] };
  function selectionBox(entries) {
    if (!alive || !entries.length || editing || creation) return null;
    const rects = entries.map(entry => entry.element.getBoundingClientRect()), area = root.getBoundingClientRect();
    const originX = area.left + root.clientLeft, originY = area.top + root.clientTop;
    return Object.freeze({ left: Math.min(...rects.map(r => r.left)) - originX, top: Math.min(...rects.map(r => r.top)) - originY,
      right: Math.max(...rects.map(r => r.right)) - originX, bottom: Math.max(...rects.map(r => r.bottom)) - originY });
  }
  function publishGuides() {
    if (!guideListeners.size) return;
    const snapshot = Object.freeze({ selection: guideSelection, snap: Object.freeze({ ...guideSnap }) });
    for (const listener of [...guideListeners]) { try { listener(snapshot); } catch (error) { view.reportError(error); } }
  }
  function renderLabels() {
    const entries = [...selection].filter(usable);
    if (guideListeners.size) { guideSelection = selectionBox(entries); publishGuides(); }
    if (!alive || !settings.labels || !entries.length || editing || creation) { if (labelNodes) labelNodes.name.hidden = labelNodes.size.hidden = true; return; }
    labelNodes ??= (() => {
      const make = kind => { const node = root.ownerDocument.createElement('div'); node.className = 'canvas-instance-label canvas-instance-label--' + kind; node.setAttribute('aria-hidden', 'true'); node.hidden = true; root.append(node); return node; };
      return { name: make('name'), size: make('size') };
    })();
    const rects = entries.map(entry => entry.element.getBoundingClientRect()), area = root.getBoundingClientRect();
    const left = Math.min(...rects.map(r => r.left)), top = Math.min(...rects.map(r => r.top)), right = Math.max(...rects.map(r => r.right)), bottom = Math.max(...rects.map(r => r.bottom));
    let width = (right - left) / cameraView.scale, height = (bottom - top) / cameraView.scale;
    // One object reports its own (unrotated, scaled) size; several report their combined visible bounds.
    if (entries.length === 1) { const geometry = entries[0].adapter.geometry?.read?.(); if (geometry) { width = geometry.localWidth * geometry.scale; height = geometry.localHeight * geometry.scale; } }
    const originX = area.left + root.clientLeft, originY = area.top + root.clientTop;
    labelNodes.name.textContent = entries.length === 1 ? (entries[0].label ?? entries[0].adapter.name) || 'Object' : `${entries.length} objects`;
    labelNodes.size.textContent = `${Math.round(width)} × ${Math.round(height)}`;
    Object.assign(labelNodes.name.style, { left: left - originX + 'px', top: top - originY + 'px' });
    Object.assign(labelNodes.size.style, { left: (left + right) / 2 - originX + 'px', top: bottom - originY + 'px' });
    labelNodes.name.hidden = labelNodes.size.hidden = false;
    // Keep both labels inside the host: flip one inside the selection when it would overflow vertically, and
    // shift it back horizontally. Measured in the same frame, after the writes above.
    const hostRect = { left: originX, top: originY, right: originX + root.clientWidth, bottom: originY + root.clientHeight };
    for (const node of [labelNodes.name, labelNodes.size]) {
      node.toggleAttribute('data-canvas-instance-inside', false);
      let r = node.getBoundingClientRect();
      if (r.top < hostRect.top || r.bottom > hostRect.bottom) { node.toggleAttribute('data-canvas-instance-inside', true); r = node.getBoundingClientRect(); }
      const shift = Math.max(0, hostRect.left - r.left) - Math.max(0, r.right - hostRect.right);
      if (shift) node.style.left = parseFloat(node.style.left) + shift + 'px';
    }
  }
  // Camera: {x, y} is the world point at the world element's untransformed top-left and `scale` the zoom. It is one
  // CSS transform on the world element, and the host's dotted background follows it. Camera changes never enter
  // history, change events or saved data.
  let cameraView = { x: 0, y: 0, scale: 1 };
  const cameraOriginal = world ? { transform: world.style.transform, origin: world.style.transformOrigin, marked: world.hasAttribute('data-canvas-instance-world'),
    inverse: world.style.getPropertyValue('--canvas-instance-camera-inverse'), touchAction: root.style.touchAction, zoom: world.style.getPropertyValue('--canvas-instance-camera-scale'), cameraX: world.style.getPropertyValue('--canvas-instance-camera-x'), cameraY: world.style.getPropertyValue('--canvas-instance-camera-y'), size: root.style.backgroundSize, position: root.style.backgroundPosition } : null;
  function applyCamera() {
    if (!world) return;
    const { x, y, scale } = cameraView, tile = 24 * scale, offset = value => ((value % tile) + tile) % tile;
    world.toggleAttribute('data-canvas-instance-world', true); world.style.transformOrigin = '0 0';
    world.style.transform = `translate(${-x * scale}px, ${-y * scale}px) scale(${scale})`;
    world.style.setProperty('--canvas-instance-camera-inverse', String(1 / scale)); world.style.setProperty('--canvas-instance-camera-scale', String(scale)); world.style.setProperty('--canvas-instance-camera-x', String(x)); world.style.setProperty('--canvas-instance-camera-y', String(y));
    // Dots keep the 24px world gap and stay 1 screen pixel; their offset follows the pan.
    root.style.backgroundSize = `${tile}px ${tile}px`; root.style.backgroundPosition = `${offset(-x * scale)}px ${offset(-y * scale)}px`;
  }
  // Screen geometry for camera maths: the world element's untransformed top-left and the host's origin. World point p
  // is drawn at left + (p - x) * scale, so a screen point s is world x + (s - left) / scale.
  function cameraFrame() {
    const rect = world.getBoundingClientRect(), area = root.getBoundingClientRect();
    return { left: rect.left + cameraView.x * cameraView.scale, top: rect.top + cameraView.y * cameraView.scale, hostLeft: area.left + root.clientLeft, hostTop: area.top + root.clientTop };
  }
  function setCamera(next, floor = false, quiet = false) {
    const limits = settings.camera, scale = Math.min(limits.maxScale, Math.max(floor ? .05 : limits.minScale, next.scale));
    if (![next.x, next.y, scale].every(Number.isFinite)) return result(false, 'invalid-camera');
    // The visible centre stays within +/-100000 world units, the range saved boards accept, so new objects and
    // pastes placed there can always be saved.
    const halfX = root.clientWidth / 2 / scale, halfY = root.clientHeight / 2 / scale, keep = (value, half) => Math.max(-100000, Math.min(100000, value + half)) - half;
    next = { x: keep(next.x, halfX), y: keep(next.y, halfY) };
    const zoomed = scale !== cameraView.scale, moved = zoomed || next.x !== cameraView.x || next.y !== cameraView.y;
    cameraView = { x: next.x, y: next.y, scale };
    if (moved) {
      applyCamera();
      // Owners size their handle spacing from the drawn size; style writes only, no layout reads.
      if (zoomed) for (const entry of owners.values()) if (usable(entry)) try { entry.adapter.cameraChanged?.(); } catch (error) { view.reportError(error); }
      // A direct zoom announces now and drops any wheel announcement still pending, which would name an old scale.
      emit(); if (zoomed) { if (quiet) announceZoom(scale); else { if (zoomNotice !== null) { view.clearTimeout(zoomNotice); zoomNotice = null; } status.textContent = `Zoom ${Math.round(scale * 100)}%.`; } }
    }
    return result(true);
  }
  const plain = value => !!value && Object.getPrototypeOf(value) === Object.prototype;
  function cameraCommand(command, value) {
    if (!world) return result(false, 'unsupported');
    if (gesture) return result(false, 'busy');
    const { x, y, scale } = cameraView, frame = cameraFrame(), limits = settings.camera;
    if (command === 'hand') {
      if (typeof value !== 'boolean') return result(false, 'invalid-camera');
      setHand(value); return result(true);
    }
    if (command === 'camera') {
      if (!plain(value) || Object.keys(value).some(key => !['x', 'y', 'scale'].includes(key)) || Object.values(value).some(item => !Number.isFinite(item)) || value.scale <= 0) return result(false, 'invalid-camera');
      return setCamera({ x: value.x ?? x, y: value.y ?? y, scale: value.scale ?? scale });
    }
    if (command === 'zoom') {
      // `by` multiplies and `to` sets the scale; `around` is a host-local screen point that stays put (default: centre).
      if (!plain(value) || Object.keys(value).some(key => !['by', 'to', 'around'].includes(key)) || (value.by === undefined) === (value.to === undefined)) return result(false, 'invalid-camera');
      const target = value.to ?? scale * value.by, around = value.around ?? { x: root.clientWidth / 2, y: root.clientHeight / 2 };
      if (!Number.isFinite(target) || target <= 0 || !plain(around) || ![around.x, around.y].every(Number.isFinite)) return result(false, 'invalid-camera');
      const next = Math.min(limits.maxScale, Math.max(limits.minScale, target)), sx = frame.hostLeft + around.x, sy = frame.hostTop + around.y;
      const px = x + (sx - frame.left) / scale, py = y + (sy - frame.top) / scale;
      return setCamera({ x: px - (sx - frame.left) / next, y: py - (sy - frame.top) / next, scale: next });
    }
    // Fit all and Zoom to selection centre the objects with 32px of room. Fit all never zooms past 100%, Zoom to
    // selection never past the maximum; both may go below the minimum only so that everything fits.
    const entries = command === 'fit' ? [...owners.values()].filter(usable) : [...selection].filter(usable);
    const rects = entries.map(entry => entry.element.getBoundingClientRect()).filter(r => r.width > 0 || r.height > 0);
    if (!rects.length) return result(false, command === 'fit' ? 'empty' : 'unsupported');
    const toX = v => x + (v - frame.left) / scale, toY = v => y + (v - frame.top) / scale;
    const left = toX(Math.min(...rects.map(r => r.left))), right = toX(Math.max(...rects.map(r => r.right)));
    const top = toY(Math.min(...rects.map(r => r.top))), bottom = toY(Math.max(...rects.map(r => r.bottom)));
    const room = 32, width = Math.max(1, root.clientWidth - 2 * room), height = Math.max(1, root.clientHeight - 2 * room);
    const next = Math.max(.05, Math.min(command === 'fit' ? Math.min(1, limits.maxScale) : limits.maxScale, width / Math.max(1, right - left), height / Math.max(1, bottom - top)));
    const sx = frame.hostLeft + root.clientWidth / 2, sy = frame.hostTop + root.clientHeight / 2;
    return setCamera({ x: (left + right) / 2 - (sx - frame.left) / next, y: (top + bottom) / 2 - (sy - frame.top) / next, scale: next }, true);
  }
  // Camera input (docs/prd/NAVIGATION.md step 3): Hand (H, or Space held) drags pan, the wheel pans, pinch or Ctrl/Cmd
  // with the wheel zooms around the pointer. Writes are coalesced into one animation frame, layout is read only there,
  // and wheel or pinch zoom announces once it settles.
  let handTool = false, handSpace = false, cameraQueue = null, wheel = null, cameraFrameId = null, zoomNotice = null;
  function syncHand() { root?.toggleAttribute('data-canvas-instance-hand', !!world && (handTool || handSpace)); }
  function setHand(value, quiet = false) {
    if (!world || handTool === value) return;
    handTool = value; syncHand(); emit();
    if (!quiet) status.textContent = value ? 'Hand tool. Drag to pan; V returns to Select.' : 'Select tool.';
  }
  function scheduleCamera() {
    if (cameraFrameId !== null || !alive) return;
    cameraFrameId = view.requestAnimationFrame(() => {
      cameraFrameId = null; if (!alive || !world) return;
      if (cameraQueue) { const next = cameraQueue; cameraQueue = null; setCamera(next, false, true); }
      if (wheel) {
        const input = wheel; wheel = null;
        const { x, y, scale } = cameraView, frame = cameraFrame(), limits = settings.camera;
        let next = { x: x + input.dx / scale, y: y + input.dy / scale, scale };
        if (input.factor !== 1) {
          const target = Math.min(limits.maxScale, Math.max(limits.minScale, scale * input.factor));
          const px = next.x + (input.x - frame.left) / scale, py = next.y + (input.y - frame.top) / scale;
          next = { x: px - (input.x - frame.left) / target, y: py - (input.y - frame.top) / target, scale: target };
        }
        setCamera(next, false, true);
      }
    });
  }
  function onWheel(event) {
    if (!world || native(event.target)) return;
    // The canvas owns the wheel while the pointer is over it, so the page never scrolls as well.
    event.preventDefault();
    if (gesture && !gesture.pan) return;
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 400 : 1;
    wheel ??= { dx: 0, dy: 0, factor: 1, x: event.clientX, y: event.clientY };
    if (event.ctrlKey || event.metaKey) {
      // Trackpad pinch arrives as Ctrl+wheel. Each step is capped so a mouse notch zooms by about 1.28x.
      wheel.factor *= Math.exp(-Math.max(-25, Math.min(25, event.deltaY * unit)) * .01); wheel.x = event.clientX; wheel.y = event.clientY;
    } else {
      let dx = event.deltaX * unit, dy = event.deltaY * unit;
      if (event.shiftKey && !dx) { dx = dy; dy = 0; }
      wheel.dx += dx; wheel.dy += dy;
    }
    scheduleCamera();
  }
  // Touch on camera hosts (docs/prd/NAVIGATION.md step 4). One finger drags an object (after 4px) or pans from empty
  // space. Two fingers take the camera: any object drag already applied finishes as its normal Undo step, then the
  // pair pinches around its midpoint and pans with it. A third finger or a replaced pair rebases without a jump, and
  // lifting to one finger keeps panning until every finger is up. Geometry is read only at handoff and rebase.
  const touches = new Map(); let touchCamera = null;
  function rebaseTouch() {
    if (cameraQueue) { const next = cameraQueue; cameraQueue = null; setCamera(next, false, true); }
    const ids = [...touches.keys()].slice(0, 2);
    if (!ids.length || !world) { touchCamera = null; root?.removeAttribute('data-canvas-instance-panning'); return; }
    const points = ids.map(id => touches.get(id)), mid = { x: points.reduce((sum, p) => sum + p.x, 0) / points.length, y: points.reduce((sum, p) => sum + p.y, 0) / points.length };
    touchCamera = { ids, mid, distance: points.length > 1 ? Math.max(1, Math.hypot(points[0].x - points[1].x, points[0].y - points[1].y)) : null, camera: { ...cameraView }, frame: cameraFrame() };
    root.toggleAttribute('data-canvas-instance-panning', true);
  }
  function moveTouchCamera() {
    const active = touchCamera, points = active.ids.map(id => touches.get(id));
    if (points.some(point => !point)) { rebaseTouch(); return; }
    const mid = { x: points.reduce((sum, p) => sum + p.x, 0) / points.length, y: points.reduce((sum, p) => sum + p.y, 0) / points.length };
    const start = active.camera, limits = settings.camera;
    const scale = active.distance && points.length > 1 ? Math.min(limits.maxScale, Math.max(limits.minScale, start.scale * Math.hypot(points[0].x - points[1].x, points[0].y - points[1].y) / active.distance)) : start.scale;
    // The world point that was under the starting midpoint stays under the moving midpoint.
    const px = start.x + (active.mid.x - active.frame.left) / start.scale, py = start.y + (active.mid.y - active.frame.top) / start.scale;
    cameraQueue = { x: px - (mid.x - active.frame.left) / scale, y: py - (mid.y - active.frame.top) / scale, scale };
    scheduleCamera();
  }
  function touchDown(event) {
    if (touches.size >= 10 || native(event.target)) return;
    touches.set(event.pointerId, { x: event.clientX, y: event.clientY });
    try { root.setPointerCapture(event.pointerId); } catch { touches.delete(event.pointerId); return; }
    event.preventDefault();
    if (touches.size === 1) {
      const entry = entryAt(event.target);
      if (entry && !handleAt(event.target)) {
        finish(true); if (!selection.has(entry)) select(entry); entry.element.focus({ preventScroll: true });
        const active = begin(entry);
        if (active) { Object.assign(active, { pointerId: event.pointerId, x: event.clientX, y: event.clientY, started: false, touch: true }); gesture = active; return; }
      }
      // Empty space, a handle, or an object that cannot move (locked): one finger pans.
      finish(true); rebaseTouch(); return;
    }
    // A second finger takes the camera: keep what an object drag already applied, and cancel a marquee.
    if (gesture) finish(!!gesture.marquee);
    rebaseTouch();
  }
  function touchEnd(event) {
    if (!touches.delete(event.pointerId)) return false;
    if (touchCamera) rebaseTouch();
    if (root?.hasPointerCapture(event.pointerId)) root.releasePointerCapture(event.pointerId);
    return true;
  }
  function announceZoom(scale) {
    if (zoomNotice !== null) view.clearTimeout(zoomNotice);
    zoomNotice = view.setTimeout(() => { zoomNotice = null; if (alive && status) status.textContent = `Zoom ${Math.round(scale * 100)}%.`; }, 400);
  }
  function emit() {
    scheduleLabels();
    if (status) status.textContent = (settings.readOnly?'Read-only. ':'')+(editing ? `Editing ${editing.entry.name}. Done or Escape finishes.` : selection.size>1?`${selection.size} objects selected${[...selection].some(entry=>entry.group)?' (grouped)':''}${[...selection].some(entry=>entry.locked)?' ('+[...selection].filter(entry=>entry.locked).length+' locked)':''}` : selected ? `${selected.name}${selected.locked?' (locked)':''} selected` : focused ? 'Canvas focused' : 'Canvas ready');
    status?.classList.toggle('canvas-instance-status--editing',!!editing);
    const snapshot = state();
    for (const listener of [...subscribers]) {
      try { listener(snapshot); } catch (error) { view.reportError(error); }
    }
  }
  // Reading (DOM) order, like Tab. A group is one stop: stepping skips the rest of the current object's group.
  // Starting with nothing selected, ] picks the first object and [ the last; both wrap at the ends.
  function stepSelection(direction) {
    const order=[...owners.values()].filter(usable).sort((a,b)=>a.element.compareDocumentPosition(b.element)&view.Node.DOCUMENT_POSITION_FOLLOWING?-1:1);
    if(!order.length){status.textContent='No objects to select.';return;}
    const current=usable(selected)&&order.includes(selected)?selected:null,count=order.length,start=current?order.indexOf(current):-1;
    let next=null,wrapped=false;
    for(let step=1;step<=count&&!next;step++){
      const raw=current?start+direction*step:(direction>0?step-1:count-step),candidate=order[((raw%count)+count)%count];
      if(current&&(raw<0||raw>=count))wrapped=true;
      if(!current||candidate!==current&&!(current.group&&candidate.group===current.group))next=candidate;
    }
    if(!next)return;
    select(next);next.element.focus({preventScroll:true});
    status.textContent=`${next.adapter.name||'Object'} ${order.indexOf(next)+1} of ${count} selected${wrapped?direction>0?', back to the first':', back to the last':''}.`;
  }
  function select(entry) {
    selectEntries(entry?[entry]:[]);
  }
  function expandEntries(entries) {
    const groups=new Set(entries.map(entry=>entry.group).filter(Boolean)),expanded=new Set(entries);
    if(groups.size)for(const entry of owners.values())if(usable(entry)&&groups.has(entry.group))expanded.add(entry);
    return [...expanded];
  }
  function selectEntries(entries, primary=entries[0]??null, expand=true) {
    if(expand)entries=expandEntries(entries);
    for(const entry of selection)if(!entries.includes(entry))entry.element.removeAttribute('data-canvas-instance-selected');
    selection.clear();for(const entry of entries){selection.add(entry);entry.element.setAttribute('data-canvas-instance-selected','');}
    selected=selection.has(primary)?primary:entries[0]??null;
    root?.toggleAttribute('data-canvas-instance-multiple',selection.size>1);
    emit();
  }
  function toggle(entry) {
    const members=expandEntries([entry]);
    const entries=selection.has(entry)?[...selection].filter(item=>!members.includes(item)):[...selection,...members];
    selectEntries(entries,selected);
  }
  const actionEntries=action=>(action.groupItems??action.layerItems??action.lockItems??action.nameItems??action.resetItems??action.presenceItems??action.items)?.map(item=>item.entry)??[action.entry];
  // Shared style of a selection made only of unlocked shapes; null keys are mixed or do not apply.
  function shapeStyleView(){
    if(settings.readOnly||!settings.tools.shapes||!selection.size)return null;
    const entries=[...selection];if(entries.some(entry=>!usable(entry)||entry.locked||!entry.adapter.shapeStyle))return null;
    const styles=entries.map(entry=>entry.adapter.shapeStyle.read()),closed=styles.filter(style=>style.shape!=='line'&&style.shape!=='arrow'),rects=styles.filter(style=>style.shape==='rectangle');
    const common=(list,key)=>list.length&&list.every(style=>style[key]===list[0][key])?list[0][key]:null;
    return Object.freeze({ink:common(styles,'ink'),strokeWidth:common(styles,'strokeWidth'),fill:common(closed,'fill'),corners:common(rects,'corners'),canFill:closed.length>0,canRound:rects.length>0});
  }
  // Removes Alt-drag copies without leaving history: undo their presence action, then forget it.
  function discardCopies(action){
    if(!action||undo.at(-1)!==action)return;
    instance.execute('undo');if(redo.at(-1)===action)redo.pop();pruneAbsent();
  }
  function record(entry, before, source='move') {
    const after = capture(entry);
    if (JSON.stringify(before) === JSON.stringify(after)) return;
    pushAction({ entry, before, after },source);
  }
  // Reset (docs/prd/ORGANISATION.md step 3). Each object keeps the start state it had when registered. A reset is one
  // history action holding the before and after of every object it changes, so Undo restores exactly what was reset.
  // It changes the saved board (owner state and presence), so it is recorded through the change tracker.
  const resetSnapshot=entry=>({present:entry.present,locked:entry.locked,label:entry.label,layer:entry.layer,owner:entry.present?capture(entry):null});
  // The state a reset leaves an object in. Reset object returns one object to its start state. Reset canvas edits
  // removes visit-local objects that are not locked and returns the others to their start state; locked objects stay.
  function resetAfter(before,entry,mode){
    if(mode==='canvas'&&entry.created&&!before.locked)return {...before,present:false};
    if(mode==='canvas'&&entry.created)return before;
    return {...before,present:true,locked:entry.start.locked,label:null,layer:entry.start.layer,owner:entry.start.owner};
  }
  function applyResetStates(items){
    const presence=items.filter(({entry,state})=>entry.present!==state.present).map(({entry,state})=>({entry,present:state.present}));
    if(presence.length)applyPresence(presence);
    for(const {entry,state} of items){
      if(!entry.alive)continue;
      if(state.present&&state.owner)entry.adapter.restore(clone(state.owner));
      applyLock(entry,state.locked);
      entry.label=state.label;entry.layer=state.layer;
      if(state.present)entry.element.style.setProperty('z-index',String(state.layer+1));
    }
  }
  function pushAction(action, source) {
    undo.push(action);
    if (undo.length > 50) undo.shift();
    redo.length = 0;
    // Undone creations discarded by a branch must release their DOM/listeners.
    pruneAbsent();
    Object.assign(action,changes.commit(source));
  }
  function pruneAbsent() {
    for(const entry of [...owners.values()])if(!entry.present&&![...undo,...redo].some(item=>actionEntries(item).includes(entry)))entry.release();
  }
  function finish(cancel = false) {
    if (!gesture) return;
    const active = gesture; gesture = null;hideGuides();
    try {
      if(active.pending)return;
      if(active.pan){root?.removeAttribute('data-canvas-instance-panning');return;}
      if(active.marquee){
        active.overlay?.remove();
        if(cancel)selectEntries(active.previous.filter(usable),active.primary);
        else if(!active.started)selectEntries(active.additive?active.previous.filter(usable):[],active.primary);
        return;
      }
      if(!cancel&&active.pointerId!==undefined&&!active.started)return;
      const parts=active.items??[active];
      if(cancel&&active.altCopy){discardCopies(active.copyAction);return;}
      if(cancel){for(const part of parts)if(part.entry.alive)part.entry.adapter.restore(clone(part.before));}
      else if(parts.every(part=>usable(part.entry))){
        try{
          active.session.finish?.();
          if(active.items){
            const items=parts.map(part=>({entry:part.entry,before:part.before,after:capture(part.entry)}));
            if(new TextEncoder().encode(JSON.stringify(items.map(({before,after})=>({before,after})))).byteLength>131072)throw new RangeError('Selection history exceeds 128 KiB.');
            if(items.some(item=>JSON.stringify(item.before)!==JSON.stringify(item.after)))pushAction({entry:active.entry,items},active.kind?'transform':'move');
          }else record(active.entry,active.before,active.kind?'transform':'move');
          // Alt-drag: creation and final placement are one Undo step. Presence Undo removes the copies and Redo
          // returns them where they were dropped, so the separate move action is dropped.
          if(active.altCopy&&undo.at(-1)!==active.copyAction&&undo.at(-2)===active.copyAction)undo.pop();
        }catch(error){for(const part of parts)if(part.entry.alive)part.entry.adapter.restore(clone(part.before));throw error;}
      }else for(const part of parts)if(part.entry.alive)part.entry.adapter.restore(clone(part.before));
    } finally {
      // Touch contacts keep their capture: a finger that started an object drag may go on to steer the camera.
      if (active.pointerId !== undefined && !active.touch && root?.hasPointerCapture(active.pointerId)) root.releasePointerCapture(active.pointerId);
      emit();
    }
  }
  function finishEdit(focus = false, keepHistory = true) {
    if (!editing) return;
    const active=editing;editing=null;
    try {
      if(active.entry.alive){active.session.finish();if(keepHistory)record(active.entry,active.before,'text');}
    } finally {
      active.entry.element?.removeAttribute('data-canvas-instance-editing');
      if(done)done.hidden=true;
      if(usable(active.entry)&&active.entry.group)select(active.entry);else emit();
      if(focus&&usable(active.entry))active.entry.element.focus({preventScroll:true});
    }
  }
  function cancelCreation() {
    if(!creation)return;
    const pending=creation;creation=null;
    try{pending.cancel();}finally{emit();}
  }
  function startEdit(entry) {
    if(creation)return false;
    if(settings.readOnly||!settings.tools.text||!usable(entry)||entry.locked||typeof entry.adapter.beginEdit!=='function')return false;
    if(editing?.entry===entry)return true;
    finish(true);finishEdit();multiple=false;selectEntries([entry],entry,false);
    const before=capture(entry),session=entry.adapter.beginEdit();
    if(!session){select(entry);return false;}
    if(!(session.editor instanceof view.HTMLElement)||!entry.element.contains(session.editor)||typeof session.finish!=='function')throw new TypeError('Owner editor must be contained and finishable.');
    editing={entry,before,session};entry.element.setAttribute('data-canvas-instance-editing','');done.hidden=false;emit();
    if(session.focus)session.focus();else session.editor.focus({preventScroll:true});
    return true;
  }
  function beginOne(entry, kind = null, point = null) {
    if (settings.readOnly||!usable(entry)||entry.locked) return null;
    const method = kind ? entry.adapter.beginTransform : entry.adapter.beginMove;
    if (typeof method !== 'function') return null;
    const before = capture(entry), session = method.call(entry.adapter,kind,point);
    if (!session) return null;
    if (kind) {
      if (typeof session.pointer !== 'function' || typeof session.step !== 'function') throw new TypeError('Owner transform needs pointer and keyboard methods.');
      return { entry, before, session, kind, dx: 0, dy: 0 };
    }
    if (typeof session.move !== 'function') return null;
    const limits = session.limits;
    if (!limits || !['left','right','top','bottom'].every(key => typeof limits[key] === 'number' && !Number.isNaN(limits[key])) || limits.left > limits.right || limits.top > limits.bottom) {
      throw new TypeError('Owner movement needs ordered screen-space limits.');
    }
    return { entry, before, session, kind: null, dx: 0, dy: 0 };
  }
  function begin(entry,kind=null,point=null) {
    if(selection.size<2)return beginOne(entry,kind,point);
    if(kind||!selection.has(entry))return null;
    const items=[...selection].map(member=>beginOne(member));
    if(items.some(item=>!item))return null;
    if(new TextEncoder().encode(JSON.stringify(items.map(item=>item.before))).byteLength>65536)return null;
    const limits={left:Math.max(...items.map(item=>item.session.limits.left)),right:Math.min(...items.map(item=>item.session.limits.right)),top:Math.max(...items.map(item=>item.session.limits.top)),bottom:Math.min(...items.map(item=>item.session.limits.bottom))};
    if(limits.left>0||limits.right<0||limits.top>0||limits.bottom<0)return null;
    return {entry,items,kind:null,dx:0,dy:0,session:{limits,
      move(dx,dy){for(const item of items)item.session.move(dx,dy);},
      finish(){for(const item of items)item.session.finish?.();},
    }};
  }
  // Snapping (docs/prd/EDITING-PRECISION.md). Pointer drags only: keyboard nudges stay exact. Geometry is read once,
  // at the drag's first movement, so nothing is measured while moving. `scale` is the camera's: the snap distance stays
  // in screen pixels and the grid in world units.
  const snapDistance = 6, gridSize = 24, gridOffset = 12, snapPeers = 80;
  function snapContext(active, scale = 1) {
    const entries = (active.items ?? [active]).map(item => item.entry);
    const rects = entries.map(entry => entry.element.getBoundingClientRect());
    const left = Math.min(...rects.map(r => r.left)), top = Math.min(...rects.map(r => r.top));
    const right = Math.max(...rects.map(r => r.right)), bottom = Math.max(...rects.map(r => r.bottom));
    const peers = [...owners.values()].filter(entry => usable(entry) && !entries.includes(entry)).slice(0, snapPeers)
      .map(entry => entry.element.getBoundingClientRect()).filter(r => r.width > 0 && r.height > 0);
    const area = root.getBoundingClientRect(), grid = world ? world.getBoundingClientRect() : null;
    // Guide lines snap like peer edges. snapAxis only uses them when align snapping is on.
    const guideXs = guideLines.x.map(value => area.left + root.clientLeft + value), guideYs = guideLines.y.map(value => area.top + root.clientTop + value);
    return { left, top, width: right - left, height: bottom - top, scale, peers,
      // Grid dots sit on the world's 24px lattice: its origin is the world element's drawn top-left.
      gridX: grid ? grid.left : area.left + root.clientLeft, gridY: grid ? grid.top : area.top + root.clientTop,
      xs: [...peers.flatMap(r => [r.left, r.left + r.width / 2, r.right]), ...guideXs], ys: [...peers.flatMap(r => [r.top, r.top + r.height / 2, r.bottom]), ...guideYs],
      originX: area.left + root.clientLeft, originY: area.top + root.clientTop };
  }
  function snapAxis(start, size, movement, lines, origin, scale, minimum, maximum) {
    const fits = correction => movement + correction >= minimum - .001 && movement + correction <= maximum + .001;
    let best = snapDistance + .01, correction = 0, target = null;
    // Align: the selection's start, centre or end meets a peer's start, centre or end.
    if (settings.snapping.align) for (const anchor of [start + movement, start + movement + size / 2, start + movement + size]) {
      for (const line of lines) { const delta = line - anchor; if (Math.abs(delta) < best && fits(delta)) { best = Math.abs(delta); correction = delta; target = line; } }
    }
    // Grid: otherwise the selection's start meets the nearest background dot (12px into each 24px tile).
    if (target === null && settings.snapping.grid) {
      const point = (start + movement - origin) / scale, delta = (Math.round((point - gridOffset) / gridSize) * gridSize + gridOffset - point) * scale;
      if (fits(delta)) { correction = delta; target = start + movement + delta; }
    }
    return [movement + correction, target];
  }
  function snapMove(active, dx, dy) {
    const context = active.snap ??= snapContext(active, cameraView.scale), limits = active.session.limits;
    const [x, targetX] = snapAxis(context.left, context.width, dx, context.xs, context.gridX, context.scale, limits.left, limits.right);
    const [y, targetY] = snapAxis(context.top, context.height, dy, context.ys, context.gridY, context.scale, limits.top, limits.bottom);
    return { x, y, targetX, targetY };
  }
  // Guides: two alignment lines and two gap guides per host, reused across drags, pointer-inert and hidden from
  // assistive technology (status and the inspector carry the same information). Never part of saved data.
  let guides = null;
  function guideNodes() {
    if (guides) return guides;
    const make = (className, label) => {
      const node = root.ownerDocument.createElement('div');node.className = className;node.setAttribute('aria-hidden', 'true');node.hidden = true;
      if (label) node.append(root.ownerDocument.createElement('span'));root.append(node);return node;
    };
    guides = { x: make('canvas-instance-guide canvas-instance-guide--x'), y: make('canvas-instance-guide canvas-instance-guide--y'),
      gapX: make('canvas-instance-gap canvas-instance-gap--x', true), gapY: make('canvas-instance-gap canvas-instance-gap--y', true) };
    return guides;
  }
  function hideGuides() {
    if (guides) for (const node of Object.values(guides)) node.hidden = true;
    if (guideSnap.x !== null || guideSnap.y !== null) { guideSnap = { x: null, y: null }; publishGuides(); }
  }
  // The nearest non-overlapping gap to a peer that shares the other axis, in screen pixels (to a tenth, up to 1000).
  function nearestGap(moving, peers, axis) {
    const [start, end, crossStart, crossEnd] = axis === 'x' ? ['left', 'right', 'top', 'bottom'] : ['top', 'bottom', 'left', 'right'];
    let best = null;
    for (const peer of peers) {
      if (peer[crossEnd] <= moving[crossStart] || peer[crossStart] >= moving[crossEnd]) continue;
      for (const [from, to] of [[moving[end], peer[start]], [peer[end], moving[start]]]) {
        const gap = to - from;
        if (gap > .05 && gap <= 1000 && (!best || gap < best.gap)) best = { gap, from, cross: (Math.max(peer[crossStart], moving[crossStart]) + Math.min(peer[crossEnd], moving[crossEnd])) / 2 };
      }
    }
    return best;
  }
  function showGuides(active, snapped) {
    const context = active.snap, limits = active.session.limits, nodes = guideNodes();
    const dx = Math.max(limits.left, Math.min(limits.right, snapped.x)), dy = Math.max(limits.top, Math.min(limits.bottom, snapped.y));
    const place = (node, styles) => { node.hidden = false; Object.assign(node.style, styles); };
    if (guideListeners.size) {
      const next = { x: snapped.targetX === null ? null : snapped.targetX - context.originX, y: snapped.targetY === null ? null : snapped.targetY - context.originY };
      if (next.x !== guideSnap.x || next.y !== guideSnap.y) { guideSnap = next; publishGuides(); }
    }
    if (snapped.targetX === null) nodes.x.hidden = true; else place(nodes.x, { left: snapped.targetX - context.originX + 'px' });
    if (snapped.targetY === null) nodes.y.hidden = true; else place(nodes.y, { top: snapped.targetY - context.originY + 'px' });
    const moving = { left: context.left + dx, top: context.top + dy, right: context.left + context.width + dx, bottom: context.top + context.height + dy };
    const label = value => String(Math.round(value * 10) / 10);
    const gapX = nearestGap(moving, context.peers, 'x'), gapY = nearestGap(moving, context.peers, 'y');
    if (!gapX) nodes.gapX.hidden = true;
    else { place(nodes.gapX, { left: gapX.from - context.originX + 'px', top: gapX.cross - context.originY + 'px', width: gapX.gap + 'px' }); nodes.gapX.firstChild.textContent = label(gapX.gap); }
    if (!gapY) nodes.gapY.hidden = true;
    else { place(nodes.gapY, { top: gapY.from - context.originY + 'px', left: gapY.cross - context.originX + 'px', height: gapY.gap + 'px' }); nodes.gapY.firstChild.textContent = label(gapY.gap); }
  }
  // One pointer-drag step: Shift after the drag starts locks the dominant axis (chosen after 4px from where Shift
  // took effect, anchored at the last applied position); snapping then works only along that axis, and Alt bypasses it.
  function dragTo(active, event, dx, dy) {
    let x = dx, y = dy, snapX = true, snapY = true;
    if (event.shiftKey) {
      const lock = active.constraint ??= { x: active.lastX ?? 0, y: active.lastY ?? 0, rawX: dx, rawY: dy, axis: null };
      const ddx = dx - lock.rawX, ddy = dy - lock.rawY;
      if (!lock.axis && Math.hypot(ddx, ddy) > 4) {
        lock.axis = Math.abs(ddx) >= Math.abs(ddy) ? 'x' : 'y';
        status.textContent = `${lock.axis === 'x' ? 'Horizontal' : 'Vertical'} movement constrained. Release Shift for free movement.`;
      }
      x = lock.axis === 'x' ? lock.x + ddx : lock.x; y = lock.axis === 'y' ? lock.y + ddy : lock.y;
      snapX = lock.axis === 'x'; snapY = lock.axis === 'y';
    } else if (active.constraint) { active.constraint = null; status.textContent = 'Free movement.'; }
    // Alt held to start a copy keeps snapping; Alt during an ordinary drag bypasses it.
    if (!(event.altKey && !active.altCopy) && (settings.snapping.align || settings.snapping.grid)) {
      // Never let Align or Grid pull a locked coordinate away; the perpendicular guide hides.
      const snapped = snapMove(active, x, y);
      if (snapX) x = snapped.x; if (snapY) y = snapped.y;
      move(active, x, y); showGuides(active, { x, y, targetX: snapX ? snapped.targetX : null, targetY: snapY ? snapped.targetY : null });
    } else { hideGuides(); move(active, x, y); }
    const limits = active.session.limits;
    active.lastX = Math.max(limits.left, Math.min(limits.right, x)); active.lastY = Math.max(limits.top, Math.min(limits.bottom, y));
  }
  function move(active, dx, dy) {
    const limits = active.session.limits;
    active.session.move(Math.max(limits.left, Math.min(limits.right, dx)), Math.max(limits.top, Math.min(limits.bottom, dy)));
  }
  const entryAt = target => {
    for (let element = target; element && element !== root; element = element.parentElement) {
      if (owners.has(element)) return owners.get(element);
    }
    return null;
  };
  const handleAt = target => {
    const handle = target?.closest?.('[data-canvas-instance-handle]');
    const entry = handle && entryAt(handle);
    return entry && handle.parentElement === entry.element && typeof entry.adapter.beginTransform === 'function' ? handle : null;
  };
  const native = target => {
    const control = target?.closest?.(nativeControl);
    return control && control !== handleAt(target);
  };
  function onFocus(event) {
    focused = true;
    const entry = entryAt(event.target);
    if (entry && !native(event.target)&&!selection.has(entry)&&!multiple) select(entry);
    emit();
  }
  function onBlur(event) {
    focused = root.contains(event.relatedTarget);
    if(editing&&!editing.session.editor.contains(event.relatedTarget)&&event.relatedTarget!==done)finishEdit();
    if (!focused) {cancelCreation();finish(gesture?.pointerId !== undefined);if(handSpace){handSpace=false;syncHand();}}
    emit();
  }
  function onPointer(event) {
    if(creation)return;
    if(editing){
      if(done.contains(event.target)){event.preventDefault();return;}
      if(editing.session.editor.contains(event.target))return;
      finishEdit();
    }
    if (event.pointerType === 'touch') { if (world) touchDown(event); return; }
    if (event.button !== 0 || !event.isPrimary || native(event.target)) return;
    finish(true);
    // Hand pans even when the drag starts over an object, and never moves it.
    if (world && (handTool || handSpace)) {
      gesture = { pan: true, pointerId: event.pointerId, x: event.clientX, y: event.clientY, camera: { ...cameraView }, started: true };
      try { root.setPointerCapture(event.pointerId); } catch { gesture = null; return; }
      root.toggleAttribute('data-canvas-instance-panning', true); root.focus({ preventScroll: true }); event.preventDefault(); return;
    }
    const entry = entryAt(event.target);
    if(entry&&!handleAt(event.target)&&(event.shiftKey||multiple)){
      toggle(entry);(selection.has(entry)?entry.element:root).focus({preventScroll:true});event.preventDefault();return;
    }
    if(!entry){
      if(event.target!==root&&event.target!==world)return;
      const rect=root.getBoundingClientRect(),left=rect.left+root.clientLeft,top=rect.top+root.clientTop;
      const bounds={left,top,right:left+root.clientWidth,bottom:top+root.clientHeight};
      gesture={marquee:true,pointerId:event.pointerId,x:Math.max(bounds.left,Math.min(bounds.right,event.clientX)),y:Math.max(bounds.top,Math.min(bounds.bottom,event.clientY)),started:false,bounds,previous:[...selection],primary:selected,additive:event.shiftKey,candidates:[...owners.values()].filter(usable).map(entry=>({entry,rect:entry.element.getBoundingClientRect().toJSON()}))};
      root.focus({preventScroll:true});
      try{root.setPointerCapture(event.pointerId);}catch{finish(true);return;}
      event.preventDefault();emit();return;
    }
    if(!selection.has(entry))select(entry);
    const handle = handleAt(event.target);
    (handle || entry.element).focus({ preventScroll: true });
    // Alt/Option held before a mouse or pen drag arms a copy; it is made once the pointer moves 4px.
    if(!handle&&event.altKey&&event.pointerType!=='touch'&&state().canDuplicate){
      gesture={pending:true,pointerId:event.pointerId,x:event.clientX,y:event.clientY,started:false};
      try{root.setPointerCapture(event.pointerId);}catch{gesture=null;return;}
      event.preventDefault();return;
    }
    const active = begin(entry,handle?.dataset.canvasInstanceHandle || null,{ clientX:event.clientX,clientY:event.clientY });
    if (!active) return;
    Object.assign(active, { pointerId: event.pointerId, x: event.clientX, y: event.clientY, started: false });
    gesture = active;
    root.setPointerCapture(event.pointerId);
    event.preventDefault();
  }
  function onMove(event) {
    if (event.pointerType === 'touch' && touches.has(event.pointerId)) {
      touches.set(event.pointerId, { x: event.clientX, y: event.clientY }); event.preventDefault();
      if (touchCamera) { moveTouchCamera(); return; }
    }
    if (!gesture || event.pointerId !== gesture.pointerId) return;
    if (gesture.pan) {
      const start = gesture.camera;
      cameraQueue = { x: start.x - (event.clientX - gesture.x) / start.scale, y: start.y - (event.clientY - gesture.y) / start.scale, scale: start.scale };
      scheduleCamera(); event.preventDefault(); return;
    }
    if(gesture.marquee){
      const active=gesture,b=active.bounds;
      const x=Math.max(b.left,Math.min(b.right,event.clientX)),y=Math.max(b.top,Math.min(b.bottom,event.clientY));
      if(!active.started&&Math.hypot(x-active.x,y-active.y)<4)return;
      active.started=true;
      const left=Math.min(active.x,x),top=Math.min(active.y,y),right=Math.max(active.x,x),bottom=Math.max(active.y,y);
      if(!active.overlay){active.overlay=root.ownerDocument.createElement('div');active.overlay.className='canvas-instance-marquee';active.overlay.setAttribute('aria-hidden','true');root.append(active.overlay);}
      Object.assign(active.overlay.style,{left:left-b.left+'px',top:top-b.top+'px',width:right-left+'px',height:bottom-top+'px'});
      const hits=active.candidates.filter(({entry,rect:r})=>usable(entry)&&r.width>0&&r.height>0&&r.right>=left&&r.left<=right&&r.bottom>=top&&r.top<=bottom).map(item=>item.entry);
      const entries=expandEntries([...new Set([...(active.additive?active.previous.filter(usable):[]),...hits])]);
      if(entries.length!==selection.size||entries.some(entry=>!selection.has(entry)))selectEntries(entries);
      event.preventDefault();return;
    }
    if(gesture.pending){
      if(Math.hypot(event.clientX-gesture.x,event.clientY-gesture.y)<4)return;
      const armed=gesture;gesture=null;
      let copied;try{copied=duplicate(0);}catch(error){if(root?.hasPointerCapture(armed.pointerId))root.releasePointerCapture(armed.pointerId);view.reportError(error);return;}
      const copy=copied.ok?begin(selected):null;
      if(!copy){if(copied.ok)discardCopies(undo.at(-1));if(root?.hasPointerCapture(armed.pointerId))root.releasePointerCapture(armed.pointerId);emit();return;}
      Object.assign(copy,{pointerId:armed.pointerId,x:armed.x,y:armed.y,started:true,altCopy:true,copyAction:undo.at(-1)});gesture=copy;
    }
    if (!(gesture.items??[gesture]).every(item=>usable(item.entry))) { finish(true); return; }
    const dx = event.clientX - gesture.x, dy = event.clientY - gesture.y;
    if (!gesture.kind && !gesture.started && Math.hypot(dx,dy) < 4) return;
    gesture.started = true;
    try{
      if (gesture.kind) gesture.session.pointer(dx,dy,event.shiftKey);
      // Alt/Option bypasses snapping for as long as it is held.
      else dragTo(gesture, event, dx, dy);
      scheduleLabels();
    }
    catch(error){finish(true);view.reportError(error);}
  }
  function onPointerEnd(event) {
    const touched = event.pointerType === 'touch' && touchEnd(event);
    if (event.pointerId === gesture?.pointerId) finish(event.type !== 'pointerup');
    else if (touched && !touches.size) emit();
  }
  function onKey(event) {
    if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
    if(creation)return;
    if(gesture?.marquee){
      if(event.key==='Escape'||event.key==='Tab'){finish(true);if(event.key==='Escape')event.preventDefault();}
      else if(!['Shift','Control','Meta','Alt'].includes(event.key))event.preventDefault();
      return;
    }
    if(editing){
      if(event.key==='Escape'||(event.key==='Enter'&&(event.ctrlKey||event.metaKey))){event.preventDefault();finishEdit(true);}
      return;
    }
    if(native(event.target))return;
    if(clipboard&&(event.ctrlKey||event.metaKey)&&!event.altKey&&!event.shiftKey&&['c','v'].includes(event.key.toLowerCase())){
      event.preventDefault();if(!event.repeat){
        const command=event.key.toLowerCase()==='c'?'copy':'paste';
        try{const response=execute(command);if(!response.ok)status.textContent=response.reason==='bounds'?'The complete selection cannot fit within this canvas.':command==='copy'?'This selection cannot be copied.':'No paste is available, or the canvas object limit would be exceeded.';}catch(error){status.textContent='Could not '+command+': '+error.message;}
      }return;
    }
    if((event.ctrlKey||event.metaKey)&&!event.altKey&&event.key.toLowerCase()==='g'){
      event.preventDefault();if(!event.repeat)execute(event.shiftKey?'ungroup':'group');return;
    }
    if((event.ctrlKey||event.metaKey)&&!event.altKey&&!event.shiftKey&&event.key.toLowerCase()==='a'){
      event.preventDefault();if(!event.repeat)execute('select-all');return;
    }
    // Camera keys on camera hosts: H Hand, V Select, + / - zoom by 1.2x, 0 returns to 100%, Shift+1 Fit all,
    // Shift+2 Zoom to selection. Space held is a temporary Hand.
    if(world&&!event.ctrlKey&&!event.metaKey&&!event.altKey&&!gesture){
      const by=['+','='].includes(event.key)?1.2:['-','_'].includes(event.key)?1/1.2:null;
      if(by){event.preventDefault();cameraCommand('zoom',{by});return;}
      if(event.key==='0'&&!event.shiftKey){event.preventDefault();cameraCommand('zoom',{to:1});return;}
      if(event.shiftKey&&['Digit1','Digit2'].includes(event.code)){event.preventDefault();if(!event.repeat)cameraCommand(event.code==='Digit1'?'fit':'zoom-to-selection');return;}
      if(!event.shiftKey&&['h','v'].includes(event.key.toLowerCase())){event.preventDefault();if(!event.repeat)setHand(event.key.toLowerCase()==='h');return;}
      if(event.key===' '){event.preventDefault();if(!handSpace){handSpace=true;syncHand();emit();}return;}
    }
    // [ and ] select the previous or next object in reading order (docs/prd/EDITING-PRECISION.md).
    if(!event.ctrlKey&&!event.metaKey&&!event.altKey&&['[',']'].includes(event.key)){
      event.preventDefault();if(!event.repeat&&!gesture)stepSelection(event.key===']'?1:-1);return;
    }
    if(!event.shiftKey&&!event.altKey&&((!event.ctrlKey&&!event.metaKey&&['Delete','Backspace'].includes(event.key))||((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='d'))){
      const command=['Delete','Backspace'].includes(event.key)?'delete':'duplicate';event.preventDefault();if(!event.repeat)execute(command);return;
    }
    const entry = entryAt(event.target);
    if(entry&&event.key==='Enter'&&event.shiftKey&&!event.ctrlKey&&!event.metaKey&&!event.altKey&&!event.repeat){if(gesture?.pointerId!==undefined)return;finish();toggle(entry);event.preventDefault();return;}
    if (entry&&!selection.has(entry)&&!multiple) select(entry);
    if(entry&&!handleAt(event.target)&&!event.repeat&&!event.ctrlKey&&!event.metaKey&&!event.altKey&&!event.shiftKey&&['Enter','F2'].includes(event.key)){
      if(startEdit(entry))event.preventDefault();return;
    }
    if (event.key === 'Escape') {
      if (gesture) finish(true); else {multiple=false;select(null);setHand(false,true);}
      event.preventDefault();return;
    }
    if ((event.ctrlKey || event.metaKey) && !event.altKey && ['z','y'].includes(event.key.toLowerCase())) {
      event.preventDefault();
      if (!event.repeat) execute(event.key.toLowerCase() === 'y' || event.shiftKey ? 'redo' : 'undo');
      return;
    }
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const delta = { ArrowLeft: [-1,0], ArrowRight: [1,0], ArrowUp: [0,-1], ArrowDown: [0,1] }[event.key];
    // With nothing selected, arrows pan a camera host by 50 screen pixels.
    if (delta && world && !selected && !gesture) { event.preventDefault(); setCamera({ x: cameraView.x + delta[0] * 50 / cameraView.scale, y: cameraView.y + delta[1] * 50 / cameraView.scale, scale: cameraView.scale }); return; }
    if (!delta || !selected || gesture?.pointerId !== undefined || (entry&&!selection.has(entry))) return;
    const kind = handleAt(event.target)?.dataset.canvasInstanceHandle || null;
    if (gesture && (gesture.key !== event.key || gesture.kind !== kind || gesture.entry !== selected)) finish();
    if (!gesture) { gesture = begin(selected,kind); if (!gesture) return; gesture.key = event.key; }
    event.preventDefault();
    try{
      if (kind) { gesture.session.step(delta[0] || delta[1],event.shiftKey);return; }
      const step = event.shiftKey ? 10 : 1;
      gesture.dx += delta[0] * step; gesture.dy += delta[1] * step;
      move(gesture, gesture.dx, gesture.dy);
    }catch(error){finish(true);view.reportError(error);}
  }
  function onKeyUp(event) {
    if (event.key === ' ' && handSpace) { handSpace = false; syncHand(); emit(); }
    if (gesture?.key === event.key) finish();
  }
  function onContext() { cancelCreation();finish(true); }
  function onDoubleClick(event) {
    if(event.shiftKey||multiple)return;
    // Pointer capture routes clicks to the host; recover the visible object.
    const target=event.target===root?root.ownerDocument.elementFromPoint(event.clientX,event.clientY):event.target;
    if(!native(target)&&!handleAt(target)&&startEdit(entryAt(target)))event.preventDefault();
  }
  function onClick(event) { if(editing&&done.contains(event.target))finishEdit(true); }
  function arrange(command) {
    const distribute=command.startsWith('distribute-'),horizontal=['align-left','align-center','align-right','distribute-horizontal'].includes(command);
    if(!arrangeEligible(distribute?3:2))return result(false,'unsupported');
    const items=[...selection].map(entry=>beginOne(entry));
    if(items.some(item=>!item))return result(false,'unsupported');
    if(new TextEncoder().encode(JSON.stringify(items.map(item=>item.before))).byteLength>65536)return result(false,'resource-limit');
    // All owner sessions, bounds and visible geometry are read before any write.
    for(const item of items){item.rect=item.entry.element.getBoundingClientRect();if(!['left','right','top','bottom','width','height'].every(key=>Number.isFinite(item.rect[key]))||item.rect.width<=0||item.rect.height<=0)return result(false,'unsupported');}
    const start=horizontal?'left':'top',end=horizontal?'right':'bottom',size=horizontal?'width':'height';
    const first=Math.min(...items.map(item=>item.rect[start])),last=Math.max(...items.map(item=>item.rect[end]));
    if(distribute){
      const sorted=[...items].sort((a,b)=>a.rect[start]-b.rect[start]);
      const gap=(last-first-items.reduce((sum,item)=>sum+item.rect[size],0))/(items.length-1);
      if(gap<0)return result(false,'overlap');
      let position=first;for(const item of sorted){item.delta=position-item.rect[start];position+=item.rect[size]+gap;}
    }else for(const item of items){
      item.delta=['align-left','align-top'].includes(command)?first-item.rect[start]:['align-right','align-bottom'].includes(command)?last-item.rect[end]:(first+last-item.rect[start]-item.rect[end])/2;
    }
    for(const item of items){
      item.dx=horizontal?item.delta:0;item.dy=horizontal?0:item.delta;
      const l=item.session.limits;
      if(item.dx<l.left-1e-6||item.dx>l.right+1e-6||item.dy<l.top-1e-6||item.dy>l.bottom+1e-6)return result(false,'bounds');
    }
    if(items.every(item=>Math.abs(item.delta)<.01)){emit();return result(true);}
    try{
      for(const item of items)item.session.move(item.dx,item.dy);
      for(const item of items)item.session.finish?.();
      const snapshots=items.map(item=>({entry:item.entry,before:item.before,after:capture(item.entry)}));
      if(new TextEncoder().encode(JSON.stringify(snapshots.map(({before,after})=>({before,after})))).byteLength>131072)throw new RangeError('Selection history exceeds 128 KiB.');
      if(snapshots.some(item=>JSON.stringify(item.before)!==JSON.stringify(item.after)))pushAction({entry:selected,items:snapshots},command);
    }catch(error){for(const item of items)if(item.entry.alive)item.entry.adapter.restore(clone(item.before));throw error;}
    emit();status.textContent=distribute?'Selection spaced evenly.':'Selection aligned.';return result(true);
  }
  function execute(command, value) {
    if (!alive) return result(false,'destroyed');
    if (command === 'cancel') { cancelCreation();finishEdit();finish(true);return result(true); }
    if (command === 'finish-edit') { finishEdit(true);return result(true); }
    // Viewing, not editing: camera commands work read-only and while editing, but not during a gesture.
    if (['camera','zoom','fit','zoom-to-selection','hand'].includes(command)) return cameraCommand(command, value);
    if(settings.readOnly&&!['cancel','finish-edit','contain','select-all','copy'].includes(command))return result(false,'read-only');
    const feature=command==='erase'?'delete':['copy','paste'].includes(command)?'clipboard':['group','ungroup'].includes(command)?'group':command.startsWith('align-')||command.startsWith('distribute-')?'arrange':['bring-forward','bring-front','send-backward','send-back'].includes(command)?'layers':['undo','redo'].includes(command)?'history':command==='image-description'?'image':command==='paper-color'?'paperColor':command==='shape-style'?'shapes':command==='edit'?'text':['lock','delete','duplicate'].includes(command)?command:null;
    if(feature&&!settings.tools[feature])return result(false,'disabled');
    if(command==='text-style'&&!settings.tools.text)return result(false,'disabled');
    if(command==='rename'&&!settings.tools.layers)return result(false,'disabled');
    if((command==='reset-object'||command==='reset-canvas')&&!settings.tools.layers)return result(false,'disabled');
    if (command === 'edit') {const ok=startEdit(selected);return result(ok,ok?null:'unsupported');}
    if(editing||creation)return result(false,'busy');
    if (gesture) return result(false,'busy');
    if(command==='text-style'){
      try{resolveTextStyle(defaultTextStyle,value?.field,value?.value);}catch{return result(false,'invalid-style');}
      const entries=[...selection];
      if(!entries.length||entries.some(entry=>!usable(entry)||entry.locked||!entry.adapter.textStyle))return result(false,'unsupported');
      if(value.field==='weight'&&entries.some(entry=>!entry.adapter.textStyle.read()?.weights.includes(value.value)))return result(false,'unsupported');
      const items=entries.map(entry=>({entry,before:capture(entry)}));
      if(new TextEncoder().encode(JSON.stringify(items.map(i=>i.before))).byteLength>65536)return result(false,'resource-limit');
      try{
        const plans=entries.map(entry=>entry.adapter.textStyle.prepare(value.field,value.value));
        if(plans.some(plan=>typeof plan?.apply!=='function'||typeof plan?.finish!=='function'))return result(false,'unsupported');
        for(const plan of plans)plan.apply();for(const plan of plans)plan.finish();
        for(const item of items)item.after=capture(item.entry);
        if(new TextEncoder().encode(JSON.stringify(items.map(({before,after})=>({before,after})))).byteLength>131072)throw new RangeError('Selection history exceeds 128 KiB.');
        if(items.some(item=>JSON.stringify(item.before)!==JSON.stringify(item.after)))pushAction({items},'text-style');
      }catch(error){for(const item of items)item.entry.adapter.restore(clone(item.before));emit();throw error;}
      emit();return result(true);
    }
    if(command==='inspect'){
      const entries=[...selection];
      if(!entries.length||entries.some(entry=>!usable(entry)||entry.locked||!entry.adapter.geometry))return result(false,'unsupported');
      const geometries=entries.map(entry=>entry.adapter.geometry.read());
      const plan=planInspector(geometries,value?.field,value?.value);if(!plan)return result(false,'bounds');
      if(plan.every((target,index)=>['centerX','centerY','scale','angle'].every(key=>Math.abs(target[key]-geometries[index][key])<1e-5)))return result(true);
      const items=entries.map(entry=>({entry,before:capture(entry)}));
      if(new TextEncoder().encode(JSON.stringify(items.map(i=>i.before))).byteLength>65536)return result(false,'resource-limit');
      try{
        const apply=entries.map((entry,index)=>entry.adapter.geometry.prepare(plan[index]));
        if(apply.some(fn=>typeof fn!=='function'))return result(false,'unsupported');
        for(const fn of apply)fn();
        for(const item of items)item.after=capture(item.entry);
        if(new TextEncoder().encode(JSON.stringify(items.map(({before,after})=>({before,after})))).byteLength>131072)throw new RangeError('Selection history exceeds 128 KiB.');
        if(items.some(item=>JSON.stringify(item.before)!==JSON.stringify(item.after)))pushAction({items},'transform');
      }catch(error){for(const item of items)item.entry.adapter.restore(clone(item.before));emit();throw error;}
      emit();return result(true);
    }
    if(command==='group'||command==='ungroup'){
      if(!(command==='group'?state().canGroup:state().canUngroup)||command==='group'&&!begin(selected))return result(false,'unsupported');
      const after=command==='group'?++groupSerial:null,groupItems=[...selection].filter(entry=>command==='group'||entry.group).map(entry=>({entry,before:entry.group,after}));
      for(const item of groupItems)item.entry.group=after;
      pushAction({groupItems,selection:[...selection]},command);selectEntries([...selection]);return result(true);
    }
    if(['align-left','align-center','align-right','align-top','align-middle','align-bottom','distribute-horizontal','distribute-vertical'].includes(command))return arrange(command);
    if(['bring-forward','send-backward','bring-front','send-back'].includes(command)){
      const plan=layerPlan(command);if(!plan)return result(false,'unsupported');
      if(plan.changed){
        const layerItems=plan.before.map(entry=>({entry,before:entry.layer,beforeZ:entry.element.style.getPropertyValue('z-index'),beforePriority:entry.element.style.getPropertyPriority('z-index'),after:plan.after.indexOf(entry)}));
        applyLayers(plan.after);pushAction({layerItems,selection:[...selection]},command);
      }
      emit();status.textContent=plan.changed?'Selection layer order changed.':'Selection is already at this layer boundary.';return result(true);
    }
    if(command==='reset-object'||command==='reset-canvas'){
      // Reset object: the selection returns to its start states. Reset canvas edits: visit-local objects go away and
      // the rest return to their start states (locked visit-local objects stay). One Undo step either way.
      const mode=command==='reset-object'?'object':'canvas';
      const targets=mode==='object'?[...selection].filter(usable):[...owners.values()].filter(usable);
      if(!targets.length)return result(false,'unsupported');
      const items=[];
      for(const entry of targets){
        const before=resetSnapshot(entry),after=resetAfter(before,entry,mode);
        if(JSON.stringify(before)!==JSON.stringify(after))items.push({entry,before,after});
      }
      if(!items.length){emit();return result(true);}
      if(new TextEncoder().encode(JSON.stringify(items.map(({before,after})=>({before,after})))).byteLength>131072)return result(false,'resource-limit');
      const beforeSelection=[...selection];
      applyResetStates(items.map(({entry,after})=>({entry,state:after})));
      const afterSelection=beforeSelection.filter(usable);
      pushAction({resetItems:items,beforeSelection,afterSelection},'reset');
      selectEntries(afterSelection);
      status.textContent=mode==='object'?'Selection reset to its start state.':`${items.length} change${items.length===1?'':'s'} reset. Undo restores them.`;
      emit();return result(true);
    }
    if(command==='rename'){
      // Visit-local display name for one object (docs/prd/ORGANISATION.md). Null restores the type name. Read-only
      // canvases and locked objects refuse; a change is one Undo step and never dirties the board.
      if(!value||Object.getPrototypeOf(value)!==Object.prototype||!Object.hasOwn(value,'id')||!Object.hasOwn(value,'name'))return result(false,'unsupported');
      const entry=[...owners.values()].find(item=>item.id===value.id);
      if(!entry||!usable(entry)||entry.locked)return result(false,'unsupported');
      const next=normalizeLabel(value.name);if(next===undefined)return result(false,'invalid-name');
      if(next===entry.label)return result(true);
      const item={entry,before:entry.label,after:next};entry.label=next;
      undo.push({nameItems:[item],selection:[...selection]});if(undo.length>50)undo.shift();redo.length=0;
      emit();return result(true);
    }
    if(command==='lock'){
      if(!state().canLock||value!==undefined&&typeof value!=='boolean')return result(false,'unsupported');
      const after=value??(state().selectionLocked!==true),items=[...selection].map(entry=>({entry,before:entry.locked,after}));
      if(items.some(item=>item.before!==item.after)){for(const item of items)applyLock(item.entry,after);pushAction({lockItems:items},'lock');}
      emit();return result(true);
    }
    if(command==='delete'){
      if(!state().canDelete)return result(false,'unsupported');
      const entries=[...selection];applyPresence(entries.map(entry=>({entry,present:false})));
      pushAction({presenceItems:entries.map(entry=>({entry,before:true,after:false})),beforeSelection:entries,afterSelection:[]},'delete');
      select(null);root.focus({preventScroll:true});status.textContent=`${entries.length} object${entries.length===1?'':'s'} deleted. Undo restores the selection.`;return result(true);
    }
    if(command==='erase'){
      // Stroke eraser: remove whole created, unlocked, ungrouped Drawings (Pencil or Highlighter) as one history action.
      // Selection is not expanded, so grouped or non-drawing objects are never removed.
      if(!Array.isArray(value)||!value.length||value.length>50||new Set(value).size!==value.length)return result(false,'unsupported');
      const grouped=entry=>!!entry.group&&[...owners.values()].some(other=>other!==entry&&usable(other)&&other.group===entry.group);
      // Locked, grouped, authored and non-drawing targets are kept; the rest are erased together.
      const entries=value.map(element=>owners.get(element)).filter(entry=>usable(entry)&&entry.created&&!entry.locked&&!grouped(entry)&&entry.element.hasAttribute('data-canvas-instance-drawing')),kept=value.length-entries.length;
      if(!entries.length)return result(false,'unsupported');
      const before=[...selection],after=before.filter(entry=>!entries.includes(entry));
      applyPresence(entries.map(entry=>({entry,present:false})));
      pushAction({presenceItems:entries.map(entry=>({entry,before:true,after:false})),beforeSelection:before,afterSelection:after},'erase');
      selectEntries(after,after.includes(selected)?selected:after[0]??null,false);status.textContent=`${entries.length} stroke${entries.length===1?'':'s'} erased${kept?`; ${kept} locked or grouped kept`:''}. Undo restores ${entries.length===1?'it':'them'}.`;return result(true);
    }
    if(command==='copy')return copySelection();
    if(command==='paste')return pasteSelection();
    if(command==='duplicate')return duplicate();
    if(command==='select-all'){
      selectEntries([...owners.values()].filter(usable));return result(true);
    }
    if(command==='contain'){
      for(const entry of owners.values())if(usable(entry))entry.adapter.restore(capture(entry));
      emit();return result(true);
    }
    if(command==='image-description'){
      if(selection.size!==1||!usable(selected)||!selected.adapter.description||selected.locked)return result(false,'unsupported');
      const before=capture(selected);if(!selected.adapter.description.set(value))return result(false,'invalid-description');record(selected,before,'image-description');emit();return result(true);
    }
    if(command==='shape-style'){
      // Every selected object must be an unlocked shape; each applies the keys its kind supports, as one Undo step.
      if(!value||Object.getPrototypeOf(value)!==Object.prototype||!Object.keys(value).length||Object.keys(value).some(key=>!['ink','strokeWidth','fill','corners'].includes(key)))return result(false,'invalid-style');
      const entries=[...selection];
      if(!entries.length||entries.some(entry=>!usable(entry)||entry.locked||!entry.adapter.shapeStyle))return result(false,'unsupported');
      let plans;try{plans=entries.map(entry=>entry.adapter.shapeStyle.prepare(value));}catch{return result(false,'invalid-style');}
      if(plans.every(plan=>!plan))return result(false,'unsupported');
      const items=entries.map(entry=>({entry,before:capture(entry)}));
      try{
        for(const plan of plans)plan?.apply();
        for(const item of items)item.after=capture(item.entry);
        if(items.some(item=>JSON.stringify(item.before)!==JSON.stringify(item.after)))pushAction({items},'shape-style');
      }catch(error){for(const item of items)item.entry.adapter.restore(clone(item.before));emit();throw error;}
      emit();return result(true);
    }
    if(command==='paper-color'){
      if(selection.size!==1||!usable(selected)||!selected.adapter.paperColor||selected.locked)return result(false,'unsupported');
      const before=capture(selected);
      if(!selected.adapter.paperColor.set(value))return result(false,'invalid-color');
      record(selected,before,'paper-color');emit();return result(true);
    }
    if (command === 'move') {
      if (!Number.isFinite(value?.dx) || !Number.isFinite(value?.dy)) return result(false,'invalid-delta');
      const active = begin(selected);
      if (!active) return result(false,'unsupported');
      gesture = active;
      try { move(active, value.dx, value.dy); finish(); } catch (error) { finish(true);throw error; }
      return result(true);
    }
    if (command !== 'undo' && command !== 'redo') return result(false,'unsupported');
    const source = command === 'undo' ? undo : redo, destination = command === 'undo' ? redo : undo;
    while (source.length && actionEntries(source.at(-1)).some(entry=>!entry.alive||(!source.at(-1).presence&&!source.at(-1).presenceItems&&!source.at(-1).resetItems&&!source.at(-1).layerItems&&!source.at(-1).groupItems&&!usable(entry)))) source.pop();
    if (!source.length) { emit();return result(false,'empty-history'); }
    const action = source.at(-1);
    if(action.groupItems){
      for(const item of action.groupItems)item.entry.group=command==='undo'?item.before:item.after;
      source.pop();destination.push(action);changes.restore(command,command==='undo'?action.beforeToken:action.afterToken);selectEntries(action.selection.filter(usable));return result(true);
    }
    if(action.layerItems){
      for(const item of action.layerItems){item.entry.layer=command==='undo'?item.before:item.after;if(command==='undo'){if(item.beforeZ)item.entry.element.style.setProperty('z-index',item.beforeZ,item.beforePriority);else item.entry.element.style.removeProperty('z-index');}else item.entry.element.style.setProperty('z-index',String(item.entry.layer+1));}
      source.pop();destination.push(action);changes.restore(command,command==='undo'?action.beforeToken:action.afterToken);selectEntries(action.selection.filter(usable));return result(true);
    }
    if(action.resetItems){
      const items=action.resetItems.map(item=>({entry:item.entry,state:command==='undo'?item.before:item.after})),rollback=action.resetItems.map(item=>({entry:item.entry,state:command==='undo'?item.after:item.before}));
      try{applyResetStates(items);}catch(error){applyResetStates(rollback);throw error;}
      source.pop();destination.push(action);changes.restore(command,command==='undo'?action.beforeToken:action.afterToken);
      selectEntries((command==='undo'?action.beforeSelection:action.afterSelection).filter(usable));emit();return result(true);
    }
    if(action.nameItems){
      // Visit-local metadata: applied and restored without touching the change tracker, so the board is not dirtied.
      for(const item of action.nameItems)item.entry.label=command==='undo'?item.before:item.after;
      source.pop();destination.push(action);selectEntries(action.nameItems.map(item=>item.entry).filter(usable));emit();return result(true);
    }
    if(action.lockItems){
      for(const item of action.lockItems)applyLock(item.entry,command==='undo'?item.before:item.after);
      source.pop();destination.push(action);changes.restore(command,command==='undo'?action.beforeToken:action.afterToken);selectEntries(action.lockItems.map(item=>item.entry));return result(true);
    }
    if(action.presenceItems){
      const returnFocus=root.contains(root.ownerDocument.activeElement)&&!native(root.ownerDocument.activeElement);
      applyPresence(action.presenceItems.map(item=>({entry:item.entry,present:command==='undo'?item.before:item.after})));
      source.pop();destination.push(action);changes.restore(command,command==='undo'?action.beforeToken:action.afterToken);selectEntries((command==='undo'?action.beforeSelection:action.afterSelection).filter(usable));
      if(returnFocus)(selected?.element??root).focus({preventScroll:true});return result(true);
    }
    if(action.items){
      const rollback=action.items.map(item=>({entry:item.entry,state:capture(item.entry)}));
      try{for(const item of action.items)item.entry.adapter.restore(clone(command==='undo'?item.before:item.after));}
      catch(error){for(const item of rollback)item.entry.adapter.restore(item.state);throw error;}
      source.pop();destination.push(action);changes.restore(command,command==='undo'?action.beforeToken:action.afterToken);selectEntries(action.items.map(item=>item.entry),action.entry);return result(true);
    }
    const valueToRestore=command==='undo'?action.before:action.after;
    if(action.presence){
      const returnFocus=root.contains(root.ownerDocument.activeElement)&&!native(root.ownerDocument.activeElement);
      action.entry.adapter.setPresent(valueToRestore);action.entry.present=valueToRestore;
      if(valueToRestore)root.append(status,done);
      select(valueToRestore?action.entry:null);
      if(returnFocus)(valueToRestore?action.entry.element:root).focus({preventScroll:true});
    }else action.entry.adapter.restore(clone(valueToRestore));
    source.pop();destination.push(action);changes.restore(command,command==='undo'?action.beforeToken:action.afterToken);if(!action.presence)select(action.entry);emit();return result(true);
  }
  function applyLock(entry,locked){entry.locked=locked;entry.element.toggleAttribute('data-canvas-instance-locked',locked);}
  function applyPresence(items) {
    const rollback=items.map(({entry})=>({entry,present:entry.present}));
    // Cache all positions before detaching any member; preserve stacking/Tab order.
    const place=container();
    for(const {entry,present}of items)if(!present&&entry.present&&entry.element.parentElement===place)entry.presenceIndex=[...place.children].indexOf(entry.element);
    const restoreOrder=rows=>{
      const shown=rows.filter(({entry,present})=>present&&entry.element.parentElement===place&&Number.isInteger(entry.presenceIndex)).sort((a,b)=>a.entry.presenceIndex-b.entry.presenceIndex);
      for(const {entry}of shown)entry.element.remove();
      for(const {entry}of shown)place.insertBefore(entry.element,place.children[entry.presenceIndex]??null);
    };
    try{for(const {entry,present}of items){entry.adapter.setPresent(present);entry.present=present;}restoreOrder(items);}
    catch(error){for(const {entry,present}of rollback){entry.adapter.setPresent(present);entry.present=present;}restoreOrder(rollback);throw error;}
    root.append(status,done);
  }
  function copySelection() {
    if(!state().canCopy)return result(false,'unsupported');
    const area=root.getBoundingClientRect(),groups=new Map(),entries=stack().filter(entry=>selection.has(entry));
    const objects=entries.map((entry,index)=>{
      if(entry.group&&!groups.has(entry.group))groups.set(entry.group,groups.size+1);
      const data={...documents.validate(clone(entry.adapter.serialize())),locked:false,layer:index,...(entry.group?{group:groups.get(entry.group)}:{})};
      if(!entry.group)delete data.group;
      const r=entry.element.getBoundingClientRect();
      // Camera hosts record world units, kept inside the clipboard's range; their paste recentres and ignores them.
      if(world){const w=world.getBoundingClientRect(),k=cameraView.scale,keep=value=>Math.max(-100000,Math.min(100000,value));return {data,bounds:{left:keep((r.left-w.left)/k),top:keep((r.top-w.top)/k),width:Math.min(100000,Math.max(.01,r.width/k)),height:Math.min(100000,Math.max(.01,r.height/k))}};}
      return {data,bounds:{left:r.left-area.left-root.clientLeft,top:r.top-area.top-root.clientTop,width:r.width,height:r.height}};
    });
    clipboard.write(validateTransfer({format:'dmf-canvas-clipboard',version:objects.some(item=>item.data.state.typography&&hasSchema5Style(item.data.state.typography))||objects.some(item=>item.data.type==='sticky'&&!legacyStickyColors.includes(item.data.state.paperColor))?5:objects.some(item=>item.data.type==='shape')?4:objects.some(item=>item.data.tool==='highlighter')?3:objects.some(item=>item.data.state.typography||item.data.layout.fontSize>200)?2:1,objects}));
    status.textContent=`${objects.length} object${objects.length===1?'':'s'} copied for this page.`;return result(true);
  }
  function pasteSelection() {
    if(!state().canPaste)return result(false,'unsupported');
    const payload=validateTransfer(clipboard.read()),objects=payload.objects;
    if(owners.size+objects.length>50)return result(false,'resource-limit');
    const records=objects.map(item=>documents.validate(item.data)),counts=new Map();
    for(const record of records){if(record.locked)throw new TypeError('Locked objects cannot be pasted.');if(record.group!==undefined)counts.set(record.group,(counts.get(record.group)??0)+1);}
    if([...counts.values()].some(count=>count<2))throw new TypeError('Clipboard groups need two members.');
    // Bounded hosts keep the copy inside; a camera world is unbounded, so copies land 24 world units away.
    const left=world?-Infinity:Math.max(...objects.map(({bounds:b})=>8-b.left)),right=world?Infinity:Math.min(...objects.map(({bounds:b})=>root.clientWidth-8-b.left-b.width));
    const top=world?-Infinity:Math.max(...objects.map(({bounds:b})=>8-b.top)),bottom=world?Infinity:Math.min(...objects.map(({bounds:b})=>root.clientHeight-32-b.top-b.height));
    if(left>right||top>bottom)return result(false,'bounds');
    const dx=Math.max(left,Math.min(24,right)),dy=Math.max(top,Math.min(24,bottom));
    const beforeSelection=[...selection],allocated=[],entries=[];
    try{
      for(const record of records)allocated.push(documents.create(container(),{...record,layout:{...record.layout,left:record.layout.left+dx,top:record.layout.top+dy}}));
      const area=root.getBoundingClientRect();
      if(!world&&allocated.some((item,index)=>{const r=item.element.getBoundingClientRect(),b=objects[index].bounds;return Math.abs(r.left-area.left-root.clientLeft-b.left-dx)>.75||Math.abs(r.top-area.top-root.clientTop-b.top-dy)>.75||Math.abs(r.width-b.width)>.75||Math.abs(r.height-b.height)>.75;})){
        for(const item of allocated)item.owner.dispose();return result(false,'bounds');
      }
      // Camera hosts: pasted copies go to the centre of the visible world, keeping their arrangement.
      if(world){
        const rects=allocated.map(item=>item.element.getBoundingClientRect()),moves=allocated.map(item=>item.owner.beginMove?.());
        if(moves.some(move=>!move))throw new TypeError('Pasted objects need movement.');
        const cx=(Math.min(...rects.map(r=>r.left))+Math.max(...rects.map(r=>r.right)))/2,cy=(Math.min(...rects.map(r=>r.top))+Math.max(...rects.map(r=>r.bottom)))/2;
        const area=root.getBoundingClientRect(),tx=area.left+root.clientLeft+root.clientWidth/2,ty=area.top+root.clientTop+root.clientHeight/2;
        for(const move of moves){move.move(tx-cx,ty-cy);move.finish?.();}
      }
      batchRegistration=true;
      for(const item of allocated){instance.register(item.element,item.owner,{created:true});entries.push(owners.get(item.element));}
      const groups=new Map();records.forEach((record,index)=>{if(record.group!==undefined){if(!groups.has(record.group))groups.set(record.group,++groupSerial);entries[index].group=groups.get(record.group);}});
      pushAction({presenceItems:entries.map(entry=>({entry,before:false,after:true})),beforeSelection,afterSelection:entries},'paste');
      selectEntries(entries);entries[0].element.focus({preventScroll:true});status.textContent=`${entries.length} object${entries.length===1?'':'s'} pasted.`;return result(true);
    }catch(error){const registered=new Set(entries.map(entry=>entry.element));for(const entry of entries)entry.release();for(const item of allocated)if(!registered.has(item.element))item.owner.dispose();throw error;}
    finally{batchRegistration=false;}
  }
  // Duplicate copies the selection 24px away; Alt-drag duplicate (docs/prd/EDITING-PRECISION.md) copies it in place.
  function duplicate(offset = 24) {
    if(!state().canDuplicate)return result(false,'unsupported');
    const beforeSelection=[...selection], allocated=[],entries=[];
    try{
      const records=beforeSelection.map(entry=>documents.validate(clone(entry.adapter.serialize())));
      if(new TextEncoder().encode(JSON.stringify(records)).byteLength>131072)return result(false,'resource-limit');
      for(const record of records)allocated.push(documents.create(container(),record));
      const moves=allocated.map(item=>item.owner.beginMove());
      if(moves.some(item=>!item))throw new TypeError('Copy needs movement.');
      const left=Math.max(...moves.map(item=>item.limits.left)),right=Math.min(...moves.map(item=>item.limits.right)),top=Math.max(...moves.map(item=>item.limits.top)),bottom=Math.min(...moves.map(item=>item.limits.bottom));
      if(left>right||top>bottom)throw new RangeError('Copies have no shared movement bounds.');
      // Owner movement is in screen pixels; the offset is world units, so it scales with the camera.
      const shift=offset*cameraView.scale,dx=Math.max(left,Math.min(shift,right)),dy=Math.max(top,Math.min(shift,bottom));
      for(const move of moves){move.move(dx,dy);move.finish?.();}
      batchRegistration=true;
      for(const item of allocated){instance.register(item.element,item.owner,{created:true});entries.push(owners.get(item.element));}
      batchRegistration=false;
      const groups=new Map();
      beforeSelection.forEach((source,index)=>{if(source.group){if(!groups.has(source.group))groups.set(source.group,++groupSerial);entries[index].group=groups.get(source.group);}});
      pushAction({presenceItems:entries.map(entry=>({entry,before:false,after:true})),beforeSelection,afterSelection:entries},'duplicate');
      selectEntries(entries);entries[0].element.focus({preventScroll:true});status.textContent=`${entries.length} object${entries.length===1?'':'s'} duplicated.`;return result(true);
    }catch(error){for(const entry of entries)entry.release();for(const item of allocated)if(!owners.has(item.element))item.owner.dispose();throw error;}
    finally{batchRegistration=false;}
  }
  function saveDocument() {
    if(!state().canSave)throw new Error('Canvas document unavailable or busy.');
    const document={format:'dmf-canvas',version:1,originals:[],objects:[]};
    const layers=stack().filter(entry=>entry.present),groups=new Map();
    for(const entry of layers)if(entry.group&&layers.filter(item=>item.group===entry.group).length>=2&&!groups.has(entry.group))groups.set(entry.group,groups.size+1);
    for(const entry of owners.values())if(entry.present){
      if(typeof entry.adapter.serialize!=='function')throw new TypeError('Owner cannot be saved.');
      const data={...documents.validate(clone(entry.adapter.serialize())),locked:entry.locked,layer:layers.indexOf(entry),...(groups.has(entry.group)?{group:groups.get(entry.group)}:{})};
      if(entry.created)document.objects.push(data);else document.originals.push({id:entry.id,data});
    }
    const records=[...document.originals.map(item=>item.data),...document.objects];
    // Schema 2 carries typography; schema 3 adds Highlighter strokes. Older readers reject newer versions.
    if(records.some(item=>item.state.typography&&hasSchema5Style(item.state.typography))||records.some(item=>item.type==='sticky'&&!legacyStickyColors.includes(item.state.paperColor)))document.version=5;else if(records.some(item=>item.type==='shape'))document.version=4;else if(records.some(item=>item.tool==='highlighter'))document.version=3;else if(records.some(item=>item.state.typography||item.layout.fontSize>200))document.version=2;
    const json=JSON.stringify(document);if(new TextEncoder().encode(json).byteLength>1048576)throw new RangeError('Board file exceeds 1 MiB.');
    return JSON.parse(json);
  }
  function savePortableDocument(){
    const board=saveDocument();let index=0;
    const nodes=[...owners.values()].filter(entry=>entry.present).map(entry=>({id:entry.portableId,data:entry.created?board.objects[index++]:board.originals.find(item=>item.id===entry.id).data,...(entry.portableSource?{source:entry.portableSource}:{})}));
    return validatePortable({format:'dmf-canvas-portable',version:portableVersion(nodes.map(node=>node.data)),nodes},documents?.validate);
  }
  function loadPortableDocument(input){
    if(!alive)return result(false,'destroyed');
    if(settings.readOnly)return result(false,'read-only');
    if(!settings.tools.files)return result(false,'disabled');
    if(!state().canSave)return result(false,'busy');
    const value=validatePortable(input,documents?.validate);
    if([...owners.values()].some(entry=>!entry.created))return result(false,'unsupported');
    // The internal board uses the newest schema this reader accepts, so every validated portable record (shapes included) loads.
    const loaded=loadDocument({format:'dmf-canvas',version:5,originals:[],objects:value.nodes.map(node=>node.data)});
    if(loaded.ok)for(const [index,entry]of [...owners.values()].entries()){entry.portableId=value.nodes[index].id;entry.portableSource=value.nodes[index].source??null;}
    return loaded;
  }
  function loadDocument(document) {
    if(!alive)return result(false,'destroyed');
    if(settings.readOnly)return result(false,'read-only');
    if(!settings.tools.files)return result(false,'disabled');
    if(!state().canSave)return result(false,'busy');
    // Validate the complete envelope before allocating or changing live owners.
    const json=JSON.stringify(document);if(!json||new TextEncoder().encode(json).byteLength>1048576)throw new RangeError('Board file exceeds 1 MiB.');
    const value=JSON.parse(json),originals=[...owners.values()].filter(entry=>!entry.created);
    if(value?.format!=='dmf-canvas'||![1,2,3,4,5].includes(value.version)||!Array.isArray(value.originals)||!Array.isArray(value.objects)||value.originals.length!==originals.length||value.objects.length+originals.length>50||value.version===1&&[...value.originals.map(item=>item?.data),...value.objects].some(item=>item?.state?.typography||item?.layout?.fontSize>200)||value.version<3&&[...value.originals.map(item=>item?.data),...value.objects].some(item=>item?.tool==='highlighter')||value.version<4&&[...value.originals.map(item=>item?.data),...value.objects].some(item=>item?.type==='shape')||value.version<5&&[...value.originals.map(item=>item?.data),...value.objects].some(isSchema5Record))throw new TypeError('Unsupported board file.');
    const ids=new Set();
    const plans=value.originals.map(item=>{
      const entry=originals.find(entry=>entry.id===item.id);if(!entry||ids.has(item.id))throw new TypeError('Board originals do not match this canvas.');ids.add(item.id);
      const data=documents.validate(item.data),own=entry.adapter.serialize?.();if(!own||own.type!==data.type)throw new TypeError('Board owner type mismatch.');return {entry,data,before:capture(entry)};
    });
    const records=value.objects.map(item=>documents.validate(item)),allocated=[];
    const groupCounts=new Map();
    for(const data of [...plans.map(plan=>plan.data),...records])if(data.group!==undefined)groupCounts.set(data.group,(groupCounts.get(data.group)??0)+1);
    if([...groupCounts.values()].some(count=>count<2))throw new TypeError('Board groups need at least two members.');
    const layerValues=[...plans.map(plan=>plan.data.layer),...records.map(record=>record.layer)];
    const hasLayers=layerValues.some(layer=>layer!==undefined);
    if(hasLayers&&(layerValues.some(layer=>layer===undefined)||new Set(layerValues).size!==layerValues.length||layerValues.some(layer=>layer>=layerValues.length)))throw new TypeError('Invalid board layer order.');
    try{
      for(const record of records)allocated.push(documents.create(container(),record));
      for(const plan of plans)plan.entry.adapter.restore(clone(plan.data.state));
    }catch(error){for(const item of allocated)item.owner.dispose();for(const plan of plans)plan.entry.adapter.restore(plan.before);throw error;}
    for(const plan of plans)applyLock(plan.entry,plan.data.locked??false);
    const returnFocus=root.contains(root.ownerDocument.activeElement)&&!native(root.ownerDocument.activeElement);
    select(null);for(const entry of [...owners.values()])if(entry.created)entry.release();undo.length=redo.length=0;
    batchRegistration=true;
    try{for(const [index,item]of allocated.entries())instance.register(item.element,item.owner,{created:true,locked:records[index].locked??false});}finally{batchRegistration=false;}
    const loaded=[...plans.map(plan=>({entry:plan.entry,layer:plan.data.layer})),...allocated.map((item,index)=>({entry:owners.get(item.element),layer:records[index].layer}))];
    const groups=new Map();
    for(const item of [...plans,...records.map((data,index)=>({entry:owners.get(allocated[index].element),data}))]){
      const group=item.data.group;if(group!==undefined&&!groups.has(group))groups.set(group,++groupSerial);item.entry.group=group===undefined?null:groups.get(group);
    }
    applyLayers((hasLayers?loaded.sort((a,b)=>a.layer-b.layer):loaded).map(item=>item.entry));
    multiple=false;changes.open();emit();if(returnFocus)root.focus({preventScroll:true});return result(true);
  }
  const listeners = { focusin: onFocus, focusout: onBlur, pointerdown: onPointer, pointermove: onMove,
    pointerup: onPointerEnd, pointercancel: onPointerEnd, lostpointercapture: onPointerEnd, keydown: onKey, keyup: onKeyUp, contextmenu: onContext, dblclick: onDoubleClick, click: onClick };
  for (const [type,listener] of Object.entries(listeners)) root.addEventListener(type,listener);
  if (world) { root.addEventListener('wheel', onWheel, { passive: false }); root.style.touchAction = 'none'; }
  applyCamera();
  emit();
  const instance = Object.freeze({
    getState: state,
    getTextStyle(){
      if(!alive||editing||creation||gesture||!selection.size)return null;
      const entries=[...selection];if(entries.some(entry=>!usable(entry)||!entry.adapter.textStyle))return null;
      const styles=entries.map(entry=>entry.adapter.textStyle.read());if(styles.some(style=>!style))return null;
      return Object.freeze({...Object.fromEntries(['font','size','weight','align','wrap','ink','lineHeight','letterSpacing'].map(key=>[key,styles.every(style=>style[key]===styles[0][key]&&(key!=='font'||style.font!=='original'||style.family===styles[0].family))?styles[0][key]:null])),weights:Object.freeze(styles[0].weights.filter(weight=>styles.every(style=>style.weights.includes(weight)))),editable:!settings.readOnly&&settings.tools.text&&entries.every(entry=>!entry.locked)});
    },
    // Layers (docs/prd/ORGANISATION.md): every present object, front to back, with the type name hosts show and the
    // element to select. Visit-local: never saved, never in history.
    getLayers(){
      if(!alive)return Object.freeze([]);
      return Object.freeze(stack().filter(entry=>usable(entry)).reverse().map(entry=>Object.freeze({
        id:entry.id,name:entry.label??entry.name,typeName:entry.name,renamed:entry.label!==null,locked:entry.locked,group:entry.group??null,selected:selection.has(entry),element:entry.element,
      })));
    },
    getInspector(){
      if(!alive||editing||creation||gesture||!selection.size)return null;
      const entries=[...selection];if(entries.some(entry=>!usable(entry)||!entry.adapter.geometry))return null;
      const items=entries.map(entry=>entry.adapter.geometry.read());if(!items.every(validGeometry))return null;
      return Object.freeze({...combinedGeometry(items),rotation:items.length===1?items[0].angle:0,relativeRotation:items.length>1,editable:!settings.readOnly&&entries.every(entry=>!entry.locked)});
    },
    subscribeChanges(listener) { return changes.subscribe(listener); },
    markSaved(revision=changes.state().revision) {
      if(!alive)return result(false,'destroyed');
      if(editing||gesture||creation)return result(false,'busy');
      if(!changes.markSaved(revision))return result(false,'stale-revision');
      emit();return result(true);
    },
    configure(patch) {
      if(!alive)return result(false,'destroyed');
      // Camera limits can change later; the world itself, or turning the camera on or off, is fixed at creation.
      if(plain(patch)&&Object.hasOwn(patch,'camera')&&!(patch.camera===false&&!world)&&(!world||!plain(patch.camera)||Object.hasOwn(patch.camera,'world')))throw new TypeError('The camera world is set when the canvas is created.');
      const next=resolveSettings(patch,settings);
      if(JSON.stringify(next)===JSON.stringify(settings))return result(true);
      cancelCreation();finish(true);finishEdit();settings=next;
      root.toggleAttribute('data-canvas-instance-readonly',settings.readOnly);
      if(world)setCamera(cameraView);
      emit();return result(true);
    },
    /** The current camera as a frozen copy, or null without a camera. Cheap: unlike getState(), it never builds the object list. */
    getCamera() {
      return world ? Object.freeze({ ...cameraView }) : null;
    },
    /** Read-only guide state (docs/prd/RULERS.md): the selection's box and the snapped lines, in host-local CSS pixels. */
    getGuides() {
      if (!alive) return Object.freeze({ selection: null, snap: Object.freeze({ x: null, y: null }) });
      return Object.freeze({ selection: selectionBox([...selection].filter(usable)), snap: Object.freeze({ ...guideSnap }) });
    },
    /**
     * Visit-local guide lines that objects snap to during pointer drags (docs/prd/RULERS.md). `x` lines are vertical and
     * `y` lines horizontal, in host-local CSS pixels. Each axis takes up to 50 finite values within ±100,000. Never saved.
     */
    setGuideLines(lines) {
      if (!alive) return result(false, 'destroyed');
      if (!lines || Object.getPrototypeOf(lines) !== Object.prototype || Object.keys(lines).some(key => key !== 'x' && key !== 'y')) throw new TypeError('Guide lines take { x, y } arrays.');
      const bounded = value => {
        if (!Array.isArray(value) || value.length > 50) throw new RangeError('Up to 50 guide lines per axis.');
        return Object.freeze(value.map(item => {
          if (!Number.isFinite(item) || item < -100000 || item > 100000) throw new RangeError('Guide lines must be finite and within ±100,000 pixels.');
          return item;
        }));
      };
      guideLines = Object.freeze({ x: bounded(lines.x ?? []), y: bounded(lines.y ?? []) });
      return result(true);
    },
    /** Calls the listener when the selection box or a snapped line changes. No initial call: read getGuides() first. Returns an unsubscribe function. */
    subscribeGuides(listener) {
      if (typeof listener !== 'function') throw new TypeError('Guide listener must be a function.');
      if (!alive) return () => {};
      guideListeners.add(listener);
      return () => { guideListeners.delete(listener); };
    },
    saveDocument,
    savePortableDocument,
    loadPortableDocument,
    loadDocument,
    subscribe(listener) {
      if (!alive || typeof listener !== 'function' || subscribers.size >= 50) throw new Error('Canvas subscription unavailable.');
      subscribers.add(listener);
      return () => subscribers.delete(listener);
    },
    select(element) {
      if (!alive||creation) return false;
      const entry = element === null ? null : owners.get(element);
      if (element !== null && !usable(entry)) return false;
      finishEdit();finish(true);select(entry);return true;
    },
    selectMany(elements) {
      if(!alive||creation||!Array.isArray(elements)||elements.length>50||new Set(elements).size!==elements.length)return false;
      const entries=elements.map(element=>owners.get(element));if(entries.some(entry=>!usable(entry)))return false;
      finishEdit();finish(true);selectEntries(entries);return true;
    },
    setMultiple(value) {
      if(!alive||creation||editing||typeof value!=='boolean')return false;
      finish(true);multiple=value;emit();return true;
    },
    execute,
    beginCreation(cancel,kind='sticky') {
      if(!['sticky','pencil','text','shapes'].includes(kind)||!settings.tools[kind]||!state().canCreate||typeof cancel!=='function')return null;
      const pending={cancel};creation=pending;emit();
      return Object.freeze({
        cancel(){if(creation===pending)cancelCreation();},
        commit(element,adapter){
          if(!alive||creation!==pending)return null;
          creation=null;
          try{return instance.register(element,adapter,{created:true});}finally{emit();}
        },
      });
    },
    register(element, adapter, { created = false, locked = false } = {}) {
      if (!alive) throw new Error('Canvas is destroyed.');
      if(typeof locked!=='boolean')throw new TypeError('Lock state must be boolean.');
      if(creation)throw new Error('Canvas creation is busy.');
      if (!(element instanceof view.HTMLElement) || element === root || !root.contains(element) || registrations.has(element) || owners.size >= 50) throw new Error('Canvas registration unavailable.');
      if ([...owners.keys()].some(other => other.contains(element) || element.contains(other))) throw new Error('Canvas objects must not overlap in the DOM.');
      if (!adapter || !['capture','restore','dispose'].every(key => typeof adapter[key] === 'function')) throw new TypeError('Canvas owner needs capture, restore and dispose.');
      if(created&&(settings.readOnly||editing||gesture||typeof adapter.setPresent!=='function'))throw new Error('Created objects need idle canvas and owner presence.');
      clone(adapter.capture());
      // Keep Done after all objects in native Tab order, including new paper.
      root.append(status,done);
      let entry = { id: ++serial, element, adapter, alive: true, present:true, created, locked, group:null, name: String(adapter.name || 'Text').slice(0,100),label: null,
        layer:created?Math.max(-1,...[...owners.values()].map(entry=>entry.layer))+1:Number.parseInt(view.getComputedStyle(element).zIndex)||0,
        zIndex:element.style.getPropertyValue('z-index'),zPriority:element.style.getPropertyPriority('z-index'),lockedAttribute:element.getAttribute('data-canvas-instance-locked'),tab: element.getAttribute('tabindex'), selectedAttribute: element.getAttribute('data-canvas-instance-selected'), editingAttribute: element.getAttribute('data-canvas-instance-editing') };
      // Random, opaque node IDs (see canvas-portable-data.js): never the registration serial, which hosts reassign on every visit.
      entry.portableId=newPortableId();while([...owners.values()].some(owner=>owner.portableId===entry.portableId))entry.portableId=newPortableId();
      if (entry.tab === null) element.setAttribute('tabindex','0');
      owners.set(element,entry);registrations.set(element,entry);applyLock(entry,locked);
      // The start state Reset returns to: the owner's state, lock and layer when the object was registered.
      entry.start={owner:clone(adapter.capture()),locked,layer:entry.layer};
      if(created)element.style.setProperty('z-index',String(entry.layer+1));
      const dispose = () => {
        if (!entry?.alive) return;
        const current = entry;entry = null;
        try { if(gesture?.marquee)finish(true);if(editing?.entry===current)finishEdit(false,false);if ((gesture?.items??(gesture?[gesture]:[])).some(item=>item.entry===current)) finish(true); }
        finally {
          current.alive=false;
          if (selection.has(current)) selectEntries([...selection].filter(entry=>entry!==current));
          current.alive = false;owners.delete(current.element);
          const remaining=[...owners.values()].filter(entry=>entry.group&&entry.group===current.group);if(remaining.length===1)remaining[0].group=null;registrations.delete(current.element);
          for (const history of [undo,redo]) for (let index=history.length-1;index>=0;index--) if (actionEntries(history[index]).includes(current)) history.splice(index,1);
          if(current.zIndex)current.element.style.setProperty('z-index',current.zIndex,current.zPriority);else current.element.style.removeProperty('z-index');
          if(current.lockedAttribute===null)current.element.removeAttribute('data-canvas-instance-locked');else current.element.setAttribute('data-canvas-instance-locked',current.lockedAttribute);
          if (current.tab === null && current.element.getAttribute('tabindex') === '0') current.element.removeAttribute('tabindex');
          if (current.selectedAttribute === null) current.element.removeAttribute('data-canvas-instance-selected');
          else current.element.setAttribute('data-canvas-instance-selected',current.selectedAttribute);
          if(current.editingAttribute===null)current.element.removeAttribute('data-canvas-instance-editing');else current.element.setAttribute('data-canvas-instance-editing',current.editingAttribute);
          try { current.adapter.dispose(); } finally { current.element = current.adapter = null;pruneAbsent();emit(); }
        }
      };
      entry.release = dispose;
      if(created&&!batchRegistration)pushAction({entry,before:false,after:true,presence:true},'create');
      emit();
      return Object.freeze({ dispose });
    },
    focus() {
      if (!alive || !root.isConnected) return false;
      root.focus({ preventScroll: true });
      return root.ownerDocument.activeElement === root;
    },
    destroy() {
      if (!alive) return;
      alive = focused = false;
      changes.destroy();
      unsubscribeClipboard?.();unsubscribeClipboard=null;
      const errors = [];
      try { cancelCreation(); } catch(error) { errors.push(error); }
      try { finishEdit(false,false); } catch(error) { errors.push(error); }
      try { finish(true); } catch (error) { errors.push(error); }
      for (const entry of [...owners.values()]) {
        try { entry.release(); } catch (error) { errors.push(error); }
      }
      alive = focused = false;
      undo.length = redo.length = 0;selected = null;selection.clear();multiple=false;
      for (const [type,listener] of Object.entries(listeners)) root.removeEventListener(type,listener);
      root.removeEventListener('wheel', onWheel, { passive: false });
      for (const id of touches.keys()) if (root.hasPointerCapture(id)) root.releasePointerCapture(id); touches.clear(); touchCamera = null;
      if (cameraOriginal) root.style.touchAction = cameraOriginal.touchAction;
      if (cameraFrameId !== null) view.cancelAnimationFrame(cameraFrameId); if (zoomNotice !== null) view.clearTimeout(zoomNotice); cameraFrameId = zoomNotice = null; cameraQueue = wheel = null;
      handTool = handSpace = false; root.removeAttribute('data-canvas-instance-hand'); root.removeAttribute('data-canvas-instance-panning');
      if(world){
        const original=cameraOriginal;world.style.transform=original.transform;world.style.transformOrigin=original.origin;world.toggleAttribute('data-canvas-instance-world',original.marked);
        if(original.inverse)world.style.setProperty('--canvas-instance-camera-inverse',original.inverse);else world.style.removeProperty('--canvas-instance-camera-inverse');
        if(original.zoom)world.style.setProperty('--canvas-instance-camera-scale',original.zoom);else world.style.removeProperty('--canvas-instance-camera-scale');
        for(const [name,value]of [['--canvas-instance-camera-x',original.cameraX],['--canvas-instance-camera-y',original.cameraY]])if(value)world.style.setProperty(name,value);else world.style.removeProperty(name);
        root.style.backgroundSize=original.size;root.style.backgroundPosition=original.position;if(!world.getAttribute('style'))world.removeAttribute('style');world=null;
      }
      mounted.delete(root);status.remove();done.remove();if(guides)for(const node of Object.values(guides))node.remove();guides=null;guideListeners.clear();if(labelFrame!==null)view.cancelAnimationFrame(labelFrame);labelFrame=null;if(labelNodes){labelNodes.name.remove();labelNodes.size.remove();}labelNodes=null;
      if (addedTabIndex && root.getAttribute('tabindex') === '0') root.removeAttribute('tabindex');
      if(originalMultiple===null)root.removeAttribute('data-canvas-instance-multiple');else root.setAttribute('data-canvas-instance-multiple',originalMultiple);
      if(originalReadOnly===null)root.removeAttribute('data-canvas-instance-readonly');else root.setAttribute('data-canvas-instance-readonly',originalReadOnly);
      root = status = done = null;emit();subscribers.clear();
      for (const error of errors) view.reportError(error);
    },
  });
  if(clipboard)try{unsubscribeClipboard=clipboard.subscribe(emit);}catch(error){instance.destroy();throw error;}
  mounted.set(host, instance);
  return instance;
}
