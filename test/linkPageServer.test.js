import { describe, it, expect } from 'vitest';
// @ts-ignore no Node types in this project
import { PassThrough } from 'node:stream';
// @ts-ignore no Node types in this project
import { gzipSync } from 'node:zlib';
// @ts-ignore CommonJS module shared with server.js
import linkPage from '../serverlib/linkPage.js';

const { cleanUrl, fetchPage, pageFacts } = linkPage;

/** A stand-in for https.request: answers by address. @param {Object<string, any>} answers */
function web(answers) {
    /** @type {string[]} */
    const asked = [];
    const request = (/** @type {URL} */ url, /** @type {any} */ options, /** @type {Function} */ respond) => {
        asked.push(url.href);
        const answer = answers[url.href] || { status: 404 };
        const response = Object.assign(new PassThrough(), { statusCode: answer.status || 200, headers: { 'content-type': 'text/html; charset=utf-8', ...answer.headers } });
        const sent = Object.assign(new PassThrough(), { end: () => setTimeout(() => { respond(response); response.end(answer.body || ''); }, 0) });
        return sent;
    };
    return { request, asked };
}

describe('which addresses are fetched', () => {
    it('public https pages only', () => {
        expect(cleanUrl('http://example.com/a#b').href).toBe('https://example.com/a');
        ['ftp://example.com', 'https://user:pw@example.com', 'https://example.com:8443', 'https://localhost/x', 'https://127.0.0.1/', 'https://169.254.169.254/latest',
            'https://[::1]/', 'https://2130706433/', 'https://0x7f.1/', 'file:///etc/passwd', 'nonsense', undefined, ['https://a.com']].forEach(bad => expect(cleanUrl(bad), String(bad)).toBe(undefined));
    });
    it('checks every redirect too', async () => {
        const { request, asked } = web({ 'https://a.example/': { status: 302, headers: { location: 'https://169.254.169.254/computeMetadata' } } });
        await expect(fetchPage('https://a.example/', { request })).rejects.toThrow();
        expect(asked).toEqual(['https://a.example/']);
    });
    it('follows a short link, unzips, and stops at the limit', async () => {
        const { request } = web({
            'https://s.example/1': { status: 301, headers: { location: 'http://b.example/page' } },
            'https://b.example/page': { headers: { 'content-encoding': 'gzip' }, body: gzipSync('<title>Hi</title>' + 'x'.repeat(5e6)) }
        });
        const page = await fetchPage('https://s.example/1', { request });
        expect(page.url).toBe('https://b.example/page');
        expect(page.html.startsWith('<title>Hi')).toBe(true);
        expect(page.html.length).toBeLessThan(2e6);
    });
    it('refuses what is not a page, a loop and an error', async () => {
        const { request } = web({
            'https://a.example/pdf': { headers: { 'content-type': 'application/pdf' } },
            'https://a.example/loop': { status: 302, headers: { location: '/loop' } }
        });
        for (const path of ['pdf', 'loop', 'missing']) await expect(fetchPage('https://a.example/' + path, { request })).rejects.toThrow();
    });
});

describe('what a page says about itself', () => {
    it('reads its tags and its data', () => {
        const facts = pageFacts(`<html><head><title>Larger Than Life &amp; more | Site</title>
            <meta content="Larger Than Life &#8211; Aardman" property="og:title"><meta name='description' content='Fun &lt;b&gt;for all&lt;/b&gt;'>
            <meta property=og:image content=/pic.jpg><link rel="canonical" href="https://example.com/ltl">
            <script type="application/ld+json">{"@graph":[{"@type":"WebPage"},{"@type":["Event","ExhibitionEvent"],"name":"Larger Than Life","startDate":"2026-10-14T09:30","endDate":"2027-02-21",
              "location":{"@type":"Place","name":"Lightroom","address":{"addressLocality":"London"}}}]}</script>
            <script type="application/ld+json">{broken</script></head><h1>Larger <em>Than</em> Life</h1>`, 'https://www.example.com/ltl?x=1');
        expect(facts).toMatchObject({ url: 'https://example.com/ltl', title: 'Larger Than Life – Aardman', heading: 'Larger Than Life', description: 'Fun for all', image: 'https://www.example.com/pic.jpg' });
        expect(facts.things).toEqual([{ types: ['Event', 'ExhibitionEvent'], name: 'Larger Than Life', start: '2026-10-14', end: '2027-02-21', venue: 'Lightroom', town: 'London', genres: [] }]);
    });
    it('does not believe an address on another site, or just the home page', () => {
        ['https://evil.example/ltl', 'https://example.com/', 'javascript:alert(1)'].forEach(href =>
            expect(pageFacts(`<link rel=canonical href="${href}">`, 'https://example.com/ltl').url).toBe('https://example.com/ltl'));
        expect(pageFacts('<meta property="og:image" content="javascript:alert(1)">', 'https://example.com/').image).toBe(undefined);
    });
    it('is quick on hostile pages', () => {
        const started = Date.now();
        ['<meta '.repeat(2e5), '<title>' + '<'.repeat(1e6), '<script type="application/ld+json">'.repeat(3e4), '<link ' + 'a="'.repeat(4e5), '<h1>'.repeat(3e5), '<title '.repeat(2e5), '<script '.repeat(1.8e5), '<meta ' + 'a'.repeat(1.4e6), ('<meta ' + 'a'.repeat(3900) + '>').repeat(380), '<script></'.repeat(1.5e5), '<!--'.repeat(3e5), `<meta property="og:title" content="${'&amp;<'.repeat(2e5)}">`]
            .forEach(html => pageFacts(html, 'https://example.com/'));
        expect(Date.now() - started).toBeLessThan(3000);
    });
});
