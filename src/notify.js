import { Actor, log } from 'apify';
import { gotScraping } from 'got-scraping';

const IMPORTANCE_RANK = { none: 0, low: 1, medium: 2, high: 3 };

/**
 * Whether a change's importance meets the user's notification threshold.
 *
 * @param {string} importance Importance reported by the classifier.
 * @param {string} minImportance User's minimum threshold.
 * @returns {boolean}
 */
export function meetsThreshold(importance, minImportance) {
    return (IMPORTANCE_RANK[importance] ?? 0) >= (IMPORTANCE_RANK[minImportance] ?? 0);
}

/**
 * Send all configured notifications for a single detected change. Failures in
 * one channel never abort the run or block the others.
 *
 * @param {object} params
 * @param {object} params.change The dataset record describing the change.
 * @param {string} [params.email] Destination email address.
 * @param {string} [params.webhookUrl] Destination raw-JSON webhook URL.
 * @param {string} [params.slackWebhookUrl] Slack incoming webhook URL.
 */
export async function sendNotifications({ change, email, webhookUrl, slackWebhookUrl }) {
    const tasks = [];
    if (email) tasks.push(sendEmail(email, change));
    if (webhookUrl) tasks.push(sendWebhook(webhookUrl, change));
    if (slackWebhookUrl) tasks.push(sendSlack(slackWebhookUrl, change));
    await Promise.allSettled(tasks);
}

async function sendSlack(slackWebhookUrl, change) {
    try {
        await gotScraping({
            url: slackWebhookUrl,
            method: 'POST',
            json: buildSlackMessage(change),
            responseType: 'text',
            timeout: { request: 30000 },
        });
        log.info('Slack notification delivered.', { url: change.url });
    } catch (err) {
        log.warning(`Failed to deliver Slack notification: ${err.message}`, { url: change.url });
    }
}

async function sendEmail(email, change) {
    const subject = `[Content change] ${change.changeType} — ${change.url}`;
    const html = buildEmailHtml(change);
    try {
        await Actor.call('apify/send-mail', {
            to: email,
            subject,
            html,
        });
        log.info(`Notification email sent to ${email}`, { url: change.url });
    } catch (err) {
        log.warning(`Failed to send notification email: ${err.message}`, { url: change.url });
    }
}

async function sendWebhook(webhookUrl, change) {
    try {
        await gotScraping({
            url: webhookUrl,
            method: 'POST',
            json: change,
            responseType: 'text',
            timeout: { request: 30000 },
        });
        log.info('Notification webhook delivered.', { url: change.url, webhookUrl });
    } catch (err) {
        log.warning(`Failed to deliver notification webhook: ${err.message}`, { url: change.url });
    }
}

/** Escape text for Slack mrkdwn (only &, <, > need escaping). */
function escapeSlack(value) {
    return String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** Build a Slack Block Kit message payload for a detected change. Exported for testing. */
export function buildSlackMessage(change) {
    const importanceEmoji = { high: '🔴', medium: '🟠', low: '🟡' }[change.importance] || '🔔';
    return {
        text: `${importanceEmoji} Content change: ${change.changeType} — ${change.url}`,
        blocks: [
            {
                type: 'header',
                text: { type: 'plain_text', text: `${importanceEmoji} Meaningful content change`, emoji: true },
            },
            {
                type: 'section',
                fields: [
                    { type: 'mrkdwn', text: `*URL:*\n<${encodeURI(change.url)}|${escapeSlack(change.url)}>` },
                    { type: 'mrkdwn', text: `*Importance:*\n${escapeSlack(change.importance)}` },
                    { type: 'mrkdwn', text: `*Change type:*\n${escapeSlack(change.changeType)}` },
                    { type: 'mrkdwn', text: `*Checked at:*\n${escapeSlack(change.checkedAt)}` },
                ],
            },
            {
                type: 'section',
                text: { type: 'mrkdwn', text: `*What changed:*\n${escapeSlack(change.summary || '—')}` },
            },
            {
                type: 'context',
                elements: [{ type: 'mrkdwn', text: 'Sent by the AI Content Changes Detector Apify Actor' }],
            },
        ],
    };
}

function escapeHtml(value) {
    return String(value)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

function buildEmailHtml(change) {
    return `
        <div style="font-family: -apple-system, Segoe UI, Roboto, sans-serif; line-height: 1.5; color: #1a1a1a;">
            <h2 style="margin-bottom: 4px;">Meaningful content change detected</h2>
            <p style="margin-top: 0;">
                <a href="${escapeHtml(change.url)}">${escapeHtml(change.url)}</a>
            </p>
            <table style="border-collapse: collapse;">
                <tr><td style="padding: 2px 12px 2px 0; color: #666;">Importance</td><td><strong>${escapeHtml(change.importance)}</strong></td></tr>
                <tr><td style="padding: 2px 12px 2px 0; color: #666;">Change type</td><td>${escapeHtml(change.changeType)}</td></tr>
                <tr><td style="padding: 2px 12px 2px 0; color: #666;">Checked at</td><td>${escapeHtml(change.checkedAt)}</td></tr>
            </table>
            <h3 style="margin-bottom: 4px;">What changed</h3>
            <p style="margin-top: 0;">${escapeHtml(change.summary)}</p>
            <hr style="border: none; border-top: 1px solid #eee; margin: 16px 0;" />
            <p style="font-size: 12px; color: #999;">Sent by the AI Content Changes Detector Apify Actor.</p>
        </div>
    `;
}
