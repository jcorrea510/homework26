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

## How it works

- Whenever the schedule changes (start, restart, a task checked off, a break, a duration
  edit), and each time the app opens, it sends the list of upcoming "Time to start" /
  "Time's up" notifications to `api/push-plan`. A new list replaces the old one.
- That wakes `api/tick`, which sends each notification at its exact second to every device
  signed in to your account. It hands off to a fresh copy of itself every 45 seconds
  (Vercel functions have a time limit) and stops when nothing is left.
- During a break nothing is scheduled. Ending the break sends the new times.
