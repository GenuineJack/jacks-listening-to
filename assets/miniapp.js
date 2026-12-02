import { sdk } from 'https://esm.sh/@farcaster/miniapp-sdk@0.4.0';

const CANONICAL_ORIGIN = 'https://www.jackslisteningto.com';
const canonicalPageUrl = document.querySelector('link[rel="canonical"]')?.href
    || (location.pathname.startsWith('/crate/') ? `${CANONICAL_ORIGIN}/crate/` : `${CANONICAL_ORIGIN}/`);
const isCrate = canonicalPageUrl === `${CANONICAL_ORIGIN}/crate/`;
const shareText = isCrate
    ? 'Dig through every record on Jack’s shelf.'
    : 'A new Spotify playlist every season since Fall 2011.';

function isAllowedExternalUrl(url) {
    return url.protocol === 'https:' && (
        url.hostname === 'open.spotify.com'
        || url.hostname === 'discogs.com'
        || url.hostname.endsWith('.discogs.com')
    );
}

function afterNextPaint() {
    return new Promise(resolve => {
        requestAnimationFrame(() => requestAnimationFrame(resolve));
    });
}

async function initialiseMiniApp() {
    let isMiniApp = false;
    try {
        isMiniApp = await sdk.isInMiniApp();
    } catch (error) {
        return;
    }
    if (!isMiniApp) return;

    document.documentElement.classList.add('is-miniapp');

    const controls = document.createElement('aside');
    controls.className = 'miniapp-actions';
    controls.setAttribute('aria-label', 'Farcaster actions');
    controls.innerHTML = `
        <button class="miniapp-action miniapp-save" type="button">Save</button>
        <button class="miniapp-action miniapp-share" type="button">Share</button>
        <span class="sr-only miniapp-status" role="status" aria-live="polite"></span>
    `;
    document.body.appendChild(controls);

    const saveButton = controls.querySelector('.miniapp-save');
    const shareButton = controls.querySelector('.miniapp-share');
    const status = controls.querySelector('.miniapp-status');

    async function runAction(button, action, successText, errorText) {
        if (button.disabled) return;
        button.disabled = true;
        status.textContent = '';
        try {
            await action();
            status.textContent = successText;
        } catch (error) {
            status.textContent = errorText;
        } finally {
            button.disabled = false;
        }
    }

    saveButton.addEventListener('click', () => {
        void runAction(
            saveButton,
            () => sdk.actions.addMiniApp(),
            'Saved to your Mini Apps.',
            'Couldn’t save. You can try again.',
        );
    });

    shareButton.addEventListener('click', () => {
        void runAction(
            shareButton,
            () => sdk.actions.composeCast({
                text: shareText,
                embeds: [canonicalPageUrl],
            }),
            'Cast composer closed.',
            'Couldn’t open the cast composer. You can try again.',
        );
    });

    /* Existing and dynamically-rendered external links stay inside the host's
       trusted navigation flow. Other target-blank links keep their defaults. */
    document.addEventListener('click', event => {
        if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        const anchor = event.target instanceof Element
            ? event.target.closest('a[target="_blank" i]')
            : null;
        if (!anchor) return;

        let url;
        try {
            url = new URL(anchor.href, location.href);
        } catch (error) {
            return;
        }
        if (!isAllowedExternalUrl(url)) return;

        event.preventDefault();
        sdk.actions.openUrl(url.href).catch(() => {
            status.textContent = 'Couldn’t open that link. You can try again.';
        });
    });

    /* Let the page's own synchronous initialization and the new controls paint
       before dismissing the host splash screen. */
    await afterNextPaint();
    try {
        await sdk.actions.ready();
    } catch (error) {
        /* The ordinary page remains fully usable if the host action fails. */
    }
}

void initialiseMiniApp();
