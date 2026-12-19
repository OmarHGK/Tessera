import type { CanvasController } from '../engine';

let currentController: CanvasController | null = null;

export function setCanvasController(controller: CanvasController | null): void {
  currentController = controller;
}

export function getCanvasController(): CanvasController | null {
  return currentController;
}
