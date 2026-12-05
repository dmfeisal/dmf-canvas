import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {createCanvasRulers} from '../rulers.js';

// Docs/PRD: rulers are an optional entrypoint. Importing it draws nothing, and core never imports it.
test('importing the rulers entrypoint needs no DOM and mounts nothing', async () => {
  assert.equal(typeof createCanvasRulers, 'function');
});

test('core canvas does not import the rulers module', async () => {
  const core = await readFile(fileURLToPath(new URL('../js/canvas-instance.js', import.meta.url)), 'utf8');
  assert.ok(!/canvas-rulers/.test(core), 'core must not import the rulers module');
});

test('rulers reject a non-element host and a source without guide state, before touching the DOM', () => {
  assert.throws(() => createCanvasRulers(null, {canvas: {getGuides() {}, subscribeGuides() {}}}), TypeError);
  assert.throws(() => createCanvasRulers({}, {canvas: {getGuides() {}, subscribeGuides() {}}}), TypeError);
  const fakeHost = {ownerDocument: {defaultView: {HTMLElement: class {}}}};
  assert.throws(() => createCanvasRulers(fakeHost, {canvas: {}}), TypeError);
});
