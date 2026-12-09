import type {CanvasInstance} from './index.js';
/**
 * The canvas surface the rulers read: guide state only. Rulers never change the canvas. Ticks follow the camera when
 * `getCamera` and `subscribe` exist (canvases with a camera); otherwise they stay fixed.
 */
export type CanvasRulersSource = Pick<CanvasInstance,'getGuides'|'subscribeGuides'|'setGuideLines'> & Partial<Pick<CanvasInstance,'getCamera'|'subscribe'>>;
export interface CanvasRulersOptions {
  /** The canvas whose selection and snapping the rulers show. */
  canvas:CanvasRulersSource;
}
/** Removes the rulers, their guide lines and their listeners. Idempotent. */
export interface CanvasRulers {
  /** Removes every guide line the user drew and tells the canvas. Safe to call at any time. */
  clearGuides():void;
  destroy():void;
}
/**
 * Mounts a top and a left ruler over `host`, in screen pixels from its padding-box top-left. The host must be positioned
 * (position: relative or absolute), as the canvas itself requires. Importing this module draws nothing.
 */
export declare function createCanvasRulers(host:HTMLElement,options:CanvasRulersOptions):CanvasRulers;
