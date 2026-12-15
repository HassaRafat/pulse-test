# PULSE — Update notes

## QA fixes (December 2026)

- Theme buttons: click handlers were also attached to `<html>`/`<body>`, so every click anywhere saved the theme to Supabase. Now limited to the real buttons.
- Smart planner: tasks due today now outrank tasks due tomorrow (date-only day arithmetic; previously off by one day).
- Overview weekly ring: done can no longer exceed total (a task finished this week but created earlier is now part of the total).
- Calendar: month navigation no longer skips a month when opened on the 29th–31st.
- Timer: changing mode while running now cancels the server-side focus alert; two tabs finishing the same timer log one session (Web Locks).
- Sign out (workspace and profile): removes this device's push subscription and the saved timer state.
- Service worker: notification click opens the right page on GitHub Pages project sites (resolved against the SW scope); cache bumped to v2.
- `send-push`: `reminders` mode fails closed without `PUSH_CRON_SECRET`; push endpoints must be public HTTPS hosts.
- Validation: whitespace-only task/goal titles show a friendly message; completed tasks are no longer labelled "Overdue".
- Layout: grid columns can shrink (`minmax(0, …)`), fixing horizontal scroll at 768px (Overview/Analytics) and 320px (Analytics).
- Local notifications use the PNG icon instead of SVG.

## Account and workspace update

- Added a standalone `profile.html` account page and a Profile link in the workspace sidebar/profile card.
- Added profile name editing, private profile-photo upload, email-change requests, password changes, and password recovery.
- Made the signup name required and validated it in the browser before account creation. The name field remains hidden and optional in login mode.
- Changed duplicate/ambiguous signup responses to privacy-safe wording with login and password-recovery guidance; Supabase may intentionally avoid confirming whether an email exists.
- Added a password reset flow using `auth.html?mode=forgot` and `auth.html?mode=update-password`.
- Added a server-side account deletion Edge Function. It must be deployed separately and requires the Supabase service-role key as a server-side secret only.
- Added profile avatar storage policies and per-user theme preference to the SQL schema.
- Synced profile email after an Auth email change and restricted client profile-table writes to the editable profile columns.
- Separated focus and break session records so breaks no longer inflate focus totals. Existing historical sessions are treated as focus because the previous schema did not identify break sessions.
- Updated privacy and terms draft pages to mention profile photos and account deletion.
- Retained existing task-modal close behavior and existing task/goal/calendar features.

## Files changed / added

- `auth.html`, `js/auth.js`
- `app.html`, `js/app.js`
- `profile.html`, `js/profile.js` (new)
- `css/style.css`
- `supabase/schema.sql`
- `supabase/functions/delete-account/index.ts` (new)
- `README.md`, `privacy.html`, `terms.html`

## PULSE 2.1 — stability and planning update (December 2026)

- Consolidated workspace navigation into `js/app.js` and removed the competing inline navigation initializer. The selected workspace section continues to be represented in the URL hash so refresh restores the same section.
- Made workspace data loading resilient: tasks, goals, focus sessions, and profile results are handled independently, with a visible message identifying failed data sources instead of blocking all successful results.
- Awaited profile rendering before the rest of the workspace is considered ready; hardened profile theme and avatar handling.
- Added account-backed theme saving for both the header toggle and Settings controls.
- Added goal editing and strict whole-number progress validation (0–100).
- Added Smart Daily Planner suggestions based on task priority, due date, and in-progress status.
- Added a seven-day Weekly Review with completed/created tasks and focus time.
- Added an in-app reminder center for overdue/due-soon tasks and approaching goal dates. This version does not claim to send Android/Web Push notifications; push delivery requires a separate secure service-worker, subscription, and server configuration.
- Corrected date handling and analytics chart buckets so selected ranges are represented consistently; the all-time chart is labeled as the most recent 12 months while all-time totals remain all-time.
- Preserved the existing Supabase schema and data. No database migration is required for these changes.
