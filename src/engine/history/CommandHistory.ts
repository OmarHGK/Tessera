/**
 * Tessera CommandHistory — Deterministic Reversible Undo/Redo Stack
 *
 * Manages bounded undo/redo stacks with automatic merge coalescing for
 * rapid continuous edits (e.g., inspector sliders) without snapshotting boards.
 */

import type { BoardDocument } from '../../types/document';
import type { CanvasCommand, HistoryState } from '../types';

export class CommandHistory {
  private undoStack: CanvasCommand[] = [];
  private redoStack: CanvasCommand[] = [];
  private readonly maxDepth: number;

  constructor(maxDepth = 200) {
    this.maxDepth = Math.max(10, maxDepth);
  }

  /** Executes `command` against `doc`, records it (merging if eligible), and clears redo stack. */
  execute(doc: BoardDocument, command: CanvasCommand): BoardDocument {
    const nextDoc = command.execute(doc);
    this.pushExecuted(command);
    return nextDoc;
  }

  /**
   * Records an already-executed command onto the undo stack (used after live
   * pointer drag/resize transactions commit) and clears the redo stack.
   */
  pushExecuted(command: CanvasCommand): void {
    const top = this.undoStack[this.undoStack.length - 1];
    if (top && top.canMerge && top.merge && top.canMerge(command)) {
      this.undoStack[this.undoStack.length - 1] = top.merge(command);
    } else {
      this.undoStack.push(command);
      if (this.undoStack.length > this.maxDepth) {
        this.undoStack.shift();
      }
    }
    this.redoStack = [];
  }

  undo(doc: BoardDocument): BoardDocument | null {
    const command = this.undoStack.pop();
    if (!command) return null;
    const prevDoc = command.undo(doc);
    this.redoStack.push(command);
    return prevDoc;
  }

  redo(doc: BoardDocument): BoardDocument | null {
    const command = this.redoStack.pop();
    if (!command) return null;
    const nextDoc = command.execute(doc);
    this.undoStack.push(command);
    return nextDoc;
  }

  canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  getUndoLabel(): string | null {
    return this.undoStack.length > 0
      ? this.undoStack[this.undoStack.length - 1].label
      : null;
  }

  getRedoLabel(): string | null {
    return this.redoStack.length > 0
      ? this.redoStack[this.redoStack.length - 1].label
      : null;
  }

  getState(): HistoryState {
    return {
      canUndo: this.undoStack.length > 0,
      canRedo: this.redoStack.length > 0,
      undoLabel: this.getUndoLabel(),
      redoLabel: this.getRedoLabel(),
      undoCount: this.undoStack.length,
      redoCount: this.redoStack.length,
    };
  }

  clear(): void {
    this.undoStack = [];
    this.redoStack = [];
  }
}
