// Rulers (0.8.0-alpha.1): opt-in top and left rulers in the host's own screen pixels, 0 at the host's padding-box
// top-left. They show the selection's span and, while a pointer drag snaps, the line it snapped to. Two reused,
// pointer-inert, aria-hidden rulers: ticks are CSS gradients, labels are rebuilt only when the host resizes, and drags
// pass viewport coordinates the canvas has already measured, so nothing is read on the pointer-move path.
const SIZE = 20, LABEL_STEP = 100;

export function createRulers(root) {
  const doc = root.ownerDocument;
  const view = doc.defaultView;
  const node = doc.createElement('div');
  node.className = 'canvas-instance-rulers';
  node.hidden = true;
  node.setAttribute('aria-hidden', 'true');
  node.innerHTML = '<i class="canvas-instance-ruler-corner"></i>'
    + '<div class="canvas-instance-ruler canvas-instance-ruler--x"><span class="canvas-instance-ruler-span" hidden></span><span class="canvas-instance-ruler-mark" hidden></span><div class="canvas-instance-ruler-labels"></div></div>'
    + '<div class="canvas-instance-ruler canvas-instance-ruler--y"><span class="canvas-instance-ruler-span" hidden></span><span class="canvas-instance-ruler-mark" hidden></span><div class="canvas-instance-ruler-labels"></div></div>';
  root.append(node);
  const x = { ruler: node.querySelector('.canvas-instance-ruler--x') }, y = { ruler: node.querySelector('.canvas-instance-ruler--y') };
  for (const axis of [x, y]) {
    axis.span = axis.ruler.querySelector('.canvas-instance-ruler-span');
    axis.mark = axis.ruler.querySelector('.canvas-instance-ruler-mark');
    axis.labels = axis.ruler.querySelector('.canvas-instance-ruler-labels');
    axis.length = -1;
  }

  // Labels run 0, 100, 200 … along each ruler's own length; rebuilt only when that length changes.
  function labelAxis(axis, length) {
    if (axis.length === length) return;
    axis.length = length;
    const fragment = doc.createDocumentFragment();
    for (let value = 0; value <= length; value += LABEL_STEP) {
      const label = doc.createElement('span');
      label.className = 'canvas-instance-ruler-label';
      label.textContent = String(value);
      label.style[axis === x ? 'left' : 'top'] = value + 'px';
      fragment.append(label);
    }
    axis.labels.replaceChildren(fragment);
  }
  function measure() {
    if (!node.isConnected) return;
    labelAxis(x, root.clientWidth);
    labelAxis(y, root.clientHeight);
  }

  // Sizes change with the window, panels and the canvas host itself; observe the host, never the page.
  const observer = typeof view.ResizeObserver === 'function' ? new view.ResizeObserver(() => { if (!node.hidden) measure(); }) : null;
  observer?.observe(root);

  function setOn(on) {
    node.hidden = !on;
    if (on) measure();
  }

  // Span of the selection, as viewport rectangles converted to ruler pixels. `null` clears it.
  function setSpan(rect, originX, originY) {
    if (node.hidden) return;
    if (!rect) { x.span.hidden = y.span.hidden = true; return; }
    x.span.hidden = false;
    Object.assign(x.span.style, { left: rect.left - originX + 'px', width: Math.max(0, rect.right - rect.left) + 'px' });
    y.span.hidden = false;
    Object.assign(y.span.style, { top: rect.top - originY + 'px', height: Math.max(0, rect.bottom - rect.top) + 'px' });
  }

  // Snap marks: the viewport line a drag snapped to, per axis. `null` on an axis hides its mark.
  function setMarks(targetX, targetY, originX, originY) {
    if (node.hidden) return;
    if (targetX === null || targetX === undefined) x.mark.hidden = true;
    else { x.mark.hidden = false; x.mark.style.left = targetX - originX + 'px'; }
    if (targetY === null || targetY === undefined) y.mark.hidden = true;
    else { y.mark.hidden = false; y.mark.style.top = targetY - originY + 'px'; }
  }

  function destroy() {
    observer?.disconnect();
    node.remove();
  }

  return { node, setOn, measure, setSpan, setMarks, destroy };
}
