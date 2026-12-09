// Optional rulers (docs/prd/RULERS.md): a top and a left ruler over a canvas host, in screen pixels from the host's
// padding-box top-left. They read the canvas's guide state (selection box and snapped lines) and never change objects.
// Dragging out of a ruler creates a red guide line; dragging a guide moves it; dropping a guide back on its ruler removes
// it. Keyboard users can focus a ruler and press Enter or Space to add a guide at the middle of the host, then move it with
// the arrow keys (Shift for 10px) and remove it with Delete or Backspace. Guide lines are passed to the canvas with
// setGuideLines, so objects snap to them. They are visit-local and never saved. Nothing mounts until createCanvasRulers is
// called. Destroy removes the rulers, their guides and their observer.
const SIZE = 20, LABEL_STEP = 100, MAX_LINES = 50, NUDGE = 1, NUDGE_LARGE = 10;

const markup = '<i class="canvas-rulers-corner"></i>'
  + '<div class="canvas-rulers-ruler canvas-rulers-ruler--x" role="button" tabindex="0" aria-label="Add a horizontal guide from the top ruler"><span class="canvas-rulers-span" hidden aria-hidden="true"></span><span class="canvas-rulers-mark" hidden aria-hidden="true"></span><div class="canvas-rulers-labels" aria-hidden="true"></div></div>'
  + '<div class="canvas-rulers-ruler canvas-rulers-ruler--y" role="button" tabindex="0" aria-label="Add a vertical guide from the left ruler"><span class="canvas-rulers-span" hidden aria-hidden="true"></span><span class="canvas-rulers-mark" hidden aria-hidden="true"></span><div class="canvas-rulers-labels" aria-hidden="true"></div></div>'
  + '<div class="canvas-rulers-guides"></div>';

export function createCanvasRulers(host, { canvas } = {}) {
  const view = host?.ownerDocument?.defaultView;
  if (!view || !(host instanceof view.HTMLElement)) throw new TypeError('Rulers need an HTML host.');
  if (typeof canvas?.getGuides !== 'function' || typeof canvas?.subscribeGuides !== 'function' || typeof canvas?.setGuideLines !== 'function') {
    throw new TypeError('Rulers need a canvas instance with getGuides(), subscribeGuides() and setGuideLines().');
  }
  const doc = host.ownerDocument;
  const node = doc.createElement('div');
  node.className = 'canvas-rulers';
  node.innerHTML = markup;
  host.append(node);
  const axes = {
    x: { ruler: node.querySelector('.canvas-rulers-ruler--x'), length: -1, span: 'left', size: 'width', at: 'left' },
    y: { ruler: node.querySelector('.canvas-rulers-ruler--y'), length: -1, span: 'top', size: 'height', at: 'top' },
  };
  for (const axis of Object.values(axes)) {
    axis.spanNode = axis.ruler.querySelector('.canvas-rulers-span');
    axis.markNode = axis.ruler.querySelector('.canvas-rulers-mark');
    axis.labels = axis.ruler.querySelector('.canvas-rulers-labels');
  }

  // Labels count screen pixels from the world origin (docs/prd/RULERS.md, decision 8): a label at host position p reads
  // p minus the origin, so 0 slides with pan and moves as the zoom changes. Without a camera the origin is the host's
  // top-left and the labels run 0, 100, 200 ... Label elements are rebuilt only when the visible range or the host size
  // changes; otherwise only their positions move, so panning writes styles and never creates elements.
  function worldOrigin() {
    const camera = typeof canvas.getCamera === 'function' ? canvas.getCamera() : null;
    return camera ? { x: -camera.x * camera.scale, y: -camera.y * camera.scale } : { x: 0, y: 0 };
  }
  function labelAxis(axis, length, start) {
    if (axis.length === length && axis.start === start) return;
    const first = Math.ceil(-start / LABEL_STEP), count = Math.max(0, Math.floor((length - start) / LABEL_STEP) - first + 1);
    if (axis.length !== length || axis.first !== first || axis.count !== count) {
      axis.length = length;
      axis.first = first;
      axis.count = count;
      const fragment = doc.createDocumentFragment();
      for (let index = 0; index < count; index++) {
        const label = doc.createElement('span');
        label.className = 'canvas-rulers-label';
        label.textContent = String((first + index) * LABEL_STEP);
        fragment.append(label);
      }
      axis.labels.replaceChildren(fragment);
    }
    axis.start = start;
    const labels = axis.labels.children;
    for (let index = 0; index < labels.length; index++) {
      labels[index].style[axis.at] = (start + (first + index) * LABEL_STEP) + 'px';
    }
  }
  function measure() {
    if (!node.isConnected) return;
    const origin = worldOrigin();
    labelAxis(axes.x, host.clientWidth, origin.x);
    labelAxis(axes.y, host.clientHeight, origin.y);
  }

  // Guide state arrives in host-local pixels, so drawing never reads layout.
  function render(guides) {
    const box = guides?.selection ?? null;
    for (const axis of [axes.x, axes.y]) {
      const start = box ? box[axis === axes.x ? 'left' : 'top'] : null;
      const end = box ? box[axis === axes.x ? 'right' : 'bottom'] : null;
      axis.spanNode.hidden = !box;
      if (box) Object.assign(axis.spanNode.style, { [axis.span]: start + 'px', [axis.size]: Math.max(0, end - start) + 'px' });
    }
    const snapX = guides?.snap?.x ?? null, snapY = guides?.snap?.y ?? null;
    axes.x.markNode.hidden = snapX === null;
    if (snapX !== null) axes.x.markNode.style.left = snapX + 'px';
    axes.y.markNode.hidden = snapY === null;
    if (snapY !== null) axes.y.markNode.style.top = snapY + 'px';
  }

  // Guide lines. A line from the top ruler is horizontal and stored as a `y` value; one from the left ruler is vertical
  // and stored as an `x` value. Values are host-local pixels.
  const lines = { x: [], y: [] };
  const byNode = new Map();
  const layer = node.querySelector('.canvas-rulers-guides');
  let drag = null;
  let open = true;
  const stripFor = axis => (axis === 'y' ? axes.x.ruler : axes.y.ruler);
  const limitFor = axis => (axis === 'x' ? host.clientWidth : host.clientHeight);
  function place(line) {
    if (line.axis === 'x') line.node.style.left = line.value + 'px';
    else line.node.style.top = line.value + 'px';
    line.node.setAttribute('aria-valuenow', String(Math.round(line.value)));
    line.node.setAttribute('aria-label', (line.axis === 'x' ? 'Vertical' : 'Horizontal') + ' guide at ' + Math.round(line.value) + ' pixels');
  }
  function createLine(axis) {
    const element = doc.createElement('div');
    element.className = 'canvas-rulers-guide canvas-rulers-guide--' + (axis === 'x' ? 'vertical' : 'horizontal');
    element.setAttribute('role', 'separator');
    element.setAttribute('aria-orientation', axis === 'x' ? 'vertical' : 'horizontal');
    element.setAttribute('aria-valuemin', '0');
    element.setAttribute('aria-valuemax', String(limitFor(axis)));
    element.tabIndex = 0;
    const line = { axis, value: 0, node: element };
    byNode.set(element, line);
    lines[axis].push(line);
    layer.append(element);
    return line;
  }
  function removeLine(line) {
    line.node.remove();
    byNode.delete(line.node);
    lines[line.axis] = lines[line.axis].filter(item => item !== line);
  }
  function clearLines() {
    for (const axis of ['x', 'y']) for (const line of lines[axis]) { line.node.remove(); byNode.delete(line.node); }
    lines.x = [];
    lines.y = [];
  }
  function publish() {
    if (!open) return;
    canvas.setGuideLines({ x: lines.x.map(line => line.value), y: lines.y.map(line => line.value) });
  }
  function pointerIn(event) {
    const rect = host.getBoundingClientRect();
    return { x: event.clientX - rect.left - host.clientLeft, y: event.clientY - rect.top - host.clientTop };
  }
  // A line dropped over its own ruler strip is removed. The top ruler (x) holds horizontal lines, the left ruler (y) vertical ones.
  function overRuler(axis, point) {
    return (axis === 'x' ? point.x : point.y) < SIZE;
  }
  function moveTo(event) {
    const { line } = drag;
    const point = pointerIn(event);
    line.value = Math.min(Math.max(line.axis === 'x' ? point.x : point.y, 0), limitFor(line.axis));
    place(line);
  }
  function onPointerDown(event) {
    if (!open || drag || event.button !== 0) return;
    const target = event.target;
    let line = byNode.get(target.closest?.('.canvas-rulers-guide') ?? null) ?? null;
    if (!line) {
      const strip = target.closest?.('.canvas-rulers-ruler');
      if (!strip) return;
      // The top ruler (x) makes horizontal lines, so their axis is `y`; the left ruler makes vertical lines (`x`).
      const axis = strip === axes.x.ruler ? 'y' : 'x';
      if (lines[axis].length >= MAX_LINES) return;
      line = createLine(axis);
    }
    drag = { line };
    event.preventDefault();
    target.setPointerCapture?.(event.pointerId);
    moveTo(event);
  }
  function onPointerMove(event) {
    if (drag) moveTo(event);
  }
  function onPointerEnd(event) {
    if (!drag) return;
    const { line } = drag;
    drag = null;
    if (overRuler(line.axis, pointerIn(event))) removeLine(line);
    publish();
  }

  // Keyboard: Enter or Space on a ruler adds a guide at the middle of the host; arrows move a focused guide along its
  // axis; Delete or Backspace removes it and returns focus to its ruler. Keys handled here stop at the rulers so they never
  // nudge objects or trigger canvas shortcuts. Other keys pass through, so Tab still moves focus.
  function onKeyDown(event) {
    if (!open || event.defaultPrevented) return;
    const line = byNode.get(event.target) ?? null;
    if (line) {
      event.stopPropagation();
      const along = line.axis === 'x' ? ['ArrowLeft', 'ArrowRight'] : ['ArrowUp', 'ArrowDown'];
      const direction = along.indexOf(event.key);
      if (direction !== -1) {
        event.preventDefault();
        const step = event.shiftKey ? NUDGE_LARGE : NUDGE;
        line.value = Math.min(Math.max(line.value + (direction === 0 ? -step : step), 0), limitFor(line.axis));
        place(line);
        publish();
      } else if (event.key === 'Delete' || event.key === 'Backspace') {
        event.preventDefault();
        const strip = stripFor(line.axis);
        removeLine(line);
        publish();
        strip.focus();
      }
      return;
    }
    const strip = event.target.closest?.('.canvas-rulers-ruler');
    if (strip && (event.key === 'Enter' || event.key === ' ')) {
      event.preventDefault();
      event.stopPropagation();
      const axis = strip === axes.x.ruler ? 'y' : 'x';
      if (lines[axis].length >= MAX_LINES) return;
      const created = createLine(axis);
      created.value = Math.round(limitFor(axis) / 2);
      place(created);
      publish();
      created.node.focus();
    }
  }
  node.addEventListener('pointerdown', onPointerDown);
  node.addEventListener('pointermove', onPointerMove);
  node.addEventListener('pointerup', onPointerEnd);
  node.addEventListener('pointercancel', onPointerEnd);
  node.addEventListener('keydown', onKeyDown);

  // Labels and the selection span follow the canvas. Snapping reads the guide lines when a drag starts.
  const unsubscribe = canvas.subscribeGuides(guides => { if (open) render(guides); });
  // Camera changes reach the rulers through the canvas's general subscription. The listener only compares numbers.
  const unsubscribeCamera = typeof canvas.subscribe === 'function' ? canvas.subscribe(() => { if (open) measure(); }) : () => {};
  render(canvas.getGuides());
  measure();
  // Only the host's size matters here: the rulers never observe the page.
  const observer = typeof view.ResizeObserver === 'function' ? new view.ResizeObserver(() => { if (open) measure(); }) : null;
  observer?.observe(host);

  return Object.freeze({
    /** Removes every guide line and tells the canvas. Safe to call at any time. */
    clearGuides() {
      if (!open) return;
      drag = null;
      clearLines();
      publish();
    },
    destroy() {
      if (!open) return;
      drag = null;
      clearLines();
      publish();
      open = false;
      unsubscribe();
      unsubscribeCamera();
      observer?.disconnect();
      node.removeEventListener('pointerdown', onPointerDown);
      node.removeEventListener('pointermove', onPointerMove);
      node.removeEventListener('pointerup', onPointerEnd);
      node.removeEventListener('pointercancel', onPointerEnd);
      node.removeEventListener('keydown', onKeyDown);
      node.remove();
    },
  });
}
