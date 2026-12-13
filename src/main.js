import { getRemovable, GENERATOR_VERSION } from './engine.js';
import { GameSession } from './game-session.js';
import { createPuzzleLoader } from './puzzle-loader.js';
import {CubeView} from './cube-view.js';
import {createProgressStore, STORAGE_KEY} from './storage.js';
import {GameAudio} from './audio.js';
import winVoiceURL from '../assets/audio/you-win.wav?url';
import {setupInstall} from './install.js';
import {normalizeTheme} from './theme.js';
import {setupThemeControls} from './theme-controls.js';
import {createColorWheel} from './color-wheel.js';
import {createWinCelebration} from './celebration.js';
import {setupViewport} from './viewport.js';
import {MAX_HEARTS,MAX_RESETS,recoverResets,restoreResets,spendReset,recoveryCountdown,resetRechargeFraction} from './lives.js';

const $ = id => document.getElementById(id);
setupViewport({window,document});
const store = createProgressStore();
const saved = store.load();
const loader = createPuzzleLoader();
let session, toastTimer, resolveInitialBoard;
const initialBoardReady = new Promise(resolve => { resolveInitialBoard = resolve; });
let generation = 0, busy = false, loading = false, highlighted = null, saveConflict = false;
let theme = normalizeTheme(saved?.theme);
let resets = restoreResets(saved,Date.now());
let bestSize = saved?.bestSize || 5, soundEnabled = saved?.sound ?? true;
let winVoiceEnabled = saved?.winVoice === true;
const requestedMotion = new URLSearchParams(window.location.search).get('motion');
let motionMode = ['auto', 'full', 'reduced'].includes(requestedMotion) ? requestedMotion : saved?.motion || 'full';
const audio = new GameAudio(soundEnabled,{winVoiceURL,winVoiceEnabled});
let view;
const winCelebration = createWinCelebration($('win-confetti'));
$('win-dialog').addEventListener('close',()=>{winCelebration.stop();audio.stopWin();});
function notify(message){ $('toast').textContent=message; $('toast').classList.add('visible'); clearTimeout(toastTimer); toastTimer=setTimeout(()=>$('toast').classList.remove('visible'),3500); }
function seed(){return crypto.getRandomValues(new Uint32Array(1))[0];}
function checkForChanges() {
  if (saveConflict || document.visibilityState === 'hidden' || !store.hasChanged()) return;
  // The other tab owns the latest revision. Never merge two independent move histories.
  saveConflict = true;
  $('save-status').lastChild.textContent = ' Playing without saving';
  $('progress-dialog').showModal();
}
$('reload-progress').addEventListener('click', () => window.location.reload());

async function persist() {
  if (!session || saveConflict) return;
  const result = await store.save({
    ...session.snapshot(), resets, sound: soundEnabled, winVoice: winVoiceEnabled,
    bestSize, motion: motionMode, theme,
  });
  if (result === 'conflict') checkForChanges();
  else if (!saveConflict) $('save-status').lastChild.textContent = result === 'saved'
    ? ' Progress saved' : ' Saving unavailable';
}
function paintResources(now){
  const hearts=Math.max(0,MAX_HEARTS-(session?.crashes ?? 0));
  const recharge=resetRechargeFraction(resets,now);
  document.querySelectorAll('[data-heart]').forEach((icon,index)=>icon.classList.toggle('empty',index>=hearts));
  document.querySelectorAll('[data-reset]').forEach((icon,index)=>{
    const slot=index%MAX_RESETS;
    icon.classList.toggle('empty',slot>=resets.count);
    icon.classList.toggle('recharging',resets.nextAt!==null&&slot===resets.count);
    icon.style.setProperty('--reset-unfilled',`${((1-recharge)*100).toFixed(2)}%`);
  });
  $('hearts').setAttribute('aria-label',`${hearts} ${hearts===1?'heart':'hearts'} remaining`);
  $('reset-tokens').setAttribute('aria-label',`${resets.count} ${resets.count===1?'reset':'resets'} available. Refill hearts.`);
  $('reset-tokens').title=recoveryCountdown(resets,now);
  $('loss-resets').setAttribute('aria-label',`${resets.count} ${resets.count===1?'reset':'resets'} available`);
  $('reset-recharge-progress').hidden=resets.nextAt===null;
  $('reset-recharge-progress').value=Math.round(recharge*100);
  $('reset-recharge-progress').setAttribute('aria-valuetext',recoveryCountdown(resets,now));
}
function refreshResources(save = true){
  const now=Date.now(), recovered=recoverResets(resets,now);
  const changed=recovered.count!==resets.count||recovered.nextAt!==resets.nextAt;
  resets=recovered;
  const crashes = session?.crashes ?? 0;
  paintResources(now);
  $('choose-size').disabled=crashes>=MAX_HEARTS;
  $('hint').disabled=loading || !session || session.lost;
  $('reset-tokens').disabled=loading || !session;
  $('use-reset').hidden=resets.count===0||crashes===0;
  $('use-reset').disabled=crashes===0;
  $('loss-recharge').textContent=recoveryCountdown(resets,now);
  $('loss-title').textContent=crashes>=MAX_HEARTS?'Out of hearts.':'Refill your hearts?';
  $('loss-description').textContent=crashes===0?'Your hearts are full. Each crash costs one heart.'
    : resets.count>0?'Use a reset to refill all five hearts and keep your progress.'
    : 'Go back to wait for a reset, or restart this level.';
  if(changed && save) persist();
}
function openRefill(){
  if(busy || !session)return;
  refreshResources();
  if(!$('loss-dialog').open)$('loss-dialog').showModal();
}
function showLoss(){
  if(!session?.lost)return;
  refreshResources();
  if(!$('loss-dialog').open)$('loss-dialog').showModal();
}
function paintAudioControls() {
  $('sound').setAttribute('aria-pressed', String(soundEnabled));
  $('sound').textContent = soundEnabled ? 'On' : 'Off';
  $('win-voice').setAttribute('aria-pressed', String(winVoiceEnabled));
  $('win-voice').textContent = winVoiceEnabled ? 'On' : 'Off';
}

function update() {
  const { puzzle, removed } = session;
  const count = puzzle.arrows.length;
  const percent = Math.round(removed.size / count * 100);
  $('level').textContent = puzzle.size;
  $('dimension').textContent = `${puzzle.size} × ${puzzle.size}`;
  $('remaining').textContent = count - removed.size;
  $('progress-percent').textContent = `${percent}%`;
  $('completion').setAttribute('aria-valuenow', String(percent));
  $('progress-fill').style.width = `${percent}%`;
  $('hint-label').textContent = session.complete ? 'Next level' : 'Hint';
  refreshResources(false);
  persist();
}

function setLoading(value) {
  busy = loading = value;
  $('cube-stage').setAttribute('aria-busy', String(value));
  $('loading').hidden = !value;
  if (value) $('loading').textContent = 'Shaping your puzzle…';
}

function showBoard(puzzle, progress) {
  session = new GameSession(puzzle, progress);
  bestSize = Math.max(bestSize, puzzle.size);
  view.setPuzzle(puzzle, session.removed, session.blocked);
  view.resetView();
  setLoading(false);
  update();
  if (session.complete) showWin();
  else if (session.lost) showLoss();
  resolveInitialBoard();
}

function start(size, boardSeed = seed(), restore = null) {
  const turn = ++generation;
  winCelebration.stop();
  audio.stopWin();
  if ($('win-dialog').open) $('win-dialog').close();
  if ($('loss-dialog').open) $('loss-dialog').close();
  highlighted = null;
  clearTimeout(toastTimer);
  $('toast').classList.remove('visible');
  setLoading(true);
  refreshResources(false);
  const generatorVersion = restore?.generatorVersion ?? GENERATOR_VERSION;
  loader.load({ size, seed: boardSeed, generatorVersion }, puzzle => {
    if (turn !== generation) return;
    const replacing = Boolean(session);
    showBoard(puzzle, restore);
    if (replacing) notify(`Level ${size} ready.`);
  }, error => {
    if (turn !== generation) return;
    console.error(error);
    setLoading(false);
    refreshResources(false);
    if (session) {
      view.setPuzzle(session.puzzle, session.removed, session.blocked);
      notify('Could not load this level. Your previous puzzle is still here.');
    } else {
      $('loading').textContent = 'Could not load the puzzle. Choose a level in Settings to try again.';
      $('loading').hidden = false;
    }
    resolveInitialBoard();
  });
}

function showWin(celebrate=false){
  const { puzzle } = session;
  const maxed=puzzle.size>=64, dialog=$('win-dialog'), opening=!dialog.open;
  $('win-level').textContent=`Level ${puzzle.size} complete`;
  $('win-description').textContent=`All ${puzzle.arrows.length} arrows cleared.`;
  $('next-level').firstChild.textContent=maxed?'Play again · Level 64 ':`Next level · ${puzzle.size+1} `;
  if(opening)dialog.showModal();
  if(celebrate&&opening){audio.win();winCelebration.play();}
}
async function selectArrow(id, reverse = false) {
  if (busy || !session) return;
  if (session.lost) { showLoss(); return; }
  const move = session.plan(id, reverse);
  if (!move) return;
  highlighted = null;
  view.clearHighlight();
  clearTimeout(toastTimer);
  $('toast').classList.remove('visible');
  busy = true;
  const turn = generation;
  try {
    audio.prepare();
    if (!move.canExit) {
      let impacted = false;
      await view.bumpArrow(id, { move, reverse, onImpact: () => {
        if (turn !== generation || impacted) return;
        impacted = true;
        session.commit(move);
        refreshResources(false);
        persist();
        audio.blocked();
        if (session.crashes === MAX_HEARTS - 1) notify('One heart left.');
      } });
      if (turn === generation && session.lost) showLoss();
      return;
    }

    audio.swoosh();
    // Start the animation with the original route, then save the removal and flips together.
    const departure = view.removeArrow(id, { move, reverse });
    session.commit(move);
    update();
    await departure;
    if (turn === generation && session.complete) showWin(true);
  } finally {
    if (turn === generation) busy = false;
  }
}

function hint() {
  if (busy || !session) return;
  if (session.lost) { showLoss(); return; }
  if (session.complete) { showWin(); return; }
  highlighted = session.hint();
  if (!highlighted) return;
  view.focusFace(highlighted.face);
  view.highlight(highlighted.id, 'hint', Boolean(highlighted.reverse));
  notify(highlighted.bidirectional
    ? 'The highlighted arrowhead has a clear route. Tap its half of the line.'
    : 'The highlighted arrow has a clear route. Tap it to let it go.');
}

paintAudioControls();
try {
  view = new CubeView($('cube-stage'), { onSelect: selectArrow, motion: motionMode, theme });
  start(saved?.size || 5, saved?.seed ?? seed(), saved);
} catch (error) {
  console.error(error);
  $('loading').textContent = 'The 3D view could not start. Enable hardware acceleration or try another browser.';
  resolveInitialBoard();
}
setupThemeControls({document,initial:theme,createWheel:createColorWheel,onChange:colors=>{theme=colors;view?.setTheme(theme);persist();}});
$('motion-select').value=motionMode;
if(['auto','full','reduced'].includes(requestedMotion)){
  const cleanURL=new URL(window.location.href);
  cleanURL.searchParams.delete('motion');
  window.history.replaceState(window.history.state,'',cleanURL);
}
$('motion-select').addEventListener('change',()=>{
  motionMode=$('motion-select').value;
  view.setMotionMode(motionMode);
  persist();
  notify(motionMode==='full'?'Full arrow animations enabled.':motionMode==='reduced'?'Reduced motion enabled.':'Motion follows your device settings.');
});
$('hint').addEventListener('click',hint);
function restartPuzzle() {
  if (busy || !session) return;
  generation++;
  highlighted = null;
  $('loss-dialog').close();
  // All mutable board state, including purple markers, resets in the new session.
  showBoard(session.puzzle, null);
  notify('A fresh start on the same puzzle.');
}
$('loss-restart').addEventListener('click',restartPuzzle);
$('use-reset').addEventListener('click',()=>{
  if(busy || !session?.crashes)return;
  const spent=spendReset(resets,Date.now());
  if(!spent){refreshResources();return;}
  resets=spent;session.refill();
  $('loss-dialog').close();
  update();
  notify('Hearts refilled.');
});
$('reset-tokens').addEventListener('click',openRefill);
$('loss-close').addEventListener('click',()=>$('loss-dialog').close());
$('sound').addEventListener('click', () => {
  soundEnabled = !soundEnabled;
  audio.setEnabled(soundEnabled);
  paintAudioControls();
  persist();
  if (soundEnabled) audio.swoosh();
});
$('win-voice').addEventListener('click', () => {
  winVoiceEnabled = !winVoiceEnabled;
  audio.setWinVoiceEnabled(winVoiceEnabled);
  if (winVoiceEnabled) audio.prepare();
  paintAudioControls();
  persist();
});
$('choose-size').addEventListener('click', () => {
  if (session?.lost) { showLoss(); return; }
  $('settings-dialog').close();
  $('size-input').value = session?.puzzle.size ?? saved?.size ?? 5;
  clearSizeError();
  syncChoice();
  $('difficulty-dialog').showModal();
});
if (!('commandForElement' in HTMLButtonElement.prototype)) {
  import('./dialog-invokers.js');
}
let sharing = false;
$('share-game').addEventListener('click', async () => {
  if (sharing) return;
  sharing = true;
  const url = $('public-game-url').href;
  try {
    if (typeof navigator.share === 'function') {
      try {
        await navigator.share({ title: 'Arrow Cube', url });
        return;
      } catch (error) {
        if (error.name === 'AbortError') return;
      }
    }
    try {
      await navigator.clipboard.writeText(url);
      notify('Game link copied.');
    } catch {
      const link = $('share-link');
      link.value = url;
      $('share-dialog').showModal();
      link.select();
    }
  } finally {
    sharing = false;
  }
});
document.querySelectorAll('[data-close]').forEach(button=>button.addEventListener('click',()=>button.closest('dialog').close()));
// A stray tap or Escape must not silently put this tab into unsaved play.
$('progress-dialog').addEventListener('cancel', event => event.preventDefault());
document.querySelectorAll('dialog').forEach(dialog => {
  if ([$('progress-dialog'), $('loss-dialog'), $('theme-dialog')].includes(dialog)) return;
  dialog.addEventListener('click', event => {
    if (event.target !== dialog) return;
    const r = dialog.getBoundingClientRect();
    if (event.clientX < r.left || event.clientX > r.right ||
        event.clientY < r.top || event.clientY > r.bottom) dialog.close();
  });
});
function clearSizeError(){
  $('size-input').setAttribute('aria-invalid','false');
  $('size-input').setAttribute('aria-describedby','size-help');
  $('size-error').textContent='';
}
function showSizeError(){
  $('size-error').textContent='Please enter a whole number from 2 to 64.';
  $('size-input').setAttribute('aria-invalid','true');
  $('size-input').setAttribute('aria-describedby','size-help size-error');
  $('size-input').focus();
}
function syncChoice(){
  const size=$('size-input').valueAsNumber;
  document.querySelectorAll('[data-size]').forEach(button=>{
    const selected=Number(button.dataset.size)===size;
    button.classList.toggle('selected',selected);
    button.setAttribute('aria-pressed',String(selected));
  });
  $('start-cube-label').textContent=$('size-input').validity.valid?`Start ${size} × ${size} cube`:'Start this cube';
}
document.querySelectorAll('[data-size]').forEach(button=>button.addEventListener('click',()=>{$('size-input').value=button.dataset.size;clearSizeError();syncChoice();}));
$('size-input').addEventListener('focus',event=>event.target.select());
$('size-input').addEventListener('input',()=>{clearSizeError();syncChoice();});
$('size-input').addEventListener('invalid',event=>{event.preventDefault();showSizeError();});
$('difficulty-form').addEventListener('submit',event=>{
  event.preventDefault();
  const size=$('size-input').valueAsNumber;
  if(!Number.isInteger(size)||size<2||size>64){showSizeError();return;}
  $('difficulty-dialog').close();
  start(size);
});
$('next-level').addEventListener('click', () => start(Math.min(64, session.puzzle.size + 1)));
$('cube-stage').addEventListener('keydown', event => {
  if (event.defaultPrevented || !view) return;
  const rotations = { ArrowLeft: [-.22, 0], ArrowRight: [.22, 0], ArrowUp: [0, -.22], ArrowDown: [0, .22] };
  if (rotations[event.key]) {
    event.preventDefault();
    view.rotateBy(...rotations[event.key]);
  } else if (event.key.toLowerCase() === 'h') {
    event.preventDefault();
    hint();
  } else if (event.key === 'Enter' && highlighted) {
    event.preventDefault();
    selectArrow(highlighted.id, Boolean(highlighted.reverse));
  }
});

setupInstall($('install'), { initialBoardReady });
setInterval(() => {
  if (document.visibilityState !== 'hidden' && resets.nextAt !== null) refreshResources();
}, 1000);
function resume() {
  if (document.visibilityState === 'hidden') return;
  checkForChanges();
  refreshResources();
}
document.addEventListener('visibilitychange', resume);
window.addEventListener('pageshow', resume);
window.addEventListener('storage', event => {
  if (event.key === STORAGE_KEY || event.key === null) checkForChanges();
});
window.addEventListener('pagehide', () => {
  winCelebration.stop();
  audio.stopWin();
});

// Read-only diagnostics for reproducible QA. Only explicit diagnostics need every exit.
window.__arrowCube = { getState() {
  const puzzle = session?.puzzle;
  const available = puzzle ? getRemovable(puzzle, session.removed) : [];
  const crashes = session?.crashes ?? 0;
  return {
    ...session?.snapshot(), gridSize: puzzle?.gridSize ?? puzzle?.size,
    remaining: puzzle ? puzzle.arrows.length - session.removed.size : 0,
    crashes, hearts: MAX_HEARTS - crashes, resets: { ...resets }, lost: session?.lost ?? false,
    available: available.map(a => a.id),
    availableMoves: available.map(a => ({ id: a.id, reverse: Boolean(a.reverse) })),
    wrapEdges: puzzle?.wrapEdges?.map(edge => [...edge]) ?? [],
    redirectors: puzzle?.redirectors?.map(marker => ({ ...marker })) ?? [],
    bidirectional: puzzle?.arrows.filter(a => a.bidirectional).map(a => a.id) ?? [],
    busy, loading, motion: motionMode, reducedMotion: view?.reducedMotion,
  };
} };
