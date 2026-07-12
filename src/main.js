import { Actor, log } from 'apify';
import { gotScraping } from 'got-scraping';

import { extractContent, hashContent, keyForUrl } from './extract.js';
import { classifyChange, createAnthropicClient } from './classifier.js';
import { meetsThreshold, sendNotifications } from './notify.js';

await Actor.init();

try {
    await run();
    await Actor.exit();
} catch (err) {
    log.exception(err, 'Actor run failed');
    await Actor.fail(err?.message ?? 'Actor run failed.');
}

async function run() {
    const input = (await Actor.getInput()) ?? {};
    const {
        urls = [],
        anthropicApiKey,
        model = 'claude-opus-4-8',
        minImportance = 'medium',
        customInstructions,
        notificationEmail,
        webhookUrl,
        slackWebhookUrl,
        maxContentLength = 20000,
        snapshotStoreName = 'content-snapshots',
        proxyConfiguration: proxyInput,
    } = input;

    const cleanUrls = normalizeUrls(urls);
    if (cleanUrls.length === 0) {
        throw new Error('No valid URLs provided. Add at least one URL to the "urls" input field.');
    }

    const client = createAnthropicClient(anthropicApiKey);
    const store = await Actor.openKeyValueStore(snapshotStoreName);
    const proxyConfiguration = await Actor.createProxyConfiguration(proxyInput);

    log.info(`Monitoring ${cleanUrls.length} URL(s) with model "${model}".`, {
        minImportance,
        notificationEmail: Boolean(notificationEmail),
        webhookUrl: Boolean(webhookUrl),
    });

    const stats = { checked: 0, baselines: 0, unchanged: 0, changed: 0, meaningful: 0, notified: 0, errors: 0 };

    for (const url of cleanUrls) {
        try {
            const record = await checkUrl({
                url,
                store,
                client,
                model,
                minImportance,
                customInstructions,
                maxContentLength,
                proxyUrl: proxyConfiguration ? await proxyConfiguration.newUrl() : undefined,
            });

            stats.checked += 1;
            if (record.status === 'baseline') stats.baselines += 1;
            if (record.status === 'unchanged') stats.unchanged += 1;
            if (record.status === 'changed') stats.changed += 1;
            if (record.meaningful) stats.meaningful += 1;

            // Monetization (pay-per-event). No-op on non-monetized runs.
            await safeCharge('url-checked');
            if (record.meaningful) await safeCharge('meaningful-change');

            await Actor.pushData(record);

            if (record.notify) {
                await sendNotifications({ change: record, email: notificationEmail, webhookUrl, slackWebhookUrl });
                stats.notified += 1;
            }
        } catch (err) {
            stats.errors += 1;
            log.exception(err, 'Failed to check URL', { url });
            await Actor.pushData({
                url,
                checkedAt: new Date().toISOString(),
                status: 'error',
                meaningful: false,
                importance: 'none',
                changeType: 'error',
                summary: err.message,
                notify: false,
            });
        }
    }

    log.info('Run finished.', stats);
    await Actor.setValue('OUTPUT', { stats, finishedAt: new Date().toISOString() });
}

/**
 * Fetch, extract, compare, and (if needed) classify a single URL.
 */
async function checkUrl({
    url,
    store,
    client,
    model,
    minImportance,
    customInstructions,
    maxContentLength,
    proxyUrl,
}) {
    const checkedAt = new Date().toISOString();
    const html = await fetchHtml(url, proxyUrl);
    const { text, title } = extractContent(html);
    const truncatedText = text.slice(0, maxContentLength);
    const hash = hashContent(truncatedText);

    const storeKey = keyForUrl(url);
    const previous = await store.getValue(storeKey);

    const base = { url, title, checkedAt, notify: false };

    // First time we've seen this page: store a baseline, never notify.
    if (!previous) {
        await store.setValue(storeKey, { url, hash, text: truncatedText, title, updatedAt: checkedAt });
        log.info('Stored baseline snapshot.', { url });
        return {
            ...base,
            status: 'baseline',
            meaningful: false,
            importance: 'none',
            changeType: 'baseline',
            summary: 'First snapshot stored; future runs will be compared against this.',
        };
    }

    // Cheap exact-match check before spending an LLM call.
    if (previous.hash === hash) {
        log.debug('No content change.', { url });
        return {
            ...base,
            status: 'unchanged',
            meaningful: false,
            importance: 'none',
            changeType: 'none',
            summary: '',
        };
    }

    // Raw text differs — ask the LLM whether the difference is meaningful.
    const verdict = await classifyChange({
        client,
        model,
        url,
        previousText: previous.text || '',
        currentText: truncatedText,
        customInstructions,
    });

    // Advance the baseline to the latest content so we don't repeatedly
    // re-notify about the same change on subsequent runs.
    await store.setValue(storeKey, { url, hash, text: truncatedText, title, updatedAt: checkedAt });

    const notify = verdict.meaningful && meetsThreshold(verdict.importance, minImportance);
    log.info('Content changed.', {
        url,
        meaningful: verdict.meaningful,
        importance: verdict.importance,
        changeType: verdict.changeType,
        notify,
    });

    return {
        ...base,
        status: 'changed',
        meaningful: verdict.meaningful,
        importance: verdict.importance,
        changeType: verdict.changeType,
        summary: verdict.summary,
        notify,
    };
}

/**
 * Fetch a page's HTML with browser-like headers and optional proxy.
 */
async function fetchHtml(url, proxyUrl) {
    const response = await gotScraping({
        url,
        proxyUrl,
        responseType: 'text',
        timeout: { request: 60000 },
        retry: { limit: 2 },
        headers: {
            accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        },
    });
    return response.body;
}

// Once charging proves unavailable (e.g. an internal, non-monetized run), stop
// attempting it so we don't repeat the same warning for every URL.
let chargingDisabled = false;

/**
 * Charge a pay-per-event event, tolerating Actors that aren't monetized.
 *
 * On the Apify platform this bills the run per the event prices configured in
 * the Actor's monetization settings. On local runs or non-monetized Actors it
 * degrades to a no-op so the same codebase serves both the internal and the
 * published use cases.
 *
 * @param {string} eventName Must match an event configured in monetization.
 * @param {number} [count]
 */
async function safeCharge(eventName, count = 1) {
    if (chargingDisabled) return;
    try {
        await Actor.charge({ eventName, count });
    } catch (err) {
        chargingDisabled = true;
        log.debug(`Pay-per-event charging unavailable; skipping charges this run: ${err.message}`);
    }
}

/**
 * Accept both a plain list of URL strings and Apify's request-list object form,
 * dropping anything that isn't a valid http(s) URL.
 */
function normalizeUrls(urls) {
    const seen = new Set();
    const result = [];
    for (const entry of urls) {
        const raw = typeof entry === 'string' ? entry : entry?.url;
        if (!raw) continue;
        const trimmed = raw.trim();
        try {
            const parsed = new URL(trimmed);
            if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') continue;
            if (seen.has(trimmed)) continue;
            seen.add(trimmed);
            result.push(trimmed);
        } catch {
            log.warning(`Skipping invalid URL: ${trimmed}`);
        }
    }
    return result;
}
