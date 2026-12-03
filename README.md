# Homework Hub

`index.html` is the whole app. The `api/` folder adds schedule notifications
that arrive even when the app is closed.

## Setup (one time)

1. **Vercel:** vercel.com/new → import `homework26` → Deploy. No settings to change.
2. **Database:** in the Vercel project → **Storage** → **Create Database** → **Neon** →
   connect it to the project. Then **Deployments** → ⋯ on the newest one → **Redeploy**.
3. **Phone/iPad:** open the Vercel link in Safari → Share → **Add to Home Screen** → open it
   from the icon → sign in → **Start schedule** → **Allow** notifications.

No keys, secrets or cron jobs: the push keys are made on first use and stored in the database.

## Fast open

The page, its styles, Firebase and the font are cached on the device by `sw.js`, and the
last-known tasks and schedule are kept in localStorage, so the app opens showing them at once
and swaps in the live data a moment later. After changing Tailwind classes in `index.html`,
run `npm install` once, then `npm run assets` (see CLAUDE.md).

## How it works

- Whenever the schedule changes (start, restart, a task checked off, a break, a duration
  edit), and each time the app opens, it sends the list of upcoming "Time to start" /
  "Time's up" notifications to `api/push-plan`. A new list replaces the old one.
- That wakes `api/tick`, which sends each notification at its exact second to every device
  signed in to your account. It hands off to a fresh copy of itself every 45 seconds
  (Vercel functions have a time limit) and stops when nothing is left.
- During a break nothing is scheduled. Ending the break sends the new times.

## Lock Screen buttons (Live Activity)

With PushWard connected, the Lock Screen card has **Done** and **+5 min** buttons. They
send a silent request to `api/live-action`, which makes the same change the app's own
buttons make (in Firestore) and then refreshes the notifications and the card.

- Needs the env var `FIREBASE_SERVICE_ACCOUNT` (Firebase → Project settings → Service
  accounts → Generate new private key; paste the whole JSON). `GET /api/live-action`
  answers `{ ready: true }` once it works.
- The card carries a per-account token that can only do these two things to the task it
  shows. Disconnecting PushWard forgets it.
- `api/_schedule.js` mirrors the schedule rules in `index.html`; change both together.
- Tapping the card opens `webapp://<site>/`, which iOS 26 is reported to open in the Home Screen
  app (Apple doesn't document it). Set `LIVE_TAP=safari` in Vercel to go back to the plain link.
- iOS treats these taps as best-effort, so now and then one may not go through.
