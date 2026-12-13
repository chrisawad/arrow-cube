import test from 'node:test';
import assert from 'node:assert/strict';
import { generatePuzzle } from '../src/engine.js';
import { createPuzzleLoader } from '../src/puzzle-loader.js';

const request = { size: 5, seed: 12345, generatorVersion: 12 };

function worker() {
  return {
    postMessage(data) { this.sent = data; },
    terminate() { this.terminated = true; },
  };
}

test('the loader sends the exact seed and generator, retires the worker and ignores late replies', () => {
  const workers = [worker(), worker(), worker()];
  const [first, second, third] = workers;
  const loader = createPuzzleLoader(() => workers.shift());
  const puzzles = [];
  const load = seed => loader.load({ ...request, seed }, puzzle => puzzles.push(puzzle), assert.fail);
  load(42);
  load(request.seed);
  assert.equal(first.terminated, true);
  assert.deepEqual(second.sent, request);
  first.onmessage({ data: { puzzle: 'superseded' } });
  first.onerror({ preventDefault: assert.fail });
  second.onmessage({ data: { puzzle: 'current' } });
  assert.equal(second.terminated, true);
  load(0);
  loader.cancel();
  assert.equal(third.terminated, true);
  third.onmessage({ data: { puzzle: 'cancelled' } });
  assert.deepEqual(puzzles, ['current']);
});

test('blocked workers, post failures and module load errors all regenerate the same legacy board', () => {
  const expected = generatePuzzle(request.size, request.seed, request.generatorVersion);
  for (const failure of ['constructor', 'post', 'module']) {
    const stub = worker();
    const loader = createPuzzleLoader(() => {
      if (failure === 'constructor') throw new Error('workers disabled');
      if (failure === 'post') stub.postMessage = () => { throw new Error('post failed'); };
      return stub;
    });
    const puzzles = [];
    loader.load(request, puzzle => puzzles.push(puzzle), assert.fail);
    if (failure === 'module') stub.onerror({ preventDefault() {} });
    if (failure !== 'constructor') assert.equal(stub.terminated, true);
    assert.deepEqual(puzzles, [expected], failure);
  }
});

test('a worker-reported generator failure is surfaced once without retrying on the main thread', () => {
  const stub = worker();
  const loader = createPuzzleLoader(() => stub);
  const errors = [];
  loader.load(request, assert.fail, error => errors.push(error.message));
  stub.onmessage({ data: { error: 'generation failed' } });
  stub.onerror({ preventDefault: assert.fail });
  assert.equal(stub.terminated, true);
  assert.deepEqual(errors, ['generation failed']);
});
