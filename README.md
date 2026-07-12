# AI Content Changes Detector

An [Apify Actor](https://apify.com/actors) that monitors a list of web pages and uses a large language model (Claude) to notify you **only about meaningful content changes** — filtering out the noise (timestamps, view counters, rotating ads, session tokens, cosmetic reflows) that makes naïve change detection unusable.

## What it does

1. Fetches each URL you give it.
2. Extracts the human-readable text of the page (stripping scripts, styles, and markup).
3. Compares it against the snapshot stored from the previous run.
4. When the text differs, asks an LLM whether the change is **actually meaningful**.
5. Notifies you (email and/or webhook) when — and only when — a meaningful change at or above your importance threshold is detected.
6. Records every check in the dataset for auditing.

The first time it sees a URL it stores a **baseline** and never notifies. From then on it compares against the latest content, so you won't get re-notified about the same change.

## Getting started

1. Provide an **Anthropic API key** (`anthropicApiKey` input, or the `ANTHROPIC_API_KEY` environment variable).
2. List the **URLs** you want to monitor.
3. (Optional) Add a **notification email** and/or **webhook URL**.
4. **Schedule** the Actor (e.g. hourly or daily) so it re-checks the pages over time. The Actor persists snapshots in a named key-value store between runs, so scheduling is what makes monitoring continuous.

### Running it for multiple clients

For agency / internal use, create one saved [Task](https://docs.apify.com/platform/actors/running/tasks) per client — see [`examples/`](./examples) for ready-to-paste per-client input configs and setup notes.

## Input

| Field | Description | Default |
|-------|-------------|---------|
| `urls` | List of page URLs to monitor. **Required.** | — |
| `anthropicApiKey` | Anthropic (Claude) API key. Falls back to `ANTHROPIC_API_KEY`. | — |
| `model` | Claude model used to judge changes. | `claude-opus-4-8` |
| `minImportance` | Only notify at/above this importance (`low`/`medium`/`high`). | `medium` |
| `customInstructions` | Free-text guidance about what counts as meaningful for you. | — |
| `notificationEmail` | Email to notify (via the `apify/send-mail` Actor). | — |
| `webhookUrl` | URL that receives a raw-JSON `POST` on each meaningful change. | — |
| `slackWebhookUrl` | Slack incoming webhook — posts a formatted Block Kit message. | — |
| `maxContentLength` | Characters of extracted text sent to the LLM (caps token cost). | `20000` |
| `snapshotStoreName` | Named key-value store for cross-run snapshots. Keep it stable. | `content-snapshots` |
| `proxyConfiguration` | Proxy used to fetch pages. | Apify Proxy |

### Custom instructions example

> Only care about pricing and plan changes on this page. Ignore new blog posts, testimonials, and footer updates.

## Output

Each run pushes one dataset record per URL:

```json
{
  "url": "https://example.com/pricing",
  "title": "Pricing",
  "checkedAt": "2026-07-12T10:00:00.000Z",
  "status": "changed",
  "meaningful": true,
  "importance": "high",
  "changeType": "price change",
  "summary": "The Pro plan price increased from $20 to $25 per month.",
  "notify": true
}
```

`status` is one of `baseline`, `unchanged`, `changed`, or `error`.

### Webhook payload

When `webhookUrl` is set, the same record is `POST`ed as JSON on each meaningful change — ready to wire into Slack, Zapier, Make, or a custom endpoint.

## How "meaningful" is decided

An LLM compares the previous and current page text and classifies the change, explicitly instructed to ignore dynamic/boilerplate noise and to be conservative (prefer *not* meaningful when in doubt) to avoid false positives. The `minImportance` threshold then decides whether a meaningful change actually triggers a notification.

## Monetization (publishing as a paid Actor)

The Actor is ready for Apify **pay-per-event** monetization. It charges two events:

| Event name | Charged when | Suggested price |
|------------|--------------|-----------------|
| `url-checked` | Once per URL successfully checked in a run (covers fetch + comparison + any LLM call) | e.g. $0.002 |
| `meaningful-change` | Each time a meaningful change is detected — the core value event | e.g. $0.02 |

To enable it, open the Actor in Apify Console → **Publication → Monetization**, choose **Pay per event**, and create two events whose names exactly match the ones above (set your own prices). No code changes are needed — the charging calls are already in place.

Charging is **graceful**: on a private, non-monetized Actor (or a local `apify run`), the charge calls degrade to a no-op, so the same codebase works for both internal use and a published paid Actor.

## Development

```bash
npm install
npm test        # unit tests for extraction, hashing, and thresholds
apify run       # run locally (requires the Apify CLI and an input)
```

## License

Apache-2.0
