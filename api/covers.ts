import type { IncomingMessage, ServerResponse } from "node:http";
import { coverFor } from "./_spotify-cover.js";

/*
 * Cover art for the archive grid.
 *
 * The public playlist page carries fresher art than oEmbed. Both are public,
 * so the page asks here and this asks Spotify without browser CORS limits.
 * Responses are briefly browser-cached and longer edge-cached.
 *
 *   GET /api/covers?ids=<id>,<id>,...   →   { covers: { <id>: <image url> } }
 *
 * Any playlist that fails to resolve is simply left out; the page falls back
 * to a plain tile for it.
 */

const ID_RE = /^[A-Za-z0-9]{22}$/;
const MAX_IDS = 120;
const CONCURRENCY = 8;

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  res.setHeader("Content-Type", "application/json; charset=utf-8");

  if (req.method !== "GET") {
    res.statusCode = 405;
    res.setHeader("Allow", "GET");
    res.end(JSON.stringify({ error: "Method not allowed" }));
    return;
  }

  const query = new URL(req.url ?? "/", "http://localhost").searchParams.get("ids") ?? "";
  const ids = [...new Set(query.split(",").map((id) => id.trim()).filter((id) => ID_RE.test(id)))].slice(0, MAX_IDS);

  if (!ids.length) {
    res.statusCode = 400;
    res.setHeader("Cache-Control", "no-store");
    res.end(JSON.stringify({ error: "Pass ?ids= with one or more Spotify playlist IDs" }));
    return;
  }

  const covers: Record<string, string> = {};
  let next = 0;
  async function worker(): Promise<void> {
    while (next < ids.length) {
      const id = ids[next++];
      const url = await coverFor(id);
      if (url) covers[id] = url;
    }
  }
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, ids.length) }, worker));

  const complete = Object.keys(covers).length === ids.length;
  res.statusCode = 200;
  /* Partial responses revalidate sooner so a Spotify hiccup can heal itself. */
  res.setHeader(
    "Cache-Control",
    complete
      ? "public, max-age=300, s-maxage=3600, stale-while-revalidate=300"
      : "public, max-age=60, s-maxage=300",
  );
  res.end(JSON.stringify({ covers }));
}
