'use strict';

// Prevent double-injection on SPA navigation events
if (window.__unplugLoaded) {
  // already injected — do nothing
} else {
  window.__unplugLoaded = true;
  init();
}

// ── State ─────────────────────────────────────────────────────────────────────

let overlayEl    = null;
let shadowRoot   = null;
let idleTimer    = null;
let clockTimer   = null;
let lastActivity = Date.now();

// ── Activity tracking ─────────────────────────────────────────────────────────

const ACTIVITY_EVENTS = ['mousemove', 'mousedown', 'keydown', 'scroll', 'touchmove', 'wheel'];

function onActivity() { lastActivity = Date.now(); }

function addActivityListeners() {
  ACTIVITY_EVENTS.forEach(evt =>
    window.addEventListener(evt, onActivity, { passive: true, capture: true })
  );
}

function removeActivityListeners() {
  ACTIVITY_EVENTS.forEach(evt =>
    window.removeEventListener(evt, onActivity, { capture: true })
  );
}

// ── Messaging ─────────────────────────────────────────────────────────────────

chrome.runtime.onMessage.addListener((msg) => {
  if (msg.type === 'ACTIVATE')   scheduleOverlay(msg.snoozeUsed);
  if (msg.type === 'DEACTIVATE') removeOverlay();
});

function init() {
  // On page load: sync with current extension state (handles browser restarts)
  chrome.runtime.sendMessage({ type: 'GET_STATE' }, (state) => {
    if (chrome.runtime.lastError || !state) return;
    if (state.active) showOverlay(state.snoozeUsed);
  });
}

// ── Activation ────────────────────────────────────────────────────────────────

function scheduleOverlay(snoozeUsed) {
  clearTimeout(idleTimer);
  // Background tabs have no active user — show immediately.
  // Only the focused tab needs to wait for inactivity.
  if (document.hidden || !document.hasFocus()) {
    showOverlay(snoozeUsed);
  } else {
    addActivityListeners();
    pollIdle(snoozeUsed);
  }
}

function pollIdle(snoozeUsed) {
  const idleFor   = Date.now() - lastActivity;
  const threshold = 4000; // ms of inactivity before activating

  if (idleFor >= threshold) {
    showOverlay(snoozeUsed);
  } else {
    idleTimer = setTimeout(() => pollIdle(snoozeUsed), threshold - idleFor);
  }
}

// ── Overlay ───────────────────────────────────────────────────────────────────

function showOverlay(snoozeUsed) {
  if (overlayEl) return;
  removeActivityListeners();
  clearTimeout(idleTimer);

  try {
    // Shadow host — fills the viewport, stacks above everything
    overlayEl = document.createElement('div');
    Object.assign(overlayEl.style, {
      position:      'fixed',
      inset:         '0',
      zIndex:        '2147483647',
      pointerEvents: 'all',
      border:        '0',
      margin:        '0',
      padding:       '0',
    });

    shadowRoot = overlayEl.attachShadow({ mode: 'open' });

    const style = document.createElement('style');
    style.textContent = overlayCSS();

    const panel = document.createElement('div');
    panel.className = 'panel';

    // Top-right time display
    const timeEl = document.createElement('div');
    timeEl.className = 'time';
    startClock(timeEl);

    // Centered content
    const center = document.createElement('div');
    center.className = 'center';

    const message = document.createElement('p');
    message.className = 'message';
    message.textContent = 'Time to unplug.';

    const actions = document.createElement('div');
    actions.className = 'actions';
    renderDefaultActions(actions, snoozeUsed);

    center.appendChild(message);
    center.appendChild(actions);
    panel.appendChild(timeEl);
    panel.appendChild(center);
    shadowRoot.appendChild(style);
    shadowRoot.appendChild(panel);
    document.documentElement.appendChild(overlayEl);
    document.body.inert = true;

    // Trigger staged fade-in after two frames (ensures transition fires)
    requestAnimationFrame(() => requestAnimationFrame(() => {
      panel.classList.add('visible');
      const firstBtn = shadowRoot.querySelector('.action');
      if (firstBtn) firstBtn.focus();
    }));
  } catch {
    // If anything failed mid-build, don't leave the tab frozen
    if (overlayEl) overlayEl.remove();
    overlayEl  = null;
    shadowRoot = null;
    document.body.inert = false;
  }
}

function removeOverlay() {
  if (!overlayEl || !shadowRoot) return;

  // Snapshot refs immediately so the timeout closure always has them,
  // even if a second removeOverlay call nulls the module-level vars first.
  const el     = overlayEl;
  const sr     = shadowRoot;
  overlayEl    = null;
  shadowRoot   = null;

  document.body.inert = false;
  removeActivityListeners();
  clearTimeout(idleTimer);
  clearInterval(clockTimer);
  clockTimer = null;

  const panel = sr.querySelector('.panel');
  if (panel) {
    // Setting inline opacity triggers a transition away from the current
    // painted value (1) without depending on class order or specificity races.
    panel.style.transition = 'opacity 750ms ease';
    panel.style.opacity    = '0';
  }

  setTimeout(() => el.remove(), 800);
}

function makeAction(label, handler) {
  const btn = document.createElement('button');
  btn.className   = 'action';
  btn.textContent = label;
  btn.addEventListener('click', handler);
  return btn;
}

// ── Action area ────────────────────────────────────────────────────────────────

// The original links: 15-minute snooze (once per day) and disable-for-today.
function renderDefaultActions(actions, snoozeUsed) {
  actions.replaceChildren();
  actions.classList.remove('confirm');

  if (!snoozeUsed) actions.appendChild(makeAction('15 more minutes', onSnooze));
  actions.appendChild(makeAction('Disable for today', () => renderDisableConfirm(actions, snoozeUsed)));
}

// A quiet second thought before disabling — stays on the same screen.
function renderDisableConfirm(actions, snoozeUsed) {
  actions.replaceChildren();
  actions.classList.add('confirm');

  const prompt = document.createElement('p');
  prompt.className   = 'confirm-prompt';
  prompt.textContent = 'Continue today?';

  const row = document.createElement('div');
  row.className = 'confirm-row';
  row.appendChild(makeAction('No',  () => renderDefaultActions(actions, snoozeUsed)));
  row.appendChild(makeAction('Yes', onDisableConfirmed));

  actions.appendChild(prompt);
  actions.appendChild(row);

  // Focus the gentle default ("No") so a stray Enter doesn't bypass the day.
  row.firstChild.focus();
}

// ── Actions ───────────────────────────────────────────────────────────────────

function onSnooze() {
  removeOverlay();
  try { chrome.runtime.sendMessage({ type: 'SNOOZE_15' }).catch(() => null); } catch {}
}

function onDisableConfirmed() {
  removeOverlay();
  try { chrome.runtime.sendMessage({ type: 'DISABLE_TODAY' }).catch(() => null); } catch {}
}

// ── Clock ─────────────────────────────────────────────────────────────────────

function startClock(el) {
  function tick() {
    const now = new Date();
    const h   = String(now.getHours()).padStart(2, '0');
    const m   = String(now.getMinutes()).padStart(2, '0');
    el.textContent = `${h}:${m}`;
  }
  tick();
  clockTimer = setInterval(tick, 1000);
}

// ── Styles ────────────────────────────────────────────────────────────────────

function overlayCSS() {
  return `
    *, *::before, *::after {
      box-sizing: border-box;
      margin: 0;
      padding: 0;
    }

    .panel {
      width: 100%;
      height: 100%;
      background: #faf8f5;
      display: flex;
      align-items: center;
      justify-content: center;
      position: relative;
      opacity: 0;
      transition: opacity 900ms ease;
    }

    .panel.visible {
      opacity: 1;
    }

    .panel.leaving {
      opacity: 0;
      transition: opacity 800ms ease;
    }

    /* Time — top-right, subtle */
    .time {
      position: absolute;
      top: 32px;
      right: 40px;
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
      font-size: 13px;
      font-weight: 400;
      color: #b5b0aa;
      letter-spacing: 0.06em;
      opacity: 0;
      transition: opacity 700ms ease 500ms;
    }

    .panel.visible .time {
      opacity: 1;
    }

    /* Center column */
    .center {
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 44px;
    }

    /* Main message */
    .message {
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
      font-size: 28px;
      font-weight: 300;
      color: #3a3530;
      letter-spacing: -0.01em;
      opacity: 0;
      transition: opacity 700ms ease 380ms;
    }

    .panel.visible .message {
      opacity: 1;
    }

    /* Action links */
    .actions {
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 18px;
      opacity: 0;
      transition: opacity 600ms ease 680ms;
    }

    .panel.visible .actions {
      opacity: 1;
    }

    .action {
      display: inline;
      appearance: none;
      -webkit-appearance: none;
      background: none;
      border: none;
      padding: 0;
      margin: 0;
      cursor: pointer;
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
      font-size: 13px;
      font-weight: 400;
      color: #a09b96;
      letter-spacing: 0.025em;
      transition: color 220ms ease;
      user-select: none;
      pointer-events: auto;
    }

    .action:hover {
      color: #5a5450;
    }

    .action:focus-visible {
      outline: none;
      color: #5a5450;
    }

    /* Inline disable confirmation — a quiet second thought, not a warning */
    .confirm-prompt {
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
      font-size: 13px;
      font-weight: 400;
      color: #a09b96;
      letter-spacing: 0.025em;
      user-select: none;
    }

    .confirm-row {
      display: flex;
      flex-direction: row;
      align-items: center;
      gap: 30px;
    }
  `;
}
