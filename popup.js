'use strict';

const DEFAULT_SETTINGS = { enabled: false, endTime: '17:00', weekdays: [1, 2, 3, 4, 5] };

let settings    = { ...DEFAULT_SETTINGS, weekdays: [...DEFAULT_SETTINGS.weekdays] };
let firstRun    = false;

const endTimeInput   = document.getElementById('endTime');
const enabledToggle  = document.getElementById('enabled');
const daysEl         = document.getElementById('days');
const introSection   = document.getElementById('section-intro');
const timeHintEl     = document.getElementById('time-hint');

let timeHintTimer = null;

function showTimeHint() {
  clearTimeout(timeHintTimer);
  timeHintEl.classList.add('visible');
  timeHintTimer = setTimeout(() => timeHintEl.classList.remove('visible'), 2500);
}

async function init() {
  const { settings: saved } = await chrome.storage.local.get('settings');

  if (!saved) {
    firstRun = true;
    introSection.classList.remove('hidden');
  } else {
    settings = { ...DEFAULT_SETTINGS, weekdays: [...DEFAULT_SETTINGS.weekdays], ...saved };
  }

  render();
  bindEvents();
}

function render() {
  endTimeInput.value   = settings.endTime;
  enabledToggle.checked = settings.enabled;

  daysEl.querySelectorAll('.day').forEach(btn => {
    const day = Number(btn.dataset.day);
    const on  = settings.weekdays.includes(day);
    btn.classList.toggle('active', on);
    btn.setAttribute('aria-pressed', String(on));
  });
}

function bindEvents() {
  endTimeInput.addEventListener('change', () => {
    if (!endTimeInput.value) return;
    settings.endTime = endTimeInput.value;
    save();
    showTimeHint();
  });

  enabledToggle.addEventListener('change', () => {
    settings.enabled = enabledToggle.checked;

    if (firstRun && settings.enabled) {
      firstRun = false;
      introSection.classList.add('hidden');
    }

    save();
  });

  daysEl.addEventListener('click', e => {
    const btn = e.target.closest('.day');
    if (!btn) return;

    const day = Number(btn.dataset.day);
    const idx = settings.weekdays.indexOf(day);

    if (idx === -1) {
      settings.weekdays = [...settings.weekdays, day].sort((a, b) => a - b);
    } else {
      settings.weekdays = settings.weekdays.filter(d => d !== day);
    }

    btn.classList.toggle('active', idx === -1);
    btn.setAttribute('aria-pressed', String(idx === -1));
    save();
  });
}

let settingsUpdatedTimer = null;

async function save() {
  await chrome.storage.local.set({ settings });
  clearTimeout(settingsUpdatedTimer);
  settingsUpdatedTimer = setTimeout(() => {
    chrome.runtime.sendMessage({ type: 'SETTINGS_UPDATED' }).catch(() => null);
  }, 400);
}

init();
