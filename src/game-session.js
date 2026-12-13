// @ts-check
import { getArrowMove, getFirstRemovable } from './engine.js';
import { applyRedirectorFlips, flippedRedirectorIds, restoreRedirectors } from './routing.js';
import { MAX_HEARTS, normalizeCrashes } from './lives.js';

/**
 * @typedef {number | string} Id
 * @typedef {{size: number, seed: Id, generatorVersion: number, arrows: {id: Id}[]}} Board
 * @typedef {{removed?: Id[], blocked?: Id[], flippedRedirectors?: Id[], moves?: number, crashes?: number}} Progress
 * @typedef {{arrow: {id: Id}, canExit: boolean, reverse: boolean, route: object}} Move
 */

/** A single board's rules and progress, independent of the DOM and animation timing. */
export class GameSession {
  /** @param {Board} puzzle @param {Progress | null} [progress] */
  constructor(puzzle, progress) {
    this.puzzle = puzzle;
    restoreRedirectors(puzzle, progress?.flippedRedirectors);
    const valid = new Set(puzzle.arrows.map(arrow => arrow.id));
    this.removed = new Set((progress?.removed ?? []).filter(id => valid.has(id)));
    this.blocked = new Set((progress?.blocked ?? []).filter(id => valid.has(id) && !this.removed.has(id)));
    this.moves = progress?.moves ?? 0;
    this.crashes = normalizeCrashes(progress?.crashes);
  }

  get complete() { return this.removed.size === this.puzzle.arrows.length; }
  get lost() { return this.crashes >= MAX_HEARTS; }

  hint() {
    return this.lost ? null : getFirstRemovable(this.puzzle, this.removed);
  }

  /** @param {Id} id @returns {Move | null} */
  plan(id, reverse = false) {
    return this.lost ? null : getArrowMove(this.puzzle, id, this.removed, reverse);
  }

  /** Commit at departure for an exit, or on the first impact for a crash.
   * @param {Move} move
   */
  commit(move) {
    const id = move.arrow.id;
    if (move.canExit) {
      applyRedirectorFlips(this.puzzle, move.route);
      this.removed.add(id);
      this.blocked.delete(id);
      this.moves++;
    } else {
      this.blocked.add(id);
      this.crashes++;
    }
  }

  refill() { this.crashes = 0; }

  snapshot() {
    const { size, seed, generatorVersion } = this.puzzle;
    return {
      size, seed, generatorVersion, moves: this.moves, crashes: this.crashes,
      removed: [...this.removed], blocked: [...this.blocked],
      flippedRedirectors: flippedRedirectorIds(this.puzzle),
    };
  }
}
