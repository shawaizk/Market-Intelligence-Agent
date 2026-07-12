import Anthropic from '@anthropic-ai/sdk';

/**
 * JSON schema the model must fill in. Using structured outputs guarantees the
 * response is valid JSON matching this shape, so no brittle parsing is needed.
 */
const CHANGE_SCHEMA = {
    type: 'object',
    properties: {
        meaningful: {
            type: 'boolean',
            description: 'True only if the change reflects a real, substantive change to the information a human reader would care about.',
        },
        importance: {
            type: 'string',
            enum: ['none', 'low', 'medium', 'high'],
            description: 'How important the change is. Use "none" when there is no meaningful change.',
        },
        changeType: {
            type: 'string',
            description: 'A short category for the change, e.g. "price change", "new content", "product update", "removed content", "wording", "noise".',
        },
        summary: {
            type: 'string',
            description: 'A concise, human-readable summary (max ~2 sentences) of what actually changed. Empty string if nothing meaningful changed.',
        },
    },
    required: ['meaningful', 'importance', 'changeType', 'summary'],
    additionalProperties: false,
};

const SYSTEM_PROMPT = [
    'You are a change-detection classifier that monitors web pages on behalf of a user.',
    'You are given the previously seen text content of a page and the newly fetched text content.',
    'Decide whether the page changed in a way that is genuinely meaningful to a human reader.',
    '',
    'Treat the following as NOISE and NOT meaningful, even when the text differs:',
    '- timestamps, dates, relative times ("2 hours ago"), and clocks',
    '- view counts, like counts, comment counts, and other live counters',
    '- rotating ads, promo banners, cookie notices, and A/B-tested marketing copy',
    '- session IDs, CSRF tokens, nonces, cache-busting query strings',
    '- reordering of items that carry the same information',
    '- pure whitespace, punctuation, or trivial wording changes with the same meaning',
    '',
    'Treat the following as MEANINGFUL:',
    '- changes to prices, availability, or plan details',
    '- new or removed articles, products, sections, announcements, or policy text',
    '- substantive edits that change facts, numbers, terms, or instructions',
    '',
    'Be conservative: when in doubt that a change matters, prefer "meaningful": false to avoid false positives.',
].join('\n');

/**
 * Ask Claude whether the difference between two page snapshots is meaningful.
 *
 * @param {object} params
 * @param {Anthropic} params.client Configured Anthropic client.
 * @param {string} params.model Model id.
 * @param {string} params.url Page URL (context for the model).
 * @param {string} params.previousText Previously stored page text.
 * @param {string} params.currentText Freshly fetched page text.
 * @param {string} [params.customInstructions] Optional user relevance guidance.
 * @returns {Promise<{ meaningful: boolean, importance: string, changeType: string, summary: string }>}
 */
export async function classifyChange({
    client,
    model,
    url,
    previousText,
    currentText,
    customInstructions,
}) {
    const userContent = [
        `URL being monitored: ${url}`,
        customInstructions
            ? `\nThe user cares specifically about the following. Weigh this heavily:\n${customInstructions}`
            : '',
        '\n=== PREVIOUS CONTENT ===\n',
        previousText || '(empty)',
        '\n=== CURRENT CONTENT ===\n',
        currentText || '(empty)',
    ].join('\n');

    const response = await client.messages.create({
        model,
        max_tokens: 1024,
        system: SYSTEM_PROMPT,
        output_config: {
            format: {
                type: 'json_schema',
                schema: CHANGE_SCHEMA,
            },
        },
        messages: [{ role: 'user', content: userContent }],
    });

    const textBlock = response.content.find((block) => block.type === 'text');
    if (!textBlock) {
        throw new Error('Model returned no text block for change classification.');
    }

    const result = JSON.parse(textBlock.text);
    return {
        meaningful: Boolean(result.meaningful),
        importance: result.importance || 'none',
        changeType: result.changeType || 'unknown',
        summary: result.summary || '',
        usage: response.usage,
    };
}

/**
 * Build an Anthropic client, resolving the API key from input then environment.
 *
 * @param {string} [apiKey]
 * @returns {Anthropic}
 */
export function createAnthropicClient(apiKey) {
    const key = apiKey || process.env.ANTHROPIC_API_KEY;
    if (!key) {
        throw new Error(
            'No Anthropic API key provided. Set the "anthropicApiKey" input field or the ANTHROPIC_API_KEY environment variable.',
        );
    }
    return new Anthropic({ apiKey: key });
}
