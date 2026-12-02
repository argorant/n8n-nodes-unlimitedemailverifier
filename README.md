# n8n-nodes-unlimitedemailverifier

Verify email addresses in n8n with [Unlimited Email Verifier](https://unlimitedemailverifier.com). **Every plan is unlimited; plans differ only in speed.** Check every lead, every signup and your whole database as often as you like.

Each address comes back `valid`, `invalid`, `risky` or `unknown`, with a one-word reason (`sub_status`) and flags.

[Installation](#installation) · [Credentials](#credentials) · [Operations](#operations) · [Output](#output) · [Use cases](#use-cases) · [Templates](#templates) · [Compatibility](#compatibility)

## Installation

On n8n Cloud and self-hosted n8n, open the nodes panel, search for **Unlimited Email Verifier** and install it.

On self-hosted n8n you can also go to **Settings > Community Nodes > Install** and enter `n8n-nodes-unlimitedemailverifier`. The n8n [community nodes installation guide](https://docs.n8n.io/integrations/community-nodes/installation/) has the details.

## Credentials

1. Sign in at [app.unlimitedemailverifier.com](https://app.unlimitedemailverifier.com) and open **API keys**.
2. Create a key (it starts with `uev_`).
3. In n8n, create a **Unlimited Email Verifier API** credential and paste the key. n8n tests it right away.

## Operations

| Resource | Operation | What it does |
| --- | --- | --- |
| Email | Verify | Checks one address per input item and returns the result at once. |
| List | Verify | Sends the addresses of all input items as one list (up to 200,000, duplicates checked once). With **Wait for Results** on, it waits until the list is done and returns one item per address. Off, it returns the job right away. |
| List | Get Job | Status and counts of a list you sent before. |
| List | Get Results | Result rows of a list, one item per address, with Return All or a limit. |
| Account | Get | Your plan and its speed per minute. |

List > Verify and Get Results have a few options.

- **Only Statuses** returns only the addresses you want, for example only `valid` ones right before a sequence.
- **Max Wait (Minutes)** and **Check Every (Seconds)** set how long List > Verify waits and how often it asks. If a list is not done in time, the node stops with the job ID so you can read it later with Get Job and Get Results.

For a handful of addresses, use Email > Verify. For dozens or more, use List > Verify. A list moves at your plan's full speed and needs one call instead of one per address.

The node is also usable as a tool for the n8n AI Agent.

When Unlimited Email Verifier answers busy (429 with Retry-After, or 503), the node waits and tries again by itself. Errors say what to do, for a wrong key, no active plan or too many lists in progress.

## Output

Email > Verify, and each item of List > Verify:

```json
{
  "email": "maya.chen@amazon.com",
  "status": "valid",
  "sub_status": "accepted",
  "reason": "accepted",
  "disposable": false,
  "role": false,
  "free": false,
  "catch_all": false
}
```

List > Verify adds `job_id` to each item.

| status | Meaning | Typical next step |
| --- | --- | --- |
| `valid` | The mailbox exists and accepts mail. | Send. |
| `risky` | The mailbox may exist, but it cannot be confirmed (catch-all domain, role address). | Review, or a softer, lower volume step. |
| `invalid` | The address cannot receive mail. | Drop it. |
| `unknown` | No clear answer from the mail server right now. | Check again later. |

`sub_status` values are `accepted`, `role_account`, `catch_all`, `disposable`, `mailbox_not_found`, `no_mail_server`, `mailbox_full`, `possible_trap`, `unconfirmed`, `greylisted`, `timeout`, `antispam_system`, `no_answer` and `bad_syntax`.

## Use cases

1. **Verify new leads before the sequence.** A new contact lands in HubSpot, Typeform or Webflow and Unlimited Email Verifier checks the address. Valid goes straight into your sequence, risky gets a tag for a softer touch, invalid never gets a single email.
2. **Clean a Google Sheet every night.** A schedule verifies the rows added that day as one list and writes status and sub_status into two columns. Running the whole sheet again costs nothing extra.
3. **Gate your Clay or Apollo export.** Send the export to Unlimited Email Verifier as one list and pass on only the valid rows. Risky rows go to a separate file for review.
4. **Stop fake signups at the door.** A signup webhook fires, Unlimited Email Verifier checks the address, and your app knows whether it is a real mailbox, a throwaway address or a typo.
5. **Check your whole CRM again every month.** Addresses go stale as people change jobs. Verify every contact again on a schedule; the run never shows up on an invoice.
6. **Route catch-all and role addresses.** Use `sub_status`. Send `catch_all` to a slower step, `role_account` (info@, sales@) to a company-level flow and `disposable` straight out.
7. **Check an event list before import.** Badge scans and webinar exports are full of typos and throwaways. Import only the rows that can receive mail.
8. **Check every list before a campaign.** Verify the list right before launch, remove invalid rows, hold risky ones back.
9. **Give your AI agent an email check.** Add Unlimited Email Verifier as a tool to the AI Agent; it checks addresses itself before it uses them.
10. **Make sure receipts and onboarding mails arrive.** Check new customer emails from Stripe or Shopify and alert support when one comes back invalid.

Have a name and a company but no address yet? [Unlimited Email Finder](https://unlimitedemailfinder.com) finds a work email from a name and a company domain, and its n8n node is `n8n-nodes-unlimitedemailfinder`.

## Templates

Ready-made workflows sit in [`templates/`](templates/). Import them with **Import from File** in the workflow menu.

| Template | What it does |
| --- | --- |
| [Verify new Typeform leads with Unlimited Email Verifier before they enter your HubSpot sequence](templates/verify-new-form-leads-before-hubspot-sequence.json) | Typeform leads are verified; valid ones go to HubSpot as New, risky ones as Open with a Slack note, invalid ones are logged; unknown ones are checked again later. |
| [Clean a Google Sheet of leads every night with Unlimited Email Verifier and write status back](templates/clean-a-google-sheet-every-night-with-unlimited-email-verifier.json) | New and stale rows are verified as one list and status, sub_status and checked_at are written back. |
| [Gate an Apollo or Clay CSV export with Unlimited Email Verifier and get a clean file and a review file in Google Drive](templates/gate-an-apollo-or-clay-export-with-unlimited-email-verifier.json) | Upload a CSV and get a clean file with valid rows and a review file with risky rows in Google Drive. |
| [Block fake and disposable signups at the door with Unlimited Email Verifier](templates/block-fake-signups-with-unlimited-email-verifier.json) | A webhook answers allow, review or block for each signup email, and lets the signup through for review if the check cannot run. |
| [Chat with an AI agent that verifies emails and lists with Unlimited Email Verifier](templates/ai-agent-that-verifies-emails-with-unlimited-email-verifier.json) | Chat with an agent that verifies single addresses or whole lists with Unlimited Email Verifier tools. |

## Compatibility

Built with `@n8n/node-cli` as a strict community node with no runtime dependencies. Needs Node.js 20 or later on self-hosted n8n.

## Resources

- [Unlimited Email Verifier](https://unlimitedemailverifier.com) and its [API docs](https://unlimitedemailverifier.com/docs)
- [n8n community nodes](https://docs.n8n.io/integrations/#community-nodes)
- [Help and contact](https://unlimitedemailverifier.com/support)

## License

[MIT](LICENSE.md)
