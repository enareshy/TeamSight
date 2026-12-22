# TeamSight

One workspace for a business team: conversations on every channel, booking calendars, contacts,
pipelines, invoices and payments, email and social marketing, workflows, funnels and websites, forms,
courses, reviews and reports. It sits beside [BusinessView](https://github.com/enareshy/BusinessView):
TeamSight is where the team works with customers, BusinessView is the owner's desk.

What it covers, compared with Employz, is in [docs/feature-inventory.md](docs/feature-inventory.md).

**Stack:** same as BusinessView: React 18 + Vite + React Router (`web/`), Node + Express + TypeScript
(`server/`), PostgreSQL 16 in Docker.

## Run it

Needs Node 22+ and Docker Desktop running.

```bash
npm install
npm run db:up        # Postgres on localhost:5434 (BusinessView uses 5433)
cp server/.env.example server/.env
npm run dev          # API on :4100, web on http://localhost:5174
```

Open http://localhost:5174, choose **Create an account**, and you land on the Launchpad. BusinessView
keeps its own ports (5173 / 4000), so both apps run side by side.

- Database migrations run when the API starts.
- In development, password-reset and invite links are shown on screen and printed in the server log.
- Messages (SMS, WhatsApp, email…) are recorded and printed, not delivered, until a provider is added.
  See [docs/integrations.md](docs/integrations.md).
- A background runner (every 30 s) resumes workflow waits and sends scheduled emails, posts, recurring
  invoices and birthday workflows. `RUNNER=0` turns it off; admins can also call `POST /api/runner/tick`.

## BusinessView

- **Sidebar link:** every new account gets a "BusinessView" link that opens `BUSINESSVIEW_URL`.
- **Connection:** Settings › BusinessView & API shows the Location ID, makes a private API token and gives
  the app link: the three fields in BusinessView's Connections › CRM › External CRM.
- **API:** BusinessView (or anything else) reads TeamSight through `/api/v1` with that token. See
  [docs/api.md](docs/api.md).

## AI

Each account brings its own AI key (Settings › Integrations › AI, or AI Agents › AI usage & key). No AI
key lives in the server's environment. Without a key, AI buttons fall back to templates and say so.

## Test

```bash
npm test             # server API tests (teamsight_test database) + web unit tests
npm run typecheck
SMOKE_URL=http://localhost:5174 npm test -w web   # opens every screen against a running dev server
```

## Layout

```
server/
  migrations/            SQL, applied in name order
  src/app.ts             routers and error handling
  src/auth.ts            sessions, roles and per-area permissions, audit log
  src/crud.ts            list/create/update/delete helper for simple records
  src/contacts-lib.ts    find-or-create contacts, activity timeline
  src/messaging.ts       send/receive on every channel, merge fields, notifications
  src/automation.ts      workflow triggers, actions and the step runner
  src/calendar-lib.ts    free slots across time zones, booking, round robin
  src/ai.ts              per-account AI key and calls
  src/runner.ts          background jobs
  src/public/            public pages: booking, forms, sites, blog, invoices, documents, reviews, courses, chat widget
  src/routes/            account & settings, contacts, conversations, sales (calendars, pipelines),
                         payments, marketing, automation, sites, growth (memberships, reputation, AI, reports), api-v1
web/
  src/components/        app shell, shared UI, generic record list/editor
  src/pages/             one file per area
docs/                    feature inventory, API, outside services
```
