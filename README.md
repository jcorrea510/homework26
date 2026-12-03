# Homework Hub

A homework planner that runs in the browser and installs to the home screen. The page is
`index.html` with its code in `src/app/` and styles in `src/styles/`, prebuilt into `assets/`.
The `api/` folder adds schedule notifications that arrive even when the app is closed.

## Setup (one time)

1. **Vercel:** vercel.com/new → import `homework26` → Deploy. No settings to change.
2. **Database:** in the Vercel project → **Storage** → **Create Database** → **Neon** →
   connect it to the project. Then **Deployments** → ⋯ on the newest one → **Redeploy**.
3. **Phone/iPad:** open the Vercel link in Safari → Share → **Add to Home Screen** → open it
   from the icon → sign in → **Settings** → **Notifications** → turn it on → **Allow**, then
   **Send a test notification**. (Pressing **Start schedule** the first time asks too.)

No keys, secrets or cron jobs: the push keys are made on first use and stored in the database.

## Fast open

The page, its styles, Firebase and the font are cached on the device by `sw.js`, and the
last-known tasks and schedule are kept in localStorage, so the app opens showing them at once
and swaps in the live data a moment later.

## Working on it

```
npm install          # once
npm run assets       # rebuild assets/ after changing src/ or Tailwind classes in index.html
npm run lint         # ESLint
npm test             # the app in jsdom with a fake Firebase, plus a check of assets/
```

Commit `assets/`, `index.html`, `demo.html` and `sw.js` together after `npm run assets`:
Vercel serves the repo as it is, with no build step. CLAUDE.md says where each part of the app
lives.

To look at the app without signing in, open `/demo.html` (the real app on sample data that
stays in memory) or `/dev/frames.html` (the demo at iPhone and iPad sizes). Both are described
in `tests/README.md` under "Demo mode".

## How it works

- Whenever the schedule changes (start, restart, a task checked off, a break, a duration
  edit) or the notification settings change, and each time the app opens, it sends the list
  of upcoming notifications to `api/push-plan`. A new list replaces the old one. The app
  compares what the list is made from, not the list, so the clock moving never resends it
  (a resend would cancel anything due in the next 30 seconds).
- Which notifications go out is set in the app and saved as `notify` in the settings doc
  (missing fields use the defaults): **Time to start**, **N minutes left** (1, 2, 3, 5, 10 or
  15 before a task's time is up; none for a task shorter than that), **Time's up** (with or
  without "Next up: …"), and **Break's over** (5–30 minutes into a break).
- That wakes `api/tick`, which sends each notification at its exact second to every device
  signed in to your account. It hands off to a fresh copy of itself every 45 seconds
  (Vercel functions have a time limit) and stops when nothing is left.
- During a break only the Break's over reminder is scheduled. Ending the break sends the new times.
- Notifications are turned on and off per device in Settings › Notifications. Off unsubscribes
  that device and tells `api/push-unsubscribe` to forget it (the app remembers, so it doesn't
  quietly subscribe again on the next launch). **Send a test notification** calls
  `api/push-test` (one per account every 10 seconds). With push off on a device, the app shows
  the same notifications itself while it's open.

## Lock Screen buttons (Live Activity)

With PushWard connected, the Lock Screen card has **Done** and **+5 min** buttons. They
send a silent request to `api/live-action`, which makes the same change the app's own
buttons make (in Firestore) and then refreshes the notifications and the card, using the
same `notify` settings (read from Firestore with the rest).

- Needs the env var `FIREBASE_SERVICE_ACCOUNT` (Firebase → Project settings → Service
  accounts → Generate new private key; paste the whole JSON). `GET /api/live-action`
  answers `{ ready: true }` once it works.
- The card carries a per-account token that can only do these two things to the task it
  shows. Disconnecting PushWard forgets it.
- The schedule rules (schedule, Lock Screen plan, notification list, Done / +5 min) live in
  `shared/schedule.js`, a plain module with no Node or browser APIs; `api/_schedule.js`
  re-exports it and Vercel bundles it with the functions. It is also served as a static file,
  so nothing secret goes in it.
- Tapping the card opens the site in Safari. iOS has no way for a Live Activity to open a Home
  Screen web app (`webapp://` was tried and only opened PushWard); a native app would be needed.
- iOS treats these taps as best-effort, so now and then one may not go through.

## Server tests

`node --test tests/server` (or `npm run test:server`) runs the notification rules, a
check against the original in-page schedule engine over thousands of random schedules,
and `api/live-action`, `api/push-plan`, `api/push-test`, `api/push-unsubscribe` and
`api/tick` end to end. Those use a throwaway
local Postgres (found under `/usr/lib/postgresql/*/bin`, or set `PG_BIN`) and stand-ins
for Firestore, Google sign-in and PushWard, so nothing goes over the network; without
Postgres that part is skipped.
