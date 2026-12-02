const PLAYLIST_URL = "https://open.spotify.com/playlist/";
const OEMBED_URL = "https://open.spotify.com/oembed?url=";
const UPSTREAM_TIMEOUT_MS = 5000;
// Spotify serves its metadata page to this browser UA; full Web Player UAs
// can instead receive the application shell, which has no og:image tag.
const BROWSER_USER_AGENT = "Mozilla/5.0";

type FetchImpl = typeof fetch;

function decodeHtmlEntities(value: string): string {
  const named: Record<string, string> = {
    amp: "&",
    apos: "'",
    gt: ">",
    lt: "<",
    quot: '"',
  };

  return value.replace(/&(?:#(\d+)|#x([\da-f]+)|([a-z]+));/gi, (entity, decimal, hex, name: string) => {
    if (name) return named[name.toLowerCase()] ?? entity;
    const codePoint = Number.parseInt(decimal ?? hex, decimal ? 10 : 16);
    try {
      return String.fromCodePoint(codePoint);
    } catch {
      return entity;
    }
  });
}

function validSpotifyCdnUrl(value: string): string | null {
  try {
    const url = new URL(decodeHtmlEntities(value).trim());
    const hostname = url.hostname.toLowerCase();
    const spotifyImageHost =
      hostname === "spotifycdn.com" ||
      hostname.endsWith(".spotifycdn.com") ||
      hostname === "scdn.co" ||
      hostname.endsWith(".scdn.co");
    if (url.protocol !== "https:" || !spotifyImageHost) {
      return null;
    }
    return url.href;
  } catch {
    return null;
  }
}

/** Extract a playlist's canonical cover without executing or embedding the page. */
export function extractPlaylistOgImage(html: string): string | null {
  for (const tag of html.matchAll(/<meta\b[^>]*>/gi)) {
    const attributes: Record<string, string> = {};
    const attributePattern = /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
    for (const match of tag[0].matchAll(attributePattern)) {
      const name = match[1].toLowerCase();
      if (name === "meta") continue;
      attributes[name] = match[2] ?? match[3] ?? match[4] ?? "";
    }

    if ((attributes.property ?? attributes.name)?.toLowerCase() !== "og:image") continue;
    if (!attributes.content) continue;
    const url = validSpotifyCdnUrl(attributes.content);
    if (url) return url;
  }
  return null;
}

async function fetchWithTimeout(
  fetchImpl: FetchImpl,
  url: string,
  init: RequestInit = {},
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS);
  try {
    return await fetchImpl(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

/** Resolve fresh public-page art first, retaining oEmbed as a compatibility fallback. */
export async function coverFor(id: string, fetchImpl: FetchImpl = fetch): Promise<string | null> {
  const playlistUrl = `${PLAYLIST_URL}${id}`;
  try {
    const response = await fetchWithTimeout(fetchImpl, playlistUrl, {
      headers: {
        Accept: "text/html,application/xhtml+xml",
        "User-Agent": BROWSER_USER_AGENT,
      },
    });
    if (response.ok) {
      const cover = extractPlaylistOgImage(await response.text());
      if (cover) return cover;
    }
  } catch {
    // oEmbed remains useful when Spotify blocks or changes the public page.
  }

  try {
    const response = await fetchWithTimeout(
      fetchImpl,
      `${OEMBED_URL}${encodeURIComponent(playlistUrl)}`,
    );
    if (!response.ok) return null;
    const data = (await response.json()) as { thumbnail_url?: unknown };
    if (typeof data.thumbnail_url !== "string") return null;
    const url = data.thumbnail_url.trim();
    if (!url) return null;
    return validSpotifyCdnUrl(url);
  } catch {
    return null;
  }
}
