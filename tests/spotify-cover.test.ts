import assert from "node:assert/strict";
import test from "node:test";
import { coverFor, extractPlaylistOgImage } from "../api/_spotify-cover";

const ID = "1MWYo2ohgTteRAA8cbbqsU";
const COVER = "https://image-cdn-fa.spotifycdn.com/image/ab67706c0000da84fresh";
const PLAYLIST_URL = `https://open.spotify.com/playlist/${ID}`;

function htmlResponse(html: string, status = 200): Response {
  return new Response(html, { status });
}

function oembedResponse(thumbnailUrl: unknown, status = 200): Response {
  return Response.json({ thumbnail_url: thumbnailUrl }, { status });
}

test("extracts a double-quoted og:image with property before content", () => {
  const html = `<html><head><meta property="og:image" content="${COVER}" /></head></html>`;
  assert.equal(extractPlaylistOgImage(html), COVER);
});

test("extracts a single-quoted og:image with content before property and decodes entities", () => {
  const html = `<meta content='https://image-cdn-ak.spotifycdn.com/image/abc?width=300&amp;height=300&#x26;v=1' name='og:image'>`;
  assert.equal(
    extractPlaylistOgImage(html),
    "https://image-cdn-ak.spotifycdn.com/image/abc?width=300&height=300&v=1",
  );
});

test("accepts Spotify image hosts and numeric HTML entities", () => {
  const html = `<meta property="og:image" content="https:&#47;&#47;spotifycdn.com&#47;image&#47;abc">`;
  assert.equal(extractPlaylistOgImage(html), "https://spotifycdn.com/image/abc");
  assert.equal(
    extractPlaylistOgImage(`<meta property="og:image" content="https://i.scdn.co/image/abc">`),
    "https://i.scdn.co/image/abc",
  );
});

test("ignores unrelated, insecure, malformed, and lookalike-host images", () => {
  const html = `
    <meta property="twitter:image" content="${COVER}">
    <meta property="og:image" content="http://image-cdn-fa.spotifycdn.com/image/http">
    <meta property="og:image" content="https://spotifycdn.com.evil.example/image/lookalike">
    <meta property="og:image" content="not a URL">
    <meta property="og:image" content="https://i.scdn.co.evil.example/image/lookalike">
    <meta property="og:image" content="${COVER}">
  `;
  assert.equal(extractPlaylistOgImage(html), COVER);
});

test("returns null when public HTML has no usable cover", () => {
  assert.equal(extractPlaylistOgImage("<html><head><title>No art</title></head></html>"), null);
  assert.equal(extractPlaylistOgImage(""), null);
});

test("uses public HTML first and never calls oEmbed when it succeeds", async () => {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(input), init });
    return htmlResponse(`<meta content="${COVER}" property="og:image">`);
  }) as typeof fetch;

  assert.equal(await coverFor(ID, fetchImpl), COVER);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, PLAYLIST_URL);
  assert.equal(new Headers(calls[0].init?.headers).get("user-agent"), "Mozilla/5.0");
  assert.ok(calls[0].init?.signal instanceof AbortSignal);
});

test("falls back to oEmbed when the public response is not OK", async () => {
  const calls: string[] = [];
  const fallback = "https://i.scdn.co/image/fallback";
  const fetchImpl = (async (input: string | URL | Request) => {
    const url = String(input);
    calls.push(url);
    return calls.length === 1 ? htmlResponse("blocked", 403) : oembedResponse(fallback);
  }) as typeof fetch;

  assert.equal(await coverFor(ID, fetchImpl), fallback);
  assert.deepEqual(calls, [
    PLAYLIST_URL,
    `https://open.spotify.com/oembed?url=${encodeURIComponent(PLAYLIST_URL)}`,
  ]);
});

test("falls back to oEmbed when public HTML has no valid image", async () => {
  const fallback = "https://image-cdn-ak.spotifycdn.com/image/fallback";
  const fetchImpl = (async (input: string | URL | Request) =>
    String(input) === PLAYLIST_URL
      ? htmlResponse('<meta property="og:image" content="https://evil.example/image">')
      : oembedResponse(fallback)) as typeof fetch;

  assert.equal(await coverFor(ID, fetchImpl), fallback);
});

test("falls back when the public request or HTML read fails", async () => {
  const fallback = "https://image-cdn-fa.spotifycdn.com/image/fallback";
  const fetchImpl = (async () => {
    throw new Error("public page unavailable");
  }) as typeof fetch;
  // The first call fails; a stateful mock then supplies the fallback response.
  let calls = 0;
  const statefulFetch = (async () => {
    calls += 1;
    if (calls === 1) throw new Error("public page unavailable");
    return oembedResponse(fallback);
  }) as typeof fetch;

  assert.equal(await coverFor(ID, statefulFetch), fallback);
  assert.equal(calls, 2);
  assert.equal(await coverFor(ID, fetchImpl), null);
});

test("returns null for oEmbed HTTP errors, invalid JSON, and unsafe URLs", async () => {
  for (const fallbackResponse of [
    oembedResponse(COVER, 503),
    new Response("not json"),
    oembedResponse("http://image-cdn-fa.spotifycdn.com/image/insecure"),
    oembedResponse("https://images.example.com/image/off-platform"),
    oembedResponse("https://spotifycdn.com.evil.example/image/lookalike"),
    oembedResponse("https://i.scdn.co.evil.example/image/lookalike"),
    oembedResponse(null),
  ]) {
    let calls = 0;
    const fetchImpl = (async () => {
      calls += 1;
      return calls === 1 ? htmlResponse("no cover") : fallbackResponse.clone();
    }) as typeof fetch;
    assert.equal(await coverFor(ID, fetchImpl), null);
  }
});

test("aborts a stalled public request after 5 seconds and still uses oEmbed", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let publicSignal: AbortSignal | null = null;
  let calls = 0;
  const fetchImpl = (async (_input: string | URL | Request, init?: RequestInit) => {
    calls += 1;
    if (calls === 2) return oembedResponse(COVER);
    publicSignal = init?.signal as AbortSignal;
    return new Promise<Response>((_resolve, reject) => {
      publicSignal!.addEventListener("abort", () => reject(publicSignal!.reason), { once: true });
    });
  }) as typeof fetch;

  const pending = coverFor(ID, fetchImpl);
  t.mock.timers.tick(5000);
  assert.equal(await pending, COVER);
  assert.equal(publicSignal!.aborted, true);
  assert.equal(calls, 2);
});

test("times out both upstream requests independently and returns null", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const signals: AbortSignal[] = [];
  const fetchImpl = (async (_input: string | URL | Request, init?: RequestInit) => {
    const signal = init?.signal as AbortSignal;
    signals.push(signal);
    return new Promise<Response>((_resolve, reject) => {
      signal.addEventListener("abort", () => reject(signal.reason), { once: true });
    });
  }) as typeof fetch;

  const pending = coverFor(ID, fetchImpl);
  t.mock.timers.tick(5000);
  await new Promise((resolve) => setImmediate(resolve));
  t.mock.timers.tick(5000);
  assert.equal(await pending, null);
  assert.equal(signals.length, 2);
  assert.ok(signals.every((signal) => signal.aborted));
});
