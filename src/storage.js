import { getGridSizeForVersion } from './cube-surface.js';
import { restoreResets, normalizeCrashes } from './lives.js';
import { DEFAULT_THEME, THEME_VERSION, normalizeTheme } from './theme.js';

export const STORAGE_KEY = 'arrow-cube-progress-v1';
const VERSION = 1;

function validId(id) {
  return (Number.isSafeInteger(id) && id >= 0) ||
    (typeof id === 'string' && id.length > 0 && id.length <= 80);
}

/** Treat storage as untrusted input. Return null rather than breaking game startup. */
export function normalizeProgress(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  if (value.version !== undefined && value.version !== VERSION) return null;
  // Generator identity is separate from storage schema: old seeds must recreate
  // their original board so saved removed IDs still refer to the same arrows.
  const generatorVersion = value.generatorVersion === undefined ? 1 : value.generatorVersion;
  if (!Number.isInteger(generatorVersion) || generatorVersion < 1 || generatorVersion > 13) return null;
  if (!Number.isInteger(value.size) || value.size < 2 || value.size > 64) return null;
  const seedValid = (Number.isSafeInteger(value.seed) && value.seed >= 0 && value.seed <= 0xffffffff) ||
    (typeof value.seed === 'string' && value.seed.length > 0 && value.seed.length <= 128);
  const gridSize = getGridSizeForVersion(value.size, generatorVersion);
  if (!seedValid || !Array.isArray(value.removed) || value.removed.length > 6 * gridSize ** 2) return null;
  if (!value.removed.every(validId)) return null;
  const removed = [...new Set(value.removed)];
  const blockedValue = value.blocked === undefined ? [] : value.blocked;
  if (!Array.isArray(blockedValue) || blockedValue.length > 6 * gridSize ** 2 || !blockedValue.every(validId)) return null;
  const blocked = [...new Set(blockedValue)];
  const flippedValue = value.flippedRedirectors === undefined ? [] : value.flippedRedirectors;
  if (!Array.isArray(flippedValue) || flippedValue.length > 32 || !flippedValue.every(validId)) return null;
  const flippedRedirectors = [...new Set(flippedValue)];
  if (!Number.isSafeInteger(value.moves) || value.moves < 0 || value.moves > 100000000) return null;
  const bestSize = Number.isInteger(value.bestSize) && value.bestSize >= value.size && value.bestSize <= 64
    ? value.bestSize : value.size;
  const motion = ['auto', 'full', 'reduced'].includes(value.motion) ? value.motion : 'full';
  return { version: VERSION, generatorVersion, size: value.size, seed: value.seed, removed, blocked,
    flippedRedirectors, moves: value.moves, sound: value.sound !== false, winVoice: value.winVoice === true, bestSize, motion,
    crashes: normalizeCrashes(value.crashes), resets: restoreResets(value), theme: normalizeTheme(value.theme), themeVersion: THEME_VERSION };
}

function parseSave(raw) {
  try {
    if (!raw || raw.length > 1000000) return null;
    const value = JSON.parse(raw);
    if (value.version !== VERSION) return null;
    const progress = normalizeProgress(value);
    if (!progress) return null;
    // Upgrade previous edge defaults once using the version that supplied them.
    const oldDefault = value.themeVersion === undefined ? '#ffff00' : value.themeVersion === 1 ? '#b000a7' : null;
    if (progress.theme.edge === oldDefault) progress.theme.edge = DEFAULT_THEME.edge;
    const revision = Number.isSafeInteger(value.revision) && value.revision >= 0 ? value.revision : 0;
    return { progress, revision };
  } catch { return null; }
}

function readSave() {
  return globalThis.localStorage.getItem(STORAGE_KEY) ?? null;
}

export function loadProgress() {
  try { return parseSave(readSave())?.progress ?? null; }
  catch { return null; }
}

export function saveProgress(value) {
  const normalized = normalizeProgress(value);
  if (!normalized) return false;
  try {
    globalThis.localStorage.setItem(STORAGE_KEY, JSON.stringify(normalized));
    return true;
  } catch { return false; }
}

/** One store per game window. Only load() can adopt another window's changes. */
export function createProgressStore() {
  let baseline;

  function load() {
    let raw = null;
    try { raw = readSave(); } catch { /* Play without storage. */ }
    const { progress = null, revision = 0 } = parseSave(raw) ?? {};
    baseline = { raw, revision, content: JSON.stringify(progress) };
    return progress;
  }

  function hasChanged() {
    try { return !!baseline && readSave() !== baseline.raw; }
    catch { return false; }
  }

  async function save(value) {
    // Snapshot mutable arrays, theme and resources before waiting for the lock.
    const progress = normalizeProgress(value);
    const loaded = baseline;
    if (!progress || !loaded) return 'unavailable';

    function commit() {
      try {
        // Exact comparison also catches legacy writers and storage clears.
        // A reload invalidates queued writes from the previous board.
        if (loaded !== baseline || readSave() !== loaded.raw) return 'conflict';
        const content = JSON.stringify(progress);
        if (content === loaded.content) return 'saved';
        const revision = loaded.revision + 1;
        const raw = JSON.stringify({ ...progress, revision });
        globalThis.localStorage.setItem(STORAGE_KEY, raw);
        Object.assign(loaded, { raw, revision, content });
        return 'saved';
      } catch { return 'unavailable'; }
    }

    try {
      const locks = globalThis.navigator?.locks;
      if (locks?.request) return await locks.request(STORAGE_KEY, commit);
    } catch { /* Some embedded browsers deny Web Locks. */ }
    // HTTP LAN previews also lack Web Locks. Still check for stale data.
    return commit();
  }

  return { load, hasChanged, save };
}
