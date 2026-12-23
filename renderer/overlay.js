import { mountMascot } from './mascot.js';

const container = document.getElementById('mascote');
const touch = document.getElementById('mascot-touch');
const menuButton = document.getElementById('mascot-menu-button');
const actions = document.getElementById('mascot-actions');
const pauseButton = actions.querySelector('[data-action="pause"]');
const status = document.getElementById('mascot-message');
const compatibility = document.getElementById('mascot-compatibility');
const coachBadge = document.getElementById('mascot-coach');
const coachLabel = document.getElementById('mascot-coach-status');
const coachStop = document.getElementById('mascot-coach-stop');
const bridge = window.astras;
container.dataset.solid = String(new URLSearchParams(location.search).get('solid') === '1');
function renderStatus({ mode, reason }) {
  container.dataset.renderer = mode;
  compatibility.hidden = mode === '3d' || reason === 'initializing';
  bridge?.invoke('overlay:renderStatus', { mode, reason }).catch(() => {});
}
renderStatus({ mode: 'poster', reason: 'initializing' });
const mascot = mountMascot(document.getElementById('mascot-stage'), {
  quality: 'balanced', fps: 24, interactive: false, visibilityManaged: true,
  externalFallback: true, onRenderStatus: renderStatus,
});
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
const requestedActions = new Set();
const clamp = (value, min, max) => Math.min(Math.max(min, max), Math.max(min, value));
const positionKey = ({ x, y }) => `${x}:${y}`;
const rectangle = display => display.workArea ?? display.bounds ?? display;
const displayKey = display => display.id ?? positionKey(rectangle(display));
const movementKinds = new Set(['walk', 'run', 'flight']);
const engagedStates = new Set(['listening', 'thinking', 'speaking']);
const pacing = { walk: 10, run: 17, flight: 15 };
const coachStatusLabels = { watching: 'Coach observando a tela', paused: 'Coach pausado' };

let cursor;
let settings = { state: 'idle', coachStatus: 'idle', behavior: 'roam', appearance: {}, paused: false, clickThrough: false };
let position;
let drag;
let target;
let manualMotion;
let lastRequested;
let updatePending = false;
let queuedPosition;
let suppressClick = false;
let messageTimer;
let lastMessage;
let routeIndex = 0;
let nextWalk = performance.now() + 450;

function displayAt(x, y, displays) {
  return displays.find(display => {
    const box = rectangle(display);
    return x >= box.x && x < box.x + box.width && y >= box.y && y < box.y + box.height;
  });
}

function boundedPosition(display, x, y) {
  const area = rectangle(display);
  return {
    x: clamp(x, area.x, area.x + area.width - position.width),
    y: clamp(y, area.y, area.y + area.height - position.height),
    display,
  };
}

function place(x, y) {
  if (!bridge) return;
  const next = { x: Math.round(x), y: Math.round(y) };
  if (updatePending) { queuedPosition = next; return; }
  if (lastRequested && positionKey(lastRequested) === positionKey(next)) return;
  lastRequested = next;
  updatePending = true;
  bridge.invoke('overlay:position', next).then(result => {
    if (Number.isFinite(result?.bounds?.x) && Number.isFinite(result?.bounds?.y)) {
      position = { ...position, ...result.bounds };
    }
  }).catch(error => {
    console.warn('Não foi possível mover o mascote.', error.message);
    lastRequested = undefined;
  }).finally(() => {
    updatePending = false;
    if (queuedPosition) {
      const pending = queuedPosition;
      queuedPosition = undefined;
      place(pending.x, pending.y);
    }
  });
}

function setMenu(open, focus = false) {
  actions.hidden = !open;
  menuButton.setAttribute('aria-expanded', String(open));
  if (focus) (open ? actions.querySelector('button:not(:disabled)') : menuButton)?.focus();
}

function showMessage(text, duration = 7200) {
  window.clearTimeout(messageTimer);
  const message = typeof text === 'string' ? text.trim().slice(0, 180) : '';
  status.hidden = !message;
  status.textContent = message;
  if (message) messageTimer = window.setTimeout(() => { status.hidden = true; status.textContent = ''; }, duration);
}

function updateControls() {
  container.dataset.clickThrough = String(settings.clickThrough);
  touch.disabled = Boolean(settings.clickThrough);
  if (settings.clickThrough) setMenu(false);
  pauseButton.textContent = settings.paused ? 'Retomar passeio' : 'Pausar passeio';
  const stopButton = actions.querySelector('[data-action="stopSpeech"]');
  stopButton.disabled = settings.state !== 'speaking' && !requestedActions.has('greet') && !requestedActions.has('listen');
  const coachLabelText = Object.hasOwn(coachStatusLabels, settings.coachStatus) ? coachStatusLabels[settings.coachStatus] : '';
  if (!coachLabelText && coachStop === document.activeElement && !settings.clickThrough) menuButton.focus();
  container.dataset.coach = coachLabelText ? settings.coachStatus : 'idle';
  if (coachLabel.textContent !== coachLabelText) coachLabel.textContent = coachLabelText;
  coachBadge.hidden = !coachLabelText;
  coachStop.hidden = Boolean(settings.clickThrough);
  coachStop.disabled = !bridge || requestedActions.has('stopCoach');
}

function beginMotion(kind, now = performance.now()) {
  if (!movementKinds.has(kind)) return;
  const durations = { walk: 8000, run: 4500, flight: 5700 };
  manualMotion = { kind, until: now + durations[kind] };
  target = undefined;
  nextWalk = now;
}

function settingsUpdate(update) {
  if (typeof update === 'string') update = { state: update };
  if (!update) return;
  const previousBehavior = settings.behavior;
  settings = { ...settings, ...update, appearance: { ...settings.appearance, ...update.appearance } };
  if (settings.behavior === 'wander') settings.behavior = 'roam';
  if (update.appearance) mascot.setAppearance(settings.appearance);
  mascot.setSuspended(Boolean(settings.suspended));
  const pose = ['taskbar', 'window'].includes(settings.behavior) ? 'resting' : 'idle';
  mascot.setState(settings.behavior === 'sleep' ? 'sleep' : settings.state === 'idle' || !settings.state ? pose : settings.state);
  if (settings.behavior !== previousBehavior) {
    target = undefined;
    nextWalk = performance.now() + 300;
    if (pose === 'resting') mascot.playMotion('sit');
  }
  if (Number.isFinite(update.voiceLevel)) mascot.setVoiceLevel(update.voiceLevel);
  if (Object.hasOwn(update, 'message') && update.message !== lastMessage) {
    lastMessage = update.message;
    showMessage(update.message);
  }
  if (movementKinds.has(update.motion)) {
    if (settings.paused) mascot.playMotion(update.motion);
    else beginMotion(update.motion);
  } else if (update.motion) mascot.playMotion(update.motion);
  updateControls();
}

function cursorUpdate(update) {
  if (!update?.window) return;
  cursor = update;
  position = update.window;
  mascot.setPointer((update.x - position.x - position.width * .5) / Math.max(260, position.width * 1.6),
    (update.y - position.y - position.height * .5) / Math.max(210, position.height * 1.6));
}

async function interact(kind) {
  if (!bridge || requestedActions.has(kind)) return;
  requestedActions.add(kind);
  updateControls();
  if (kind === 'greet') mascot.playMotion('wave');
  try {
    const result = await bridge.invoke('overlay:interact', { kind });
    if (result?.text) showMessage([result.text, result.feedback].filter(Boolean).join(' '));
    if (typeof result?.paused === 'boolean') settings.paused = result.paused;
    if (kind === 'stopCoach' && result?.coachStatus === 'idle') settings.coachStatus = 'idle';
    if (kind === 'walk') {
      setMenu(false);
      nextWalk = performance.now() + 220;
      if (!manualMotion && !settings.paused) beginMotion('walk');
    }
    if (kind === 'resume') {
      setMenu(false);
      nextWalk = performance.now() + 280;
    }
  } catch (error) {
    showMessage(error.message || 'A ação está indisponível.');
  } finally {
    requestedActions.delete(kind);
    updateControls();
  }
}

function chooseDestination(displays, currentDisplay, manual) {
  const currentIndex = displays.indexOf(currentDisplay);
  routeIndex++;
  const cross = displays.length > 1 && routeIndex % 3 === 0;
  const display = cross ? displays[(currentIndex + 1) % displays.length] : currentDisplay;
  const area = rectangle(display);
  const freeWidth = Math.max(0, area.width - position.width);
  const freeHeight = Math.max(0, area.height - position.height);
  const goRight = position.x + position.width / 2 <= area.x + area.width / 2;
  const horizontal = goRight ? .86 + Math.random() * .09 : .05 + Math.random() * .09;
  const vertical = manual?.kind === 'flight' ? .12 + Math.random() * .34 : .48 + Math.random() * .36;
  const destination = boundedPosition(display, area.x + freeWidth * horizontal, area.y + freeHeight * vertical);
  if (manual && !cross) {
    const dx = destination.x - position.x;
    const dy = destination.y - position.y;
    const distance = Math.hypot(dx, dy);
    const maxTravel = { walk: 520, run: 610, flight: 690 }[manual.kind];
    if (distance > maxTravel) return boundedPosition(display, position.x + dx * maxTravel / distance, position.y + dy * maxTravel / distance);
  }
  return destination;
}

function nextDestination(now, displays, currentDisplay, manual) {
  const behavior = settings.behavior;
  if (manual || behavior === 'roam') {
    if (!target && now >= nextWalk) target = chooseDestination(displays, currentDisplay, manual);
    return target;
  }
  if (behavior === 'follow') {
    const display = displayAt(cursor.x, cursor.y, displays) ?? currentDisplay;
    const horizontal = cursor.x < position.x + position.width / 2 ? -position.width - 35 : 44;
    return boundedPosition(display, cursor.x + horizontal, cursor.y + 34);
  }
  if (behavior === 'taskbar') {
    const area = rectangle(currentDisplay);
    return boundedPosition(currentDisplay, position.x, area.y + area.height - position.height);
  }
  if (behavior === 'window' && cursor.activeWindow) {
    const active = cursor.activeWindow;
    const display = displayAt(active.x + active.width / 2, active.y + Math.min(100, active.height / 2), displays) ?? currentDisplay;
    return boundedPosition(display, active.x + active.width - position.width - 18, active.y - position.height + 20);
  }
  return undefined;
}

function movementFrame() {
  const now = performance.now();
  if (manualMotion && now >= manualMotion.until) { manualMotion = undefined; target = undefined; }
  const manual = manualMotion;
  const hoverHold = !settings.clickThrough && (touch.matches(':hover') || coachBadge.matches(':hover'));
  if (!cursor || !position || drag || settings.suspended || settings.paused || !actions.hidden ||
      (hoverHold && !manual) || engagedStates.has(settings.state) || (reducedMotion.matches && !manual)) {
    mascot.setLocomotion();
    return;
  }
  const displays = cursor.monitors ?? [];
  if (!displays.length) return;
  const display = displayAt(position.x + position.width / 2, position.y + position.height / 2, displays) ?? displays[0];
  const destination = nextDestination(now, displays, display, manual);
  if (!destination) { mascot.setLocomotion(); return; }
  const dx = destination.x - position.x;
  const dy = destination.y - position.y;
  const distance = Math.hypot(dx, dy);
  if (distance < 3) {
    if (target === destination) {
      target = undefined;
      manualMotion = undefined;
      nextWalk = now + 2400 + Math.random() * 2200;
    }
    mascot.setLocomotion();
    return;
  }
  const speed = Number.isFinite(settings.appearance.speed) ? clamp(settings.appearance.speed, .25, 3) : 1;
  const kind = manual?.kind ?? 'walk';
  const step = Math.min(distance, pacing[kind] * speed);
  const heading = dx / distance;
  const next = { x: Math.round(position.x + heading * step), y: Math.round(position.y + dy / distance * step) };
  mascot.setLocomotion(kind, heading);
  if (displayKey(display) !== displayKey(destination.display) && lastRequested && positionKey(lastRequested) === positionKey(next)) {
    // Continue at the entry edge of a monitor separated by an unavailable work area.
    const edge = boundedPosition(destination.display, position.x, position.y);
    place(edge.x, edge.y);
  } else place(next.x, next.y);
}

const offState = bridge?.on('overlay:state', settingsUpdate);
const offCursor = bridge?.on('overlay:cursor', cursorUpdate);
const update = window.setInterval(movementFrame, 56);
coachStop.addEventListener('click', () => void interact('stopCoach'));
menuButton.addEventListener('click', () => setMenu(actions.hidden, true));
actions.addEventListener('click', event => {
  const kind = event.target.closest('[data-action]')?.dataset.action;
  if (kind) void interact(kind === 'pause' && settings.paused ? 'resume' : kind);
});
container.addEventListener('keydown', event => {
  if (event.key === 'Escape' && !actions.hidden) { event.preventDefault(); setMenu(false, true); }
});
touch.addEventListener('pointerdown', event => {
  if (event.button !== 0 || !position) return;
  suppressClick = false;
  drag = { x: event.screenX, y: event.screenY, startX: position.x, startY: position.y };
  touch.setPointerCapture(event.pointerId);
});
touch.addEventListener('pointermove', event => {
  if (!drag) return;
  const dx = event.screenX - drag.x;
  const dy = event.screenY - drag.y;
  if (Math.hypot(dx, dy) > 5 || drag.moved) {
    drag.moved = true;
    place(drag.startX + dx, drag.startY + dy);
  }
});
touch.addEventListener('pointerup', event => {
  if (!drag) return;
  suppressClick = Boolean(drag.moved);
  if (drag.moved) {
    place(drag.startX + event.screenX - drag.x, drag.startY + event.screenY - drag.y);
    target = undefined;
    manualMotion = undefined;
    nextWalk = performance.now() + 3200;
  }
  drag = undefined;
});
touch.addEventListener('pointercancel', () => { drag = undefined; });
touch.addEventListener('click', event => {
  setMenu(false);
  if (!suppressClick || event.detail === 0) void interact('greet');
  suppressClick = false;
});
if (!bridge) {
  menuButton.disabled = true;
  touch.disabled = true;
}
window.addEventListener('beforeunload', () => {
  window.clearInterval(update);
  window.clearTimeout(messageTimer);
  if (typeof offState === 'function') offState();
  if (typeof offCursor === 'function') offCursor();
  mascot.dispose();
}, { once: true });
