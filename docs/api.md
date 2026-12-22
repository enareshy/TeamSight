# TeamSight API (v1)

For BusinessView's CRM connection and other apps. Make a token under **Settings › BusinessView & API**.

```
Authorization: Bearer ts_pit_…
X-Location-Id: <location id>        # optional; checked when sent
```

| Method | Path | Returns |
|---|---|---|
| GET | `/api/v1/location` | The sub-account: name, contact details, time zone, currency |
| GET | `/api/v1/contacts?query=&updatedAfter=&limit=&offset=` | `{ contacts, total }` |
| GET | `/api/v1/contacts/:id` | One contact |
| POST | `/api/v1/contacts` | Create or update by email/phone: `{ name or first_name/last_name, email, phone, source, tags, company_name }` |
| GET | `/api/v1/pipelines` | Pipelines with stages |
| GET | `/api/v1/opportunities?limit=&offset=` | Opportunities with stage name |
| GET | `/api/v1/appointments` | Appointments from 30 days ago onwards |
| GET | `/api/v1/invoices` | Invoices and estimates that are not drafts |
| GET | `/api/v1/conversations/:contactId/messages` | Latest messages with a contact |

Errors come back as `{ "error": "…" }` with 400/401/403/404.

Outgoing webhooks (Settings › Webhooks) post `{ event, contactId, data }` for: contact_created, tag_added,
tag_removed, form_submitted, survey_submitted, appointment_booked, appointment_status, opportunity_created,
stage_changed, opportunity_status, invoice_paid, estimate_accepted, document_signed, inbound_message,
trigger_link_clicked, review_received, birthday, course_enrolled.
