# Employz feature inventory and TeamSight coverage

Source: the Employz sub-account app (app.employz.ai), read on 22 Dec 2026 from a signed-in session
(menus, tabs and empty-state screens only; the account had no data), plus the public employz.ai pages.
Employz is a white-label sales and marketing CRM. TeamSight rebuilds the same product areas with its own
code, copy and design; nothing was copied from Employz.

Status: **Built** works end to end · **Partial** works without the outside service it would normally
use (noted) · **Not built** not in this version.

## Where OwnerDesk appears

OwnerDesk is not linked anywhere inside Employz: not in the sidebar, the custom menu links (Help Center,
Courses), Integrations or Private Integrations, and the account has a single sub-account. The link runs
the other way: OwnerDesk's Connections › CRM screen takes an Employz location ID, private token and link.
BusinessView copied that screen (`server/src/routes/b-connections.ts`, kind `crm`, "External CRM").

TeamSight therefore connects to BusinessView in these places:

| Place | What it does |
|---|---|
| Sidebar "BusinessView" link | Added to every new agency, opens `BUSINESSVIEW_URL` in a new tab. Editable under Settings › BusinessView & API or Menu links. |
| Settings › BusinessView & API | Shows the Location ID, makes the private API token and gives the app link: the three fields BusinessView's External CRM connection asks for. |
| `/api/v1/*` | Read API BusinessView (or anything else) calls with the token: location, contacts, pipelines, opportunities, appointments, invoices, messages; plus contact upsert. |
| Contact page "Open in BusinessView" | Opens BusinessView's CRM screen. |
| Launchpad | "Connect BusinessView" step and an "Open BusinessView" button. |

## Inventory

| Area | Employz screen / feature | TeamSight | Notes |
|---|---|---|---|
| Account | Email + password sign-in, forgot password, platform language | Partial | Sign-in, sign-up, reset and invites built. English only. Google sign-in not built. |
| Account | Sub-account switcher, agency view | Built | Agency admins list and create sub-accounts and switch between them. Snapshots, SaaS mode and rebilling not built. |
| Launchpad | Setup checklist: mobile app, Google Business Profile, Messenger, chat widget, WhatsApp, Stripe, WordPress, add team | Built | Checklist worked out from the account's own data, with links to each setup screen. |
| Dashboard | Opportunity status, opportunity value, conversion rate / won revenue, funnel, stages distribution, date range, pipeline filter | Built | Plus new contacts, money collected/outstanding, lead sources, upcoming appointments. Custom dashboards not built. |
| Top bar | Global search (Ctrl K), quick add, notifications, phone dialer | Partial | Search and notifications built. In-browser dialer not built (calls are logged by hand). |
| Conversations | Team inbox: unread, all, recent, starred; filters; contact panel | Built | Plus mine / archived, assign, mark unread, internal comments. |
| Conversations | Channels: SMS, email, WhatsApp, Facebook, Instagram, GBP, live chat, calls | Partial | All channels are recorded and threaded; sending goes to the outbound log until a provider is connected. Live chat (widget) works end to end. |
| Conversations | Manual actions | Built | Queue of calls/texts created by workflows; done / skip. |
| Conversations | Snippets (templates) | Built | SMS, email, WhatsApp and snippet templates with merge fields. |
| Conversations | Trigger links | Built | Click counting, redirect, starts workflows when tied to a contact. |
| Conversations | Analytics | Built | Messages by channel, unread, average first reply. |
| Conversations | Conversation settings | Not built | |
| Calendars | Calendar view, appointment list view | Built | Week view and list with status changes (confirmed, showed, no-show, cancelled), reschedule, assign. |
| Calendars | Calendar types: 1:1, round robin, group class, services, collective | Built | Round robin assigns in turn; classes take many bookings per slot. |
| Calendars | Calendar settings: availability, durations, buffers, notice, team | Built | Plus blocked time off. |
| Calendars | Public booking page | Built | Server-rendered, no login; confirmation email with a manage/cancel link. |
| Calendars | AI "describe the calendar you need" | Not built | |
| Calendars | Google/Outlook calendar sync | Not built | |
| Contacts | Smart lists with filters and saved views, columns, sort, search | Built | Filters on tag, source, type, name, email, phone, city, dates, owner, custom fields. |
| Contacts | Add contact, import CSV, export | Built | Import matches by email/phone, keeps history and can be reverted. |
| Contacts | Bulk actions | Built | Tag, untag, assign, add to workflow, SMS, email, delete. |
| Contacts | Restore deleted contacts | Built | |
| Contacts | Custom fields | Built | Settings › Custom fields; shown and edited on the contact. |
| Contacts | Tasks | Built | All tasks, mine, open/done, due dates. |
| Contacts | Companies | Built | |
| Contacts | Contact detail: notes, activity, tasks, appointments, opportunities, invoices, workflows | Built | |
| Contacts | "AI campaign" | Partial | Content AI drafts messages; bulk send does the rest. |
| Opportunities | Board and list, drag between stages, won/lost/abandoned | Built | |
| Opportunities | Forecast | Built | Open and weighted value per stage. |
| Opportunities | Pipelines | Built | Create, rename, reorder stages. |
| Opportunities | Bulk actions | Built | API built (`/opportunities/bulk`); multi-select in the UI not built. |
| Payments | Invoices, recurring invoices, estimates | Built | Numbering, tax per line, discounts, coupons, partial payments, void, estimate → invoice, customer page with accept/decline, recurring runs. |
| Payments | Invoice templates | Not built | |
| Payments | Accounting sync (QuickBooks, Xero, Wave) | Not built | Integration details can be saved. |
| Payments | Documents & contracts | Built | Typed-name e-signature with time and IP recorded. |
| Payments | Orders, abandoned checkouts | Not built | |
| Payments | Subscriptions | Partial | Recurring invoices; no card-on-file billing. |
| Payments | Payment links | Built | Every product has a link that collects details and issues an invoice. |
| Payments | Transactions | Built | Manual payments and refunds recorded. |
| Payments | Products, collections, inventory, product reviews | Partial | Products built; collections, inventory and product reviews not built. |
| Payments | Coupons | Built | |
| Payments | Gift cards | Not built | |
| Payments | Integrations: Stripe, PayPal, Razorpay | Partial | Details saved; online card/UPI collection not built. Payment instructions shown on invoices. |
| AI Agents | Managed agents / agent studio, templates | Partial | Agents with goal and instructions; "suggest reply" in Conversations. Automatic replying not built. |
| AI Agents | Voice AI | Not built | |
| AI Agents | Conversation AI | Partial | Suggest mode only. |
| AI Agents | Knowledge base | Built | |
| AI Agents | Content AI | Built | Posts, emails, ads, blogs, SMS. |
| AI Agents | Agent logs, AI usage | Partial | Call count only. |
| AI | Bring your own AI key | Built | Per-account encrypted key, no AI key in server env. |
| Marketing | Social planner | Partial | Plan, schedule and mark published; posting to the networks not built. |
| Marketing | Emails (campaigns) | Built | Audience by tags / smart list / everyone, test send, schedule, send. Opens/clicks not tracked. |
| Marketing | Snippets, trigger links | Built | Shared with Conversations. |
| Marketing | Countdown timers | Partial | Countdown section on site pages; email timers not built. |
| Marketing | Affiliate manager | Built | Partner links, referral capture on forms, commission on paid invoices. |
| Marketing | Brand boards | Built | |
| Marketing | Ad manager | Not built | |
| Automation | Workflows: triggers, actions, waits, if/else, publish, history | Built | 19 triggers and 21 actions, recipes, re-entry, stop on reply, run logs, background runner. |
| Automation | Global workflow settings | Not built | |
| Sites | Funnels and websites with page builder | Built | Section-based builder (hero, text, image, video, features, testimonials, pricing, FAQ, CTA, form, booking, countdown, HTML), SEO fields, publish, preview. |
| Sites | Stores, webinars, WordPress hosting | Not built | |
| Sites | Analytics | Partial | Page views per page. |
| Sites | Blogs | Built | |
| Sites | Client portal | Built | Under Memberships. |
| Sites | Forms, surveys, quizzes | Built | Builder, embed code, submissions, multi-step surveys, quiz scoring, tags, redirect. |
| Sites | Chat widget | Built | Embeddable script; messages land in Conversations. |
| Sites | QR codes | Built | Changeable destination, scan counts, SVG download. |
| Sites | Domains & URL redirects | Partial | Short links built; custom domain records saved, routing by domain not built. |
| Memberships | Client portal | Built | Private per-member links, progress. |
| Memberships | Courses | Built | Modules, lessons, video, progress, completion. |
| Memberships | Communities | Partial | Team posts, channels, replies, pins; member logins to post not built. |
| Memberships | Events, credentials, marketplace | Not built | |
| Media Storage | Files and folders | Built | Up to 8 MB per file, stored in the database. |
| Reputation | Overview | Built | |
| Reputation | Requests | Built | SMS/email/WhatsApp requests; 4–5 stars go to the Google link, others leave private feedback. |
| Reputation | Reviews and replies | Partial | Replies saved in TeamSight with AI suggestions; posting replies to Google/Facebook not built. |
| Reputation | Widgets | Built | Embeddable reviews widget. |
| Reputation | Video testimonials, listings | Not built | |
| Reporting | Custom reports | Not built | |
| Reporting | Google Ads, Meta Ads reports | Not built | |
| Reporting | Attribution report | Built | |
| Reporting | Call report | Partial | Logged calls. |
| Reporting | Agent report | Built | |
| Reporting | Appointment report | Built | |
| Reporting | Local marketing audit | Not built | |
| Reporting | Revenue | Built | Added. |
| Mobile App | Store app | Not built | Responsive web app instead. |
| Help Center, Courses (custom menu links) | Links to outside pages | Built | Menu links (new tab, embedded, same tab). |
| Settings | Business profile, my profile | Built | |
| Settings | Billing | Not built | |
| Settings | Users, roles, permissions | Built | Admin/user, per-area access, "only assigned" limit, invites. |
| Settings | Opportunities & pipelines, calendars | Built | |
| Settings | Email services, phone system, WhatsApp | Partial | Details saved; delivery through providers not built. |
| Settings | Objects | Not built | |
| Settings | Custom fields, custom values, tags | Built | |
| Settings | Import data | Built | Contacts CSV. |
| Settings | Manage scoring | Partial | Lead score field and filter; scoring rules not built. |
| Settings | External tracking | Partial | Head code per site. |
| Settings | Integrations (~40 apps) | Partial | 10 providers' details can be saved; only AI is used. |
| Settings | Private integrations (API tokens) | Built | Private token + `/api/v1`. |
| Settings | Labs | Not built | |
| Settings | Audit logs | Built | |
| Settings | Webhooks | Built | Added: outgoing webhooks per event. |

Count: 103 rows · 62 Built · 21 Partial · 20 Not built.
