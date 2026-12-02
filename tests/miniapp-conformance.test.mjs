import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const read = path => readFileSync(new URL(path, new URL('../', import.meta.url)), 'utf8');
const origin = 'https://jackslisteningto.com';
const splashUrl = `${origin}/assets/farcaster/splash.png`;

function metaJson(html, name) {
    const escapedName = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const match = html.match(new RegExp(`<meta\\s+name=["']${escapedName}["']\\s+content=(["'])(.*?)\\1\\s*>`, 's'));
    assert.ok(match, `Missing ${name} meta tag`);
    return JSON.parse(match[2]);
}

function pngInfo(relativePath) {
    const path = new URL(relativePath, new URL('../', import.meta.url));
    const bytes = readFileSync(path);
    assert.ok(bytes.length > 33, `${relativePath}: not a PNG`);
    assert.equal(bytes.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', `${relativePath}: bad PNG signature`);
    assert.equal(bytes.subarray(12, 16).toString('ascii'), 'IHDR', `${relativePath}: missing IHDR`);
    return {
        width: bytes.readUInt32BE(16),
        height: bytes.readUInt32BE(20),
        bitDepth: bytes[24],
        colorType: bytes[25],
        size: statSync(path).size,
    };
}

const pages = [
    {
        path: 'index.html',
        image: 'embed-seasons.png',
        title: 'Listen now',
        url: `${origin}/`,
    },
    {
        path: 'crate/index.html',
        image: 'embed-crate.png',
        title: 'Dig through the crate',
        url: `${origin}/crate/`,
    },
];

for (const page of pages) {
    test(`${page.path}: Mini App and legacy embed metadata`, () => {
        const html = read(page.path);
        assert.match(html, /<meta name="viewport" content="[^"]*viewport-fit=cover[^"]*">/);

        for (const [tagName, actionType] of [['fc:miniapp', 'launch_miniapp'], ['fc:frame', 'launch_frame']]) {
            const embed = metaJson(html, tagName);
            assert.equal(embed.version, '1');
            assert.equal(embed.imageUrl, `${origin}/assets/farcaster/${page.image}`);
            assert.equal(embed.button.title, page.title);
            assert.deepEqual(embed.button.action, {
                type: actionType,
                url: page.url,
                name: 'Jack’s Listening To',
                splashImageUrl: splashUrl,
                splashBackgroundColor: '#14100c',
            });
        }
    });

    test(`${page.path}: pinned SDK module loads after page initialization`, () => {
        const html = read(page.path);
        assert.match(html, /<\/script>\s*<script type="module" src="\/assets\/miniapp\.js"><\/script>\s*<\/body>/);
        assert.equal((html.match(/\/assets\/miniapp\.js/g) || []).length, 1);
    });
}

test('manifest: complete discovery metadata with signed apex ownership', () => {
    const manifest = JSON.parse(read('.well-known/farcaster.json'));
    const association = manifest.accountAssociation;
    assert.ok(association.header.length > 20);
    assert.ok(association.signature.length > 20);
    assert.ok(!Object.values(association).includes('PENDING_FARCASTER_SIGNATURE'));
    assert.deepEqual(JSON.parse(Buffer.from(association.payload, 'base64url').toString('utf8')), {
        domain: 'jackslisteningto.com',
    });
    assert.equal('frame' in manifest, false);
    assert.equal('frames' in manifest, false);
    assert.deepEqual(manifest.miniapp, {
        version: '1',
        name: 'Jack’s Listening To',
        homeUrl: `${origin}/`,
        iconUrl: `${origin}/assets/farcaster/icon.png`,
        splashImageUrl: splashUrl,
        splashBackgroundColor: '#14100c',
        subtitle: 'Seasonal playlists and vinyl',
        description: 'A new Spotify playlist every season since Fall 2011, plus every record on Jack’s shelf.',
        screenshotUrls: [
            `${origin}/assets/farcaster/screenshot-seasons.png`,
            `${origin}/assets/farcaster/screenshot-crate.png`,
        ],
        primaryCategory: 'music',
        tags: ['music', 'spotify', 'playlists', 'vinyl'],
        heroImageUrl: `${origin}/og-image.jpg`,
        tagline: 'Every season since Fall 2011',
        ogTitle: 'Jack’s Listening To',
        ogDescription: 'Seasonal playlists since Fall 2011 and the record collection.',
        ogImageUrl: `${origin}/assets/farcaster/og.png`,
    });
    assert.ok(manifest.miniapp.name.length <= 32);
    assert.ok(manifest.miniapp.subtitle.length <= 30);
    assert.ok(manifest.miniapp.description.length <= 170);
    assert.ok(manifest.miniapp.tagline.length <= 30);
    assert.ok(manifest.miniapp.ogTitle.length <= 30);
    assert.ok(manifest.miniapp.ogDescription.length <= 100);
});

test('PNG assets: exact dimensions, 8-bit RGB, no alpha, share-size budget', () => {
    const expected = {
        'assets/farcaster/icon.png': [1024, 1024],
        'assets/farcaster/splash.png': [200, 200],
        'assets/farcaster/embed-seasons.png': [1200, 800],
        'assets/farcaster/embed-crate.png': [1200, 800],
        'assets/farcaster/og.png': [1200, 630],
        'assets/farcaster/screenshot-seasons.png': [1284, 2778],
        'assets/farcaster/screenshot-crate.png': [1284, 2778],
    };
    for (const [path, [width, height]] of Object.entries(expected)) {
        const info = pngInfo(path);
        assert.equal(info.width, width, `${path}: width`);
        assert.equal(info.height, height, `${path}: height`);
        assert.equal(info.bitDepth, 8, `${path}: bit depth`);
        assert.equal(info.colorType, 2, `${path}: expected truecolor RGB without alpha`);
        assert.ok(info.size < 10_000_000, `${path}: exceeds Farcaster image budget`);
    }
});

test('SDK integration: guarded UI, click-only actions, allow-listed delegated navigation', () => {
    const source = read('assets/miniapp.js');
    assert.ok(source.includes("https://esm.sh/@farcaster/miniapp-sdk@0.4.0"));
    assert.ok(source.includes('await sdk.isInMiniApp()'));
    assert.ok(source.includes('if (!isMiniApp) return;'));
    assert.ok(source.includes("document.documentElement.classList.add('is-miniapp')"));
    assert.ok(source.indexOf('await sdk.isInMiniApp()') < source.indexOf("classList.add('is-miniapp')"));
    assert.ok(source.includes("saveButton.addEventListener('click'"));
    assert.ok(source.includes("shareButton.addEventListener('click'"));
    assert.ok(source.indexOf("saveButton.addEventListener('click'") < source.indexOf('sdk.actions.addMiniApp()'));
    assert.ok(source.indexOf("shareButton.addEventListener('click'") < source.indexOf('sdk.actions.composeCast({'));
    assert.ok(source.includes('embeds: [canonicalPageUrl]'));
    assert.ok(source.includes("document.addEventListener('click'"));
    assert.ok(source.includes("url.hostname === 'open.spotify.com'"));
    assert.ok(source.includes("url.hostname === 'discogs.com'"));
    assert.ok(source.includes("url.hostname.endsWith('.discogs.com')"));
    assert.ok(source.includes('sdk.actions.openUrl(url.href).catch('));
    assert.ok(source.indexOf('await afterNextPaint()') < source.indexOf('await sdk.actions.ready()'));
});

test('Mini App controls are hidden on the ordinary web and use safe 44px targets', () => {
    const css = read('assets/lounge.css');
    assert.ok(css.includes('.miniapp-actions { display: none; }'));
    assert.ok(css.includes('.is-miniapp .miniapp-actions'));
    assert.ok(css.includes('min-height: 44px;'));
    assert.ok(css.includes('env(safe-area-inset-bottom, 0px)'));
    assert.ok(css.includes('.is-miniapp body { padding-bottom:'));
});

test('Vercel serves the discovery manifest as JSON with a five-minute public cache', () => {
    const config = JSON.parse(read('vercel.json'));
    const rule = config.headers.find(item => item.source === '/.well-known/farcaster.json');
    assert.ok(rule);
    const headers = Object.fromEntries(rule.headers.map(item => [item.key, item.value]));
    assert.equal(headers['Content-Type'], 'application/json');
    assert.equal(headers['Cache-Control'], 'public, max-age=300');
});
