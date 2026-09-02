import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { escapeHtml } from "../utils/lib.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "../..");
const CACHE_PATH = path.join(ROOT, ".cache", "link-embeds.json");

export type EmbedData = {
  url: string;
  title: string;
  description: string;
  image: string;
  domain: string;
};

type Cache = Record<string, EmbedData & { fetchedAt: string }>;

function loadCache(): Cache {
  try {
    return JSON.parse(fs.readFileSync(CACHE_PATH, "utf8")) as Cache;
  } catch {
    return {};
  }
}

function saveCache(cache: Cache): void {
  fs.mkdirSync(path.dirname(CACHE_PATH), { recursive: true });
  fs.writeFileSync(CACHE_PATH, JSON.stringify(cache, null, 2));
}

function attr(html: string, prop: string): string | null {
  const re = new RegExp(
    `<meta[^>]+(?:property|name)=["']${prop}["'][^>]*content=["']([^"']+)["']|` +
      `<meta[^>]+content=["']([^"']+)["'][^>]*?(?:property|name)=["']${prop}["']`,
    "i",
  );
  const m = html.match(re);
  return m ? (m[1] ?? m[2] ?? null) : null;
}

function decodeEntities(s: string): string {
  return s
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#0*39;/g, "'")
    .replace(/&#x27;/gi, "'");
}

function parseOG(html: string, url: string): EmbedData | null {
  const title =
    decodeEntities(attr(html, "og:title") ?? "") ||
    decodeEntities(html.match(/<title[^>]*>([^<]+)<\/title>/i)?.[1]?.trim() ?? "");
  if (!title) return null;

  const description = decodeEntities(
    attr(html, "og:description") ?? attr(html, "description") ?? "",
  ).slice(0, 200);

  let image = attr(html, "og:image") ?? "";
  if (image) {
    try {
      image = new URL(image, url).href;
    } catch {
      image = "";
    }
  }

  let domain = "";
  try {
    domain = new URL(url).hostname.replace(/^www\./, "");
  } catch {
    domain = url;
  }

  return { url, title, description, image, domain };
}

async function fetchEmbed(url: string): Promise<EmbedData | null> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 6000);
  try {
    const res = await fetch(url, {
      signal: ctrl.signal,
      headers: {
        "user-agent": "a7reus-SSG/1.0 (+https://a7reus.github.io)",
        accept: "text/html",
      },
      redirect: "follow",
    });
    if (!res.ok) return null;
    const ct = res.headers.get("content-type") ?? "";
    if (!ct.includes("text/html")) return null;
    const html = await res.text();
    return parseOG(html, url);
  } catch {
    return null;
  } finally {
    clearTimeout(t);
  }
}

export async function enrichLinkEmbeds(html: string): Promise<string> {
  const re = /<p><a href="(https?:\/\/[^"]+)">https?:\/\/[^<]+<\/a><\/p>/g;
  const urls = [...new Set([...html.matchAll(re)].map((m) => m[1]))];
  if (urls.length === 0) return html;

  const cache = loadCache();
  const map = new Map<string, EmbedData | null>();

  await Promise.all(
    urls.map(async (url) => {
      if (cache[url]) {
        map.set(url, cache[url]);
        return;
      }
      const data = await fetchEmbed(url);
      if (data) {
        cache[url] = { ...data, fetchedAt: new Date().toISOString() };
      }
      map.set(url, data);
    }),
  );

  // save only if we fetched something new
  saveCache(cache);

  return html.replace(re, (full, url: string) => {
    const data = map.get(url);
    if (!data) return full;

    const title = escapeHtml(data.title);
    const desc = data.description
      ? `<p class="link-embed-desc">${escapeHtml(data.description)}</p>`
      : "";
    const img = data.image
      ? `<div class="link-embed-image"><img src="${escapeHtml(data.image)}" alt="" loading="lazy" referrerpolicy="no-referrer" /></div>`
      : "";

    return `<a class="link-embed" href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">
  <div class="link-embed-body">
    <div class="link-embed-title">${title}</div>
    ${desc}
    <div class="link-embed-domain">${escapeHtml(data.domain)}</div>
  </div>
  ${img}
</a>`;
  });
}
