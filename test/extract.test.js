import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
    extractContent,
    normalizeWhitespace,
    hashContent,
    keyForUrl,
} from '../src/extract.js';
import { meetsThreshold, buildSlackMessage } from '../src/notify.js';

test('extractContent strips scripts, styles, and markup noise', () => {
    const html = `
        <html>
            <head><title>My Page</title><style>.x{color:red}</style></head>
            <body>
                <script>console.log('tracking')</script>
                <h1>Hello</h1>
                <p>World</p>
                <!-- a comment -->
            </body>
        </html>`;
    const { text, title } = extractContent(html);
    assert.equal(title, 'My Page');
    assert.match(text, /Hello/);
    assert.match(text, /World/);
    assert.doesNotMatch(text, /tracking/);
    assert.doesNotMatch(text, /color:red/);
    assert.doesNotMatch(text, /comment/);
});

test('extractContent is independent of inter-tag whitespace and script/style churn', () => {
    const compact = `<html><head><script>a(1)</script></head><body><h1>Pricing</h1><p>Pro: <b>$20</b>/mo</p></body></html>`;
    const reflowed = `<html><head><script>a(2); track();</script><style>.x{}</style></head>
        <body>
            <h1>Pricing</h1>
            <p>Pro:   <b>$20</b>/mo</p>
        </body></html>`;
    // Only markup/whitespace/script differ -> extracted text must be identical.
    assert.equal(extractContent(compact).text, extractContent(reflowed).text);
    assert.equal(hashContent(extractContent(compact).text), hashContent(extractContent(reflowed).text));

    // A real visible-text change must still produce a different hash.
    const changed = compact.replace('$20', '$25');
    assert.notEqual(hashContent(extractContent(compact).text), hashContent(extractContent(changed).text));
});

test('normalizeWhitespace collapses cosmetic differences to identical output', () => {
    const a = normalizeWhitespace('Hello   world\n\n\n  Foo\t bar ');
    const b = normalizeWhitespace('Hello world\nFoo bar');
    assert.equal(a, b);
});

test('hashContent is stable for equal text and differs for changed text', () => {
    assert.equal(hashContent('abc'), hashContent('abc'));
    assert.notEqual(hashContent('abc'), hashContent('abd'));
});

test('keyForUrl produces a valid, deterministic key-value store key', () => {
    const key = keyForUrl('https://example.com/pricing?ref=1');
    assert.equal(key, keyForUrl('https://example.com/pricing?ref=1'));
    assert.match(key, /^[a-zA-Z0-9!\-_.'()]+$/);
    assert.notEqual(keyForUrl('https://a.com'), keyForUrl('https://b.com'));
});

test('meetsThreshold gates importance correctly', () => {
    assert.equal(meetsThreshold('high', 'medium'), true);
    assert.equal(meetsThreshold('medium', 'medium'), true);
    assert.equal(meetsThreshold('low', 'medium'), false);
    assert.equal(meetsThreshold('none', 'low'), false);
    assert.equal(meetsThreshold('low', 'low'), true);
});

test('buildSlackMessage produces valid Block Kit and escapes mrkdwn', () => {
    const msg = buildSlackMessage({
        url: 'https://example.com/a?x=1&y=2',
        importance: 'high',
        changeType: 'price change',
        checkedAt: '2026-07-12T10:00:00.000Z',
        summary: 'Price rose from <$20> to <$25> & plan renamed',
    });
    assert.ok(Array.isArray(msg.blocks));
    assert.equal(msg.blocks[0].type, 'header');
    const serialized = JSON.stringify(msg);
    // Raw angle brackets / ampersand from the summary must be escaped.
    assert.doesNotMatch(serialized, /<\$20>/);
    assert.match(serialized, /&lt;\$20&gt;/);
    assert.match(serialized, /&amp; plan renamed/);
    // The URL link uses Slack's <url|text> syntax and stays intact.
    assert.match(serialized, /example\.com/);
});
