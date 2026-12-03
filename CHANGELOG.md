# Changelog

## 1.0.1 (2026-12-03)

- Package contact email updated. No change to the node.

## 1.0.0 (2026-12-01)

Initial public version.

- Email > Verify checks one address and answers at once.
- List > Verify sends all input items as one list (up to 200,000 addresses), waits for the results and returns one item per address, or returns the job at once.
- List > Get Job and List > Get Results read lists sent before.
- Account > Get shows the plan and its speed per minute.
- Use Only Statuses to keep, for example, only valid addresses.
- Usable as an AI agent tool.
- Busy answers (429 with Retry-After, 503) are retried automatically, and errors say what to do. A list that waits for a plan stops the node with a clear message and the job ID.
- Five workflow templates in `templates/`.
