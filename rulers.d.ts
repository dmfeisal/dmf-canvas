import type {CanvasInstance} from './index.js';
/** The canvas surface the rulers read: guide state only. Rulers never change the canvas. */
export type CanvasRulersSource = Pick<CanvasInstance,'getGuides'|'subscribeGuides'>;
export interface CanvasRulersOptions {
  /** The canvas whose selection and snapping the rulers show. */
  canvas:CanvasRulersSource;
}
/** Removes the rulers and their listeners. Idempotent. */
export interface CanvasRulers { destroy():void; }
/**
 * Mounts a top and a left ruler over `host`, in screen pixels from its padding-box top-left. The host must be positioned
 * (position: relative or absolute), as the canvas itself requires. Importing this module draws nothing.
 */
export declare function createCanvasRulers(host:HTMLElement,options:CanvasRulersOptions):CanvasRulers;
