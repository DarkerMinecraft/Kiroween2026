# Live testing with real phone calls

This guide gets the app running locally, reachable by SignalWire through ngrok, and seeded with a demo Senior so you can call the Protection_Number from real phones.

Prerequisites: Node.js, Docker, [ngrok](https://ngrok.com/), a SignalWire project with a purchased number, and up to six phones (see [Which phone plays which role](#which-phone-plays-which-role)).

## Steps

Run these in order.

1. **Create `.env`.** Copy the example file and fill it in.

   ```bash
   cp .env.example .env
   ```

   Fill in the SignalWire values, `BETTER_AUTH_SECRET`, `TELEPHONY_WEBHOOK_SECRET`, the Stripe values, and all `SPIKE_*` phone numbers in E.164 format (for example `+15551234567`). Set `TRIAL_FORWARDING=true`. This is a demo-only setting and must stay disabled in production. The seed refuses to run without it. `.env` is gitignored. Never commit it.

2. **Start the database.**

   ```bash
   npm run db:up
   ```

   This runs `docker compose up -d db` (Postgres 16 on port 5432, database `mabel`). The `DATABASE_URL` in `.env.example` already matches it. Without Docker, create a `mabel` database in a local Postgres and point `DATABASE_URL` at it.

3. **Generate the Prisma client and run the migrations.**

   ```bash
   npm run db:generate
   npm run db:migrate
   ```

   These run `prisma generate` and `prisma migrate deploy` with `--config prisma7.config.ts`. The config file is named `prisma7.config.ts`, so plain `npx prisma ...` commands will not find it.

4. **Start the app.**

   ```bash
   npm run dev
   ```

   The app listens on port 3000.

5. **Start ngrok** in a second terminal.

   ```bash
   ngrok http 3000
   ```

   Copy the `https://...` forwarding URL.

6. **Point the app at the ngrok URL.** In `.env`, set both variables to the ngrok URL (no trailing slash), then stop and restart `npm run dev` so it reads them.

   ```
   APP_BASE_URL=https://<your-subdomain>.ngrok-free.app
   BETTER_AUTH_URL=https://<your-subdomain>.ngrok-free.app
   ```

   `APP_BASE_URL` is the address SignalWire calls back to. Leave `NEXT_PUBLIC_BETTER_AUTH_URL` as it is unless you open the app through the ngrok URL in the browser. In that case set it to the ngrok URL too.

7. **Seed the demo data.**

   ```bash
   npm run seed:demo
   ```

   The seed is idempotent. It creates or updates the demo Senior, consent, the Saved_Contact, the Blocked_Number, the family contact Maria, and the Protection_Number record. It puts the Senior in Trial_State, then sets the Protection_Number's SignalWire handler to `APP_BASE_URL` plus `/api/telephony/inbound`. Logs show only the last 4 digits of numbers.

8. **Call the Protection_Number** (`SPIKE_OPERATOR_NUMBER`) from the phone for the case you want to test. Watch the `npm run dev` terminal and the ngrok inspector at <http://127.0.0.1:4040> while you call.

## The ngrok URL changes on restart

A free ngrok URL is new every time ngrok restarts. After each restart:

1. Update `APP_BASE_URL` and `BETTER_AUTH_URL` in `.env`.
2. Restart `npm run dev`.
3. **Rerun `npm run seed:demo`.** This re-points the Protection_Number at the new URL. Skipping it means SignalWire keeps calling the old, dead URL.

## Which phone plays which role

Each `SPIKE_*` variable is a real phone you can answer or dial from.

| Variable | Role | Used for |
| --- | --- | --- |
| `SPIKE_OPERATOR_NUMBER` | Protection_Number | The SignalWire number everyone calls. You do not hold this phone. |
| `SPIKE_SENIOR_PHONE` | Senior (Personal_Number) | Answers when a call is let through. Hears whispers and the Alert_Call. |
| `SPIKE_CALLER_PHONE` | Unknown_Caller | Dials the Protection_Number and gets screened. Not seeded. |
| `SPIKE_SAVED_PHONE` | Saved_Contact | Rings straight through to the Senior with no screening or listener. |
| `SPIKE_BLOCKED_PHONE` | Blocked_Number | Never rings the Senior. |
| `SPIKE_MARIA_PHONE` | Family_Contact "Maria" (primary) | Gets dialed into a live call by `add_family` and receives the Alert_Call. |

Use a different physical phone for each role you test in the same call.

## Linking a Caregiver

The seed links a Caregiver only when `DEMO_CAREGIVER_EMAIL` matches an existing Caregiver account.

1. Sign up in the running app with the Caregiver email and choose the Caregiver role.
2. Set `DEMO_CAREGIVER_EMAIL` in `.env` to that email.
3. Rerun `npm run seed:demo`. The log line "Linked the demo Caregiver to the demo Senior." confirms it. If you see "matched no Caregiver account", check the email and that you signed up as a Caregiver.

The Caregiver can then see the demo Senior in the dashboard.

## Recording results

Record each live call result in the `# | Result | Notes` table format shown in [`day-1-call-spike.md`](./day-1-call-spike.md).
