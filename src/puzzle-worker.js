import { generatePuzzle } from './engine.js';

self.onmessage = ({ data: { size, seed, generatorVersion } }) => {
  try {
    self.postMessage({ puzzle: generatePuzzle(size, seed, generatorVersion) });
  } catch (error) {
    self.postMessage({ error: error.message });
  }
};
