// Optional rulers (docs/prd/RULERS.md, 0.8.0-alpha.1): a top and a left ruler over a canvas host, in screen pixels from the
// host's padding-box top-left. They read only the canvas's guide state (selection box and snapped lines) and never write
// to the canvas. Nothing mounts until createCanvasRulers is called. Destroy removes them and their observer.
const SIZE = 20, LABEL_STEP = 100;

const markup = '<i class="canvas-rulers-corner"></i>'
  + '<div class="canvas-rulers-ruler canvas-rulers-ruler--x"><span class="canvas-rulers-span" hidden></span><span class="canvas-rulers-mark" hidden></span><div class="canvas-rulers-labels"></div></div>'
  + '<div class="canvas-rulers-ruler canvas-rulers-ruler--y"><span class="canvas-rulers-span" hidden></span><span class="canvas-rulers-mark" hidden></span><div class="canvas-rulers-labels"></div></div>';

export function createCanvasRulers(host, { canvas } = {}) {
  const view = host?.ownerDocument?.defaultView;
  if (!view || !(host instanceof view.HTMLElement)) throw new TypeError('Rulers need an HTML host.');
  if (typeof canvas?.getGuides !== 'function' || typeof canvas?.subscribeGuides !== 'function') {
    throw new TypeError('Rulers need a canvas instance with getGuides() and subscribeGuides().');
  }
  const doc = host.ownerDocument;
  const node = doc.createElement('div');
  node.className = 'canvas-rulers';
  node.setAttribute('aria-hidden', 'true');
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

  // Labels run 0, 100, 200 ... along each ruler; rebuilt only when the host's size on that axis changes.
  function labelAxis(axis, length) {
    if (axis.length === length) return;
    axis.length = length;
    const fragment = doc.createDocumentFragment();
    for (let value = 0; value <= length; value += LABEL_STEP) {
      const label = doc.createElement('span');
      label.className = 'canvas-rulers-label';
      label.textContent = String(value);
      label.style[axis.at] = value + 'px';
      fragment.append(label);
    }
    axis.labels.replaceChildren(fragment);
  }
  function measure() {
    if (!node.isConnected) return;
    labelAxis(axes.x, host.clientWidth);
    labelAxis(axes.y, host.clientHeight);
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

  let open = true;
  const unsubscribe = canvas.subscribeGuides(guides => { if (open) render(guides); });
  render(canvas.getGuides());
  measure();
  // Only the host's size matters here: the rulers never observe the page.
  const observer = typeof view.ResizeObserver === 'function' ? new view.ResizeObserver(() => { if (open) measure(); }) : null;
  observer?.observe(host);

  return Object.freeze({
    destroy() {
      if (!open) return;
      open = false;
      unsubscribe();
      observer?.disconnect();
      node.remove();
    },
  });
}
