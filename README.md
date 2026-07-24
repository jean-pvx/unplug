# Unplug

A conscious end to the digital day.

Unplug is a Chrome extension (Manifest V3) that gently ends your browsing at a time
you choose. When your day is done, it draws a full-page overlay across your tabs — a
clear signal to step away — instead of letting the evening quietly dissolve into more
screen time.

## What it does

- **Pick your end time and active days.** Set an end time and choose which weekdays it
  applies to. Changes take effect the next day, so you're never cut off mid-thought.
- **A single, quiet overlay.** At the chosen time the overlay appears across your open
  tabs. No notifications to dismiss one by one.
- **Snooze when you genuinely need to.** A short extension is available rather than a
  hard lock — the goal is intention, not punishment.
- **Won't interrupt a call.** If you're in a video meeting (Google Meet, Zoom, Teams,
  Whereby, Webex, Jitsi, …) the overlay holds off until the call is over.
- **Self-healing across sleep/midnight.** If your machine was asleep or off across the
  boundary, yesterday's overlay won't resurface — waking or unlocking tears down any
  stale state, and a midnight reset re-arms for the new day.

## Install (unpacked)

1. Clone or download this repo.
2. Open `chrome://extensions` and enable **Developer mode** (top-right).
3. Click **Load unpacked** and select this folder.
4. Click the Unplug toolbar icon to set your end time, active days, and toggle it on.

## Files

| File | Role |
|------|------|
| `manifest.json` | Manifest V3 declaration, permissions, icons |
| `background.js` | Service worker: alarms, scheduling, video-call detection, state reset |
| `content.js` | Draws / removes the end-of-day overlay in each tab |
| `popup.html` / `popup.css` / `popup.js` | The settings popup (end time, days, enable) |
| `icons/` | Toolbar and store icons |

## Permissions

`tabs`, `storage`, `alarms`, `scripting`, `idle`, and host access to all sites — needed
to schedule the daily trigger, inject the overlay across your tabs, and detect active
video calls. Everything runs locally; the extension makes no network requests and
collects no data.
