'use strict';

const ALARM_DAILY       = 'unplug:daily';
const ALARM_SNOOZE      = 'unplug:snooze';
const ALARM_MIDNIGHT    = 'unplug:midnight';
const ALARM_VIDEO_POLL  = 'unplug:video-poll';

const VIDEO_CALL_HOSTS = [
  'meet.google.com',
  'zoom.us',
  'teams.microsoft.com',
  'app.teams.microsoft.com',
  'whereby.com',
  'webex.com',
  'jitsi.org',
  'meet.jit.si',
];

// ── Bootstrap ────────────────────────────────────────────────────────────────

chrome.runtime.onInstalled.addListener(async () => {
  await scheduleDaily(await loadSettings());
});

chrome.runtime.onStartup.addListener(async () => {
  // loadState() self-heals stale (previous-day) active state, so a browser
  // that was asleep/off across midnight won't resurface yesterday's overlay.
  await loadState();
  await scheduleDaily(await loadSettings());
});

// Returning to the machine (wake from sleep, unlock) fires 'active'. If a
// stale overlay from a previous day is showing, tear it down immediately —
// no page reload required.
chrome.idle.onStateChanged.addListener(async (newState) => {
  if (newState === 'locked') return;

  const { state } = await chrome.storage.local.get('state');
  if (!isStaleActive(state)) return;

  await saveState(defaultState());
  await broadcast({ type: 'DEACTIVATE' });
  await scheduleDaily(await loadSettings());
});

// ── Alarms ───────────────────────────────────────────────────────────────────

chrome.alarms.onAlarm.addListener(async ({ name }) => {
  switch (name) {
    case ALARM_DAILY:      return onDaily();
    case ALARM_SNOOZE:     return onSnooze();
    case ALARM_MIDNIGHT:   return onMidnight();
    case ALARM_VIDEO_POLL: return onVideoPoll();
  }
});

async function onDaily() {
  const [settings, state] = await Promise.all([loadSettings(), loadState()]);
  if (!settings.enabled)                                       return;
  if (!isActiveDay(settings.weekdays))                         return;
  if (state.disabledUntil && Date.now() < state.disabledUntil) return;

  if (await videoCallActive()) {
    // Check once per minute until the call ends
    chrome.alarms.create(ALARM_VIDEO_POLL, { periodInMinutes: 1 });
    return;
  }

  await activate(state.snoozeUsed || false);
}

async function onSnooze() {
  const state = await loadState();
  if (!state.snoozeActive) return;
  await saveState({ ...state, snoozeActive: false });
  await activate(true);
}

async function onMidnight() {
  await saveState(defaultState());
  await broadcast({ type: 'DEACTIVATE' });
  await scheduleDaily(await loadSettings());
}

async function onVideoPoll() {
  if (await videoCallActive()) return;
  await chrome.alarms.clear(ALARM_VIDEO_POLL);
  const state = await loadState();
  await activate(state.snoozeUsed || false);
}

// ── Core activation ──────────────────────────────────────────────────────────

async function activate(snoozeUsed) {
  const midnight = new Date();
  midnight.setDate(midnight.getDate() + 1);
  midnight.setHours(0, 0, 0, 0);

  await saveState({
    active:        true,
    snoozeUsed:    snoozeUsed,
    snoozeActive:  false,
    activatedDate: todayString(),
    disabledUntil: null,
  });

  chrome.alarms.create(ALARM_MIDNIGHT, { when: midnight.getTime() });
  await broadcast({ type: 'ACTIVATE', snoozeUsed });
}

// ── Messages ─────────────────────────────────────────────────────────────────

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  dispatch(msg, reply).catch(err => reply({ ok: false, error: err.message }));
  return true; // keep async channel open
});

async function dispatch(msg, reply) {
  switch (msg.type) {
    case 'GET_STATE':
      return reply(await loadState());

    case 'SNOOZE_15': {
      const state = await loadState();
      await saveState({ ...state, active: false, snoozeUsed: true, snoozeActive: true });
      await broadcast({ type: 'DEACTIVATE' });
      chrome.alarms.create(ALARM_SNOOZE, { delayInMinutes: 15 });
      return reply({ ok: true });
    }

    case 'DISABLE_TODAY': {
      const tomorrow = new Date();
      tomorrow.setDate(tomorrow.getDate() + 1);
      tomorrow.setHours(0, 0, 0, 0);
      await saveState({ ...defaultState(), disabledUntil: tomorrow.getTime() });
      chrome.alarms.clear(ALARM_MIDNIGHT);
      chrome.alarms.clear(ALARM_VIDEO_POLL);
      await broadcast({ type: 'DEACTIVATE' });
      return reply({ ok: true });
    }

    case 'SETTINGS_UPDATED':
      await scheduleDaily(await loadSettings());
      return reply({ ok: true });

    default:
      return reply({ ok: false });
  }
}

// ── Helpers ──────────────────────────────────────────────────────────────────

async function scheduleDaily(settings) {
  await chrome.alarms.clear(ALARM_DAILY);
  if (!settings.enabled || !settings.endTime) return;

  const [h, m] = settings.endTime.split(':').map(Number);
  const now = new Date();
  const at  = new Date();
  at.setHours(h, m, 0, 0);
  if (at <= now) at.setDate(at.getDate() + 1);

  chrome.alarms.create(ALARM_DAILY, { when: at.getTime(), periodInMinutes: 24 * 60 });
}

async function videoCallActive() {
  const tabs = await chrome.tabs.query({});
  return tabs.some(tab => {
    if (!tab.url) return false;
    try {
      const host = new URL(tab.url).hostname;
      return VIDEO_CALL_HOSTS.some(h => host === h || host.endsWith('.' + h));
    } catch {
      return false;
    }
  });
}

function isActiveDay(weekdays) {
  return weekdays.includes(new Date().getDay());
}

async function broadcast(message) {
  const tabs = await chrome.tabs.query({});
  await Promise.allSettled(
    tabs
      .filter(t => t.id != null && t.url && isInjectableUrl(t.url))
      .map(t => sendToTab(t.id, message))
  );
}

async function sendToTab(tabId, message) {
  try {
    await chrome.tabs.sendMessage(tabId, message);
  } catch {
    // Content script not present (tab predates extension install or was never injected).
    // For DEACTIVATE there is nothing to remove, so skip.
    if (message.type === 'DEACTIVATE') return;
    try {
      await chrome.scripting.executeScript({ target: { tabId }, files: ['content.js'] });
      // init() inside the injected script calls GET_STATE and shows the overlay
      // if state.active is true — no need to send the message again.
    } catch {
      // Restricted page (chrome://, extensions store, etc.) — skip silently.
    }
  }
}

function isInjectableUrl(url) {
  return url.startsWith('http://') || url.startsWith('https://');
}

function todayString() {
  // Local calendar day (not UTC) so it lines up with the local-midnight reset
  // and with the user's own sense of "today".
  const d = new Date();
  const y  = d.getFullYear();
  const mo = String(d.getMonth() + 1).padStart(2, '0');
  const da = String(d.getDate()).padStart(2, '0');
  return `${y}-${mo}-${da}`;
}

// ── Storage ──────────────────────────────────────────────────────────────────

async function loadSettings() {
  const { settings } = await chrome.storage.local.get('settings');
  return { enabled: false, endTime: '17:00', weekdays: [1, 2, 3, 4, 5], ...settings };
}

async function loadState() {
  const { state } = await chrome.storage.local.get('state');
  if (!state) return defaultState();

  // Self-heal: an overlay activated on a previous calendar day must not carry
  // over. The midnight alarm normally clears it, but if the machine was
  // off/asleep at midnight that alarm never fires — so reconcile on every read.
  if (isStaleActive(state)) {
    const fresh = defaultState();
    await saveState(fresh);
    return fresh;
  }

  return state;
}

// True when the stored state is an overlay left over from a previous day.
function isStaleActive(state) {
  return !!(state && state.active && state.activatedDate && state.activatedDate !== todayString());
}

async function saveState(state) {
  await chrome.storage.local.set({ state });
}

function defaultState() {
  return {
    active:        false,
    snoozeUsed:    false,
    snoozeActive:  false,
    activatedDate: null,
    disabledUntil: null,
  };
}
