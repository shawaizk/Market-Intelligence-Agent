import { createHash } from 'node:crypto';
import * as cheerio from 'cheerio';

/**
 * Elements that never carry meaningful, human-facing content. Removed before
 * text extraction so that scripts, styles, and chrome don't create noise.
 */
const STRIP_SELECTORS = [
    'script',
    'style',
    'noscript',
    'template',
    'svg',
    'iframe',
    'link',
    'meta',
];

/**
 * Extract the meaningful, human-readable text of an HTML document.
 *
 * The goal is a stable representation of what a person actually reads on the
 * page, so that trivial markup churn (re-ordered attributes, injected inline
 * scripts, whitespace) does not register as a change. Semantic judgement about
 * whether a *real* text change matters is left to the LLM.
 *
 * @param {string} html Raw HTML of the page.
 * @returns {{ text: string, title: string }}
 */
export function extractContent(html) {
    const $ = cheerio.load(html);

    // Capture the title before we strip the document head.
    const title = ($('title').first().text() || $('h1').first().text() || '').trim();

    for (const selector of STRIP_SELECTORS) {
        $(selector).remove();
    }

    // Comments never render to users.
    $('*')
        .contents()
        .filter((_, node) => node.type === 'comment')
        .remove();

    // `text()` collapses the DOM into its text nodes; we then normalise
    // whitespace so that reflowed markup does not look like a content change.
    const rawText = $('body').length ? $('body').text() : $.root().text();
    const text = normalizeWhitespace(rawText);

    return { text, title };
}

/**
 * Collapse runs of whitespace and trim each line so that cosmetic formatting
 * differences do not produce spurious diffs.
 *
 * @param {string} value
 * @returns {string}
 */
export function normalizeWhitespace(value) {
    return value
        .replace(/\r\n?/g, '\n')
        .split('\n')
        .map((line) => line.replace(/[ \t\f\v]+/g, ' ').trim())
        .filter((line) => line.length > 0)
        .join('\n');
}

/**
 * Deterministic content fingerprint used for the cheap "did anything change at
 * all?" check before spending an LLM call.
 *
 * @param {string} text
 * @returns {string}
 */
export function hashContent(text) {
    return createHash('sha256').update(text, 'utf8').digest('hex');
}

/**
 * Turn an arbitrary URL into a key-value store key that satisfies Apify's
 * key naming rules (a-z A-Z 0-9 ! - _ . ' ( )). A short hash keeps keys unique
 * and bounded in length while the readable prefix aids debugging.
 *
 * @param {string} url
 * @returns {string}
 */
export function keyForUrl(url) {
    const hash = createHash('sha1').update(url, 'utf8').digest('hex').slice(0, 16);
    const slug = url
        .replace(/^https?:\/\//, '')
        .replace(/[^a-zA-Z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 60);
    return `snapshot-${slug}-${hash}`;
}
