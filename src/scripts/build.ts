import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { glob } from "glob";
import chokidar from "chokidar";
import sharp from "sharp";
import { parsePost } from "./parser.ts";
import { enrichLinkEmbeds } from "./linkEmbed.ts";
import {
  renderIndex,
  renderPost,
  renderTag,
  renderTagsIndex,
  renderCategoriesIndex,
  renderCategory,
  renderTimeline,
  renderSearch,
  renderFeed,
  renderSitemap,
  renderRobots,
  renderSocialCard,
  render404,
  renderAbout,
} from "./renderer.ts";
import { getSiteConfig, ensureDir, writeFile, copyDir, getRelatedPosts } from "../utils/lib.ts";
import type { Post, SearchIndexEntry, SiteConfig } from "./types.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "../..");
const CONTENT_DIR = path.join(ROOT, "content", "posts");
const PUBLIC_DIR = path.join(ROOT, "public");
const OUT_DIR = path.join(ROOT, "dist");
const HLJS_THEME_SRC = path.join(
  ROOT,
  "node_modules",
  "highlight.js",
  "styles",
  "github-dark-dimmed.css",
);

const IS_WATCH = process.argv.includes("--watch") || process.env["TSX_WATCH"] === "1";
const IS_DEV = IS_WATCH || process.env["NODE_ENV"] === "development";

const RASTER_EXT = /\.(png|jpe?g)$/i;
const MAX_IMAGE_WIDTH = 1920;

function collectRasters(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) collectRasters(full, out);
    else if (RASTER_EXT.test(entry.name)) out.push(full);
  }
  return out;
}

async function optimizeImages(): Promise<{ generated: number; pruned: number }> {
  const images = collectRasters(OUT_DIR);
  let generated = 0;
  let next = 0;

  async function worker(): Promise<void> {
    while (next < images.length) {
      const src = images[next++];
      const out = src.replace(RASTER_EXT, ".webp");
      try {
        const origin = path.join(PUBLIC_DIR, path.relative(OUT_DIR, src));
        const originMs = fs.existsSync(origin) ? fs.statSync(origin).mtimeMs : 0;
        if (fs.existsSync(out) && fs.statSync(out).mtimeMs >= originMs) {
          continue;
        }
        const img = sharp(src, { failOn: "none" }).rotate();
        const meta = await img.metadata();
        if (meta.width && meta.width > MAX_IMAGE_WIDTH) {
          img.resize({ width: MAX_IMAGE_WIDTH, withoutEnlargement: true });
        }
        await img.webp({ quality: 80 }).toFile(out);
        generated++;
      } catch (err) {
        console.warn(`  WARNING: Failed to optimize ${path.relative(ROOT, src)}:`, err);
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(8, images.length) }, () => worker()));

  let pruned = 0;
  for (const src of images) {
    const origin = path.join(PUBLIC_DIR, path.relative(OUT_DIR, src));
    const hasWebp = fs.existsSync(src.replace(RASTER_EXT, ".webp"));
    if (hasWebp || !fs.existsSync(origin)) {
      fs.unlinkSync(src);
      pruned++;
    }
  }
  return { generated, pruned };
}

async function renderSocialCards(posts: Post[], config: SiteConfig): Promise<number> {
  const targets = posts.filter((p) => IS_DEV || !p.draft);
  for (const post of targets) {
    const svg = Buffer.from(renderSocialCard(post, config));
    await sharp(svg)
      .png()
      .toFile(path.join(OUT_DIR, "posts", post.slug, "card.png"));
  }
  return targets.length;
}

async function loadPosts(strict: boolean): Promise<Post[]> {
  const mdFiles = await glob("**/*.md", { cwd: CONTENT_DIR, absolute: true });

  const posts: Post[] = [];
  const failures: string[] = [];
  for (const filePath of mdFiles) {
    try {
      const raw = fs.readFileSync(filePath, "utf8");
      const post = parsePost(filePath, raw);
      post.htmlContent = await enrichLinkEmbeds(post.htmlContent);
      posts.push(post);
    } catch (err) {
      console.error(`  Failed to parse ${filePath}:`, err);
      failures.push(path.relative(ROOT, filePath));
    }
  }

  if (failures.length > 0 && strict) {
    throw new Error(`${failures.length} post(s) failed to parse:\n  - ${failures.join("\n  - ")}`);
  }

  return posts.sort((a, b) => b.date.getTime() - a.date.getTime());
}

async function build(): Promise<void> {
  const startMs = Date.now();
  const config = getSiteConfig();
  const posts = await loadPosts(!IS_WATCH);

  console.log(`\nFound ${posts.length} post(s)`);

  ensureDir(OUT_DIR);
  ensureDir(path.join(OUT_DIR, "styles"));
  ensureDir(path.join(OUT_DIR, "posts"));

  copyDir(PUBLIC_DIR, OUT_DIR);
  console.log("  Copied public assets");
  const { generated, pruned } = await optimizeImages();
  console.log(`  WebP: ${generated} generated, ${pruned} original(s) pruned from dist`);
  if (fs.existsSync(HLJS_THEME_SRC)) {
    fs.copyFileSync(HLJS_THEME_SRC, path.join(OUT_DIR, "styles", "hljs.css"));
    console.log("  Copied syntax highlight theme");
  } else {
    console.warn("  WARNING: highlight.js not found, run pnpm install first");
  }

  const needsKatex = posts.some((p) => (IS_DEV || !p.draft) && p.hasMath);
  if (needsKatex) {
    const katexDist = path.join(ROOT, "node_modules", "katex", "dist");
    const katexOut = path.join(OUT_DIR, "styles", "katex");
    ensureDir(katexOut);
    fs.copyFileSync(path.join(katexDist, "katex.min.css"), path.join(katexOut, "katex.min.css"));
    copyDir(path.join(katexDist, "fonts"), path.join(katexOut, "fonts"));
    console.log("  Copied KaTeX styles");
  }

  writeFile(path.join(OUT_DIR, "index.html"), renderIndex(posts, config));
  console.log("  index.html");

  for (const post of posts) {
    if (post.draft && !IS_DEV) {
      console.log(`  Skipped draft: ${post.slug}`);
      continue;
    }
    const postDir = path.join(OUT_DIR, "posts", post.slug);
    writeFile(
      path.join(postDir, "index.html"),
      renderPost(post, config, getRelatedPosts(post, posts)),
    );
    console.log(`  posts/${post.slug}/`);
  }

  const cards = await renderSocialCards(posts, config);
  console.log(`  ${cards} social card(s)`);

  const tagMap = new Map<string, Post[]>();
  for (const post of posts.filter((p) => !p.draft)) {
    for (const tag of post.tags) {
      if (!tagMap.has(tag)) tagMap.set(tag, []);
      tagMap.get(tag)!.push(post);
    }
  }
  for (const [tag, tagPosts] of tagMap) {
    const tagDir = path.join(OUT_DIR, "tags", tag);
    writeFile(path.join(tagDir, "index.html"), renderTag(tag, tagPosts, config));
    console.log(`  tags/${tag}/`);
  }

  writeFile(path.join(OUT_DIR, "tags", "index.html"), renderTagsIndex(tagMap, config));
  console.log("  tags/index.html");

  const categoryMap = new Map<string, Post[]>();
  for (const post of posts.filter((p) => !p.draft)) {
    const cat = post.category;
    if (!categoryMap.has(cat)) categoryMap.set(cat, []);
    categoryMap.get(cat)!.push(post);
  }
  for (const [category, catPosts] of categoryMap) {
    const catDir = path.join(OUT_DIR, "categories", category);
    writeFile(path.join(catDir, "index.html"), renderCategory(category, catPosts, config));
    console.log(`  categories/${category}/`);
  }

  writeFile(
    path.join(OUT_DIR, "categories", "index.html"),
    renderCategoriesIndex(categoryMap, config),
  );
  console.log("  categories/index.html");

  writeFile(path.join(OUT_DIR, "timeline", "index.html"), renderTimeline(posts, config));
  console.log("  timeline/");

  const searchIndex: SearchIndexEntry[] = posts
    .filter((p) => !p.draft)
    .map((p) => ({
      title: p.title,
      excerpt: p.excerpt,
      description: p.description,
      tags: p.tags,
      category: p.category,
      href: p.href,
      dateFormatted: p.dateFormatted,
      readingTime: p.readingTime,
    }));
  writeFile(path.join(OUT_DIR, "search-index.json"), JSON.stringify(searchIndex));
  writeFile(path.join(OUT_DIR, "search", "index.html"), renderSearch(config));
  console.log("  search/ + search-index.json");

  writeFile(
    path.join(OUT_DIR, "feed.xml"),
    renderFeed(
      posts.filter((p) => !p.draft),
      config,
    ),
  );
  console.log("  feed.xml");

  const published = posts.filter((p) => !p.draft);
  writeFile(path.join(OUT_DIR, "sitemap.xml"), renderSitemap(published, config));
  writeFile(path.join(OUT_DIR, "robots.txt"), renderRobots(config));
  console.log("  sitemap.xml + robots.txt");

  writeFile(path.join(OUT_DIR, "about", "index.html"), renderAbout(config));
  console.log("  about/");

  writeFile(path.join(OUT_DIR, "404.html"), render404(config));
  console.log("  404.html");

  console.log(`\nBuilt in ${Date.now() - startMs}ms -> dist/\n`);
}

await build().catch((err) => {
  console.error("\nBuild failed:", err);
  if (!IS_WATCH) process.exit(1);
});

if (IS_WATCH) {
  console.log("Watching for changes...\n");

  const watcher = chokidar.watch(
    [CONTENT_DIR, PUBLIC_DIR, path.join(ROOT, "src/scripts"), path.join(ROOT, "src/utils")],
    {
      ignoreInitial: true,
      awaitWriteFinish: { stabilityThreshold: 80 },
    },
  );

  let running = false;
  let rerun = false;
  const rebuild = async (event: string, fp: string) => {
    console.log(`  ${event}: ${path.relative(ROOT, fp)}`);
    if (running) {
      rerun = true;
      return;
    }
    running = true;
    do {
      rerun = false;
      try {
        await build();
      } catch (err) {
        console.error("\nRebuild failed:", err);
      }
    } while (rerun);
    running = false;
  };

  watcher.on("add", (fp) => rebuild("add", fp));
  watcher.on("change", (fp) => rebuild("change", fp));
  watcher.on("unlink", (fp) => rebuild("unlink", fp));
}
