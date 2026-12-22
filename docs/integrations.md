# Outside services

TeamSight runs on its own without any outside account. Where a feature would normally go through a
provider, it records the action in TeamSight instead:

| Feature | Today | To go live |
|---|---|---|
| SMS, WhatsApp, email, Messenger/Instagram sending | Stored in the conversation and in `outbound_log`, printed in the server log (`MESSAGING_PROVIDER=log`) | Add a provider in `server/src/messaging.ts` `deliver()` using the details saved under Settings › Integrations |
| Inbound SMS / WhatsApp / email | Chat widget works; others can be added by hand ("Add received") | Provider webhook that calls `receiveMessage()` and `emit('inbound_message')` |
| Card / UPI payments | Payment instructions on invoices; payments recorded by hand | Razorpay or Stripe checkout + webhook calling `recordPayment()` |
| Social posting | Posts scheduled and marked published | Network APIs per account |
| Google / Facebook reviews | Added by hand; replies drafted in TeamSight | Google Business Profile and Meta APIs |
| Calendar sync | Not built | Google / Microsoft calendar APIs |
| AI | **Live** with the account's own Anthropic key (Settings › Integrations or AI Agents › AI usage & key) | — |

Secrets saved under Integrations are encrypted with `SECRETS_KEY` (falls back to a key derived from
`JWT_SECRET`) and never sent back to the browser.
