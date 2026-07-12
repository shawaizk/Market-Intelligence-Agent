# Per-client Task configurations (internal / agency use)

These are ready-to-use **input configurations** for running the AI Content Changes Detector as an internal competitive-intelligence service — one saved [Apify Task](https://docs.apify.com/platform/actors/running/tasks) per client.

## Why one Task per client

An Apify **Task** is just a saved set of inputs for the Actor. Creating one per client gives you:

- **Isolation** — each client's competitor URLs and snapshots live in their own named key-value store (`snapshotStoreName`), so nothing collides and you can wipe one client without touching others.
- **Independent schedules** — attach a different [Schedule](https://docs.apify.com/platform/schedules) to each Task (e.g. hourly for a fast-moving client, daily for others).
- **Independent delivery** — point each client's Task at its own Slack channel / email.

## How to use these files

1. In Apify Console, open the Actor → **Tasks → Create new task**.
2. Switch the input to **JSON** and paste the contents of one of these files.
3. Fill in the client's competitor URLs and their Slack/email destination.
4. Save, then attach a **Schedule**.

> **API key:** don't put your Anthropic key in these files (they're committed to git). Set it once as the Actor-level environment variable `ANTHROPIC_API_KEY` (Actor → **Settings → Environment variables**); every Task inherits it.

## Files

| File | Purpose |
|------|---------|
| `task-template.json` | Blank template — copy per client. |
| `task-acme-example.json` | A filled-in example for a fictional client "Acme". |
