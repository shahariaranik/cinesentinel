# CineSentinel — Star Cineplex Movie Ticket Availability Monitor

A production-ready, full-stack web application that continuously monitors **Star Cineplex Bangladesh** (`https://starcineplex.com/`) every 1 minute for **Avengers: Doomsday** (and additional movies you configure) and sends immediate multi-channel alerts the moment tickets become bookable.

---

## Features

- **Real-Time Backend Monitoring (1-Minute Interval):** Runs 24/7 on Supabase Edge Functions + `pg_cron` + `pg_net` with per-monitor execution locks—independent of your browser or laptop.
- **Direct Official API Integration:** Uses Star Cineplex's live Kichole catalog and inventory endpoints (`api.kichole.com/catalog/api/movies`, `api.kichole.com/inventory/api/shows`, `api.kichole.com/catalog/api/venues`) with schema validation, exponential backoff retries, and multi-signal booking verification.
- **9-Stage Detection Lifecycle:** `Idle`, `Monitoring`, `Movie Not Found`, `Movie Found`, `Upcoming`, `Showtimes Found`, `Booking Available`, `Error`, `Paused`.
- **Multi-Channel Notifications:**
  - **Web Push (PWA):** Service Worker + VAPID push notifications with click-to-open booking link.
  - **Email (Resend):** Formatted HTML alerts with showtimes, venue, and direct booking button.
  - **Telegram Bot:** Instant Telegram alerts with inline `Book Tickets Now` button.
  - **WhatsApp Business Cloud API & Twilio SMS:** Configurable optional providers with secure credential storage.
- **Security:** Supabase Auth + strict Row-Level Security (RLS) + isolated `notification_provider_secrets` table (tokens are never returned to the frontend).

---

## Architecture & Repository Structure

```
├── .github/workflows/ci.yml               # GitHub Actions CI (typecheck, test, build)
├── netlify.toml                           # Netlify build & SPA routing config
├── public/
│   ├── icon.svg                           # PWA app icon
│   ├── manifest.webmanifest               # PWA manifest
│   └── sw.js                              # Service Worker (offline shell + Web Push)
├── src/
│   ├── components/                        # Layout & UI primitives
│   ├── contexts/AuthContext.tsx           # Supabase Auth session state
│   ├── lib/                               # Supabase client, Web Push, utils
│   ├── pages/                             # Dashboard, Monitors, Detail, Activity, Notifications, Settings, Auth
│   └── types/database.ts                  # TypeScript DB interfaces
├── supabase/
│   ├── migrations/
│   │   ├── 20261201000001_initial_schema.sql  # Tables, indexes, RLS, signup trigger
│   │   └── 20261201000002_cron_scheduler.sql  # pg_cron + pg_net 1-minute scheduler
│   └── functions/
│       ├── _shared/monitor-engine.ts      # Normalization, change detection, hashing, retry
│       ├── _shared/notifications.ts       # Quiet hours & message formatters
│       ├── _shared/dispatch.ts            # Web Push, Resend, Telegram, WhatsApp, SMS
│       ├── monitor-run/index.ts           # Main scheduled/manual monitoring Edge Function
│       └── test-notification/index.ts     # Channel test & failed job retry Edge Function
└── tests/
    ├── fixtures/starcineplex.ts           # Test fixtures for all lifecycle stages
    ├── unit/monitor-engine.test.ts        # Unit tests
    ├── integration/workflow.test.ts       # End-to-end lifecycle tests
    └── ui/auth-and-dashboard.test.tsx     # React UI tests
```

---

## Star Cineplex Website Monitoring Method

Inspection of `https://starcineplex.com/` revealed it is a Next.js storefront backed by the Kichole platform (`https://api.kichole.com`):
1. `GET https://api.kichole.com/catalog/api/movies` — returns all movies (`id`, `title.{en,bn}`, `slug`, `releaseDate`, `localReleaseDate`, `releaseClassification`, `isNowShowing`, `isUpcoming`, `posterUrl`).
2. `GET https://api.kichole.com/inventory/api/shows` — returns active shows (`id`, `movieId`, `venueId`, `date`, `time`, `format`, `status`, `availableSeats`, `onlineSeats`, `effectiveSalesChannel`).
3. `GET https://api.kichole.com/catalog/api/venues` — returns all Star Cineplex branches.

**False-Positive Prevention:**
- Past shows and `status === "Cancelled"` shows are filtered out.
- Booking availability (`booking_available`) is only triggered when **all 4 signals** pass: `status === "Selling"`, `availableSeats > 0`, `onlineSeats > 0`, and `effectiveSalesChannel` is `"Both"` or `"Online"`.
- If the API schema changes or returns non-JSON/errors, the monitor enters `error` state and preserves the last valid snapshot.

---

## Local Development

```bash
cp .env.example .env
# Fill in VITE_SUPABASE_URL, VITE_SUPABASE_ANON_KEY, VITE_VAPID_PUBLIC_KEY
npm install
npm run dev
```

### Run Tests & Typecheck

```bash
npm run lint
npm test
npm run build
```

---

## Production Deployment (Supabase + GitHub + Netlify)

### 1. Supabase Setup
1. Create a new Supabase project.
2. Enable `pg_cron` and `pg_net` in **Database → Extensions**.
3. Run the SQL migrations in `supabase/migrations/` in order (`001` then `002`) via the Supabase SQL Editor or `supabase db push`.
4. Store your Vault secrets in the SQL Editor for the 1-minute `pg_cron` scheduler:
   ```sql
   SELECT vault.create_secret('https://<your-project-ref>.supabase.co', 'cinesentinel_supabase_url');
   SELECT vault.create_secret('<your-random-32-char-secret>', 'cinesentinel_cron_secret');
   ```
5. Generate VAPID keys for Web Push (`npx web-push generate-vapid-keys`).
6. Set Edge Function secrets:
   ```bash
   supabase secrets set \
     MONITOR_CRON_SECRET="<your-random-32-char-secret>" \
     VAPID_PUBLIC_KEY="<your-vapid-public-key>" \
     VAPID_PRIVATE_KEY="<your-vapid-private-key>" \
     VAPID_SUBJECT="mailto:alerts@yourdomain.com" \
     RESEND_API_KEY="re_..." \
     RESEND_FROM_EMAIL="CineSentinel <alerts@yourdomain.com>"
   ```
7. Deploy Edge Functions:
   ```bash
   supabase functions deploy monitor-run --no-verify-jwt
   supabase functions deploy test-notification --no-verify-jwt
   ```
   *(JWT / `x-cron-secret` verification is handled inside each function.)*

### 2. Netlify Deployment
1. Push this repository to GitHub.
2. Connect the repo in Netlify (build command: `npm run build`, publish directory: `dist`).
3. Add environment variables in Netlify:
   - `VITE_SUPABASE_URL`
   - `VITE_SUPABASE_ANON_KEY`
   - `VITE_VAPID_PUBLIC_KEY`
4. Deploy!

---

## Verifying Monitoring & Alerts
1. Sign up in the web app—your **Avengers: Doomsday** monitor is automatically created.
2. Click **Check Now** on the dashboard to execute a live check against Star Cineplex and verify `Last Checked`, `Upcoming` status, and movie poster appear.
3. In **Settings**, enable Browser Push, Email, or Telegram, and click **Test** to verify delivery.
4. Check `SELECT * FROM cron.job_run_details ORDER BY start_time DESC LIMIT 5;` in Supabase SQL Editor to confirm the 1-minute `pg_cron` job is executing.

---

## Known Limitations & Setup Notes
- **WhatsApp Business Cloud API:** Requires a Meta Developer App, verified business account, and approved phone number ID.
- **SMS (Twilio):** Requires a paid Twilio account and verified sender number.
- **Supabase Free Tier:** `pg_cron` and `pg_net` work on Supabase; if your project pauses after 7 days of inactivity on the free tier, keep-alive pings or a Pro plan prevent pausing.
