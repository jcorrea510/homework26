# Homework Hub

`index.html` is the whole app. The `api/` folder adds schedule notifications
that arrive even when the app is closed (the same setup as Scout: Vercel
functions + web push + a once-a-minute cron ping).

## Turning on notifications (one-time setup)

1. **Deploy on Vercel.** Import this repo at vercel.com/new. No build settings needed.
2. **Add a database.** In the Vercel project: Storage → Create → Neon (Postgres) → connect it.
   That sets `DATABASE_URL` for you. The tables create themselves.
3. **Add environment variables** (Settings → Environment Variables):
   - `VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY`: run `npx web-push generate-vapid-keys` once and paste both.
   - `VAPID_SUBJECT`: `mailto:` plus your email.
   - `TICK_SECRET`: any long random string.

   Then redeploy so the functions pick them up.
4. **Add a cron job** at cron-job.org: every minute, URL `https://<your-vercel-url>/api/tick`,
   with header `Authorization: Bearer <TICK_SECRET>`.
5. **On your iPhone/iPad:** open the Vercel URL in Safari → Share → Add to Home Screen,
   open it from the icon, sign in, and press **Start schedule**. Allow notifications.

After that you get a "Time to start" notification when a later start time arrives, and a
"Time's up" notification at the end of every task, whether the app is open or not.

## How it works

- Whenever the schedule changes (start, restart, a task checked off, a break, a duration
  edit), the app sends the list of upcoming notifications to `api/push-plan`. A new list
  replaces the old one, so the times stay right.
- `api/tick` is pinged every minute. It picks up anything due before the next ping and
  sends it at its exact second to every device signed in to your account. If the schedule
  changes while it waits, the old notification is cancelled. Anything more than 10 minutes
  late (the cron was down) is dropped.
- During a break nothing is scheduled. Ending the break sends the new times.
