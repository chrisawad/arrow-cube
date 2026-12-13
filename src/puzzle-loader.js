import { generatePuzzle } from './engine.js';

function createWorker() {
  return new Worker(new URL('./puzzle-worker.js', import.meta.url), { type: 'module' });
}

/** A new request preempts even a CPU-bound worker. Termination also frees its route caches. */
export function createPuzzleLoader(makeWorker = createWorker) {
  let active;
  function cancel() {
    active?.terminate();
    active = undefined;
  }

  function load(request, onPuzzle, onError) {
    cancel();
    const { size, seed, generatorVersion } = request;

    // Keep the same seed and version in browsers that block module workers.
    function fallback() {
      let puzzle;
      try { puzzle = generatePuzzle(size, seed, generatorVersion); }
      catch (error) { onError(error); return; }
      onPuzzle(puzzle);
    }

    try {
      const worker = active = makeWorker();
      worker.onmessage = ({ data }) => {
        if (active !== worker) return;
        cancel();
        if (data.error) onError(new Error(data.error));
        else onPuzzle(data.puzzle);
      };
      worker.onerror = event => {
        if (active !== worker) return;
        event.preventDefault();
        cancel();
        fallback();
      };
      worker.postMessage(request);
    } catch {
      cancel();
      fallback();
    }
  }
  return { load, cancel };
}
