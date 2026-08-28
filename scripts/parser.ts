import path from "node:path";
import matter from "gray-matter";
import { Marked } from "marked";
import { markedHighlight } from "marked-highlight";
import hljs from "highlight.js";
import type { Post, PostFrontmatter } from "./types.ts";
import katex from "katex";

const marked = new Marked(
  markedHighlight({
    emptyLangClass: "hljs",
    langPrefix: "hljs language-",
    highlight(code, lang) {
      const language = hljs.getLanguage(lang) ? lang : "plaintext";
      return hljs.highlight(code, { language }).value;
    },
  }),
  { gfm: true, breaks: false },
);

const CJK_CHAR = /[\u3040-\u30ff\u31f0-\u31ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/g;

export function estimateReadingTime(text: string): number {
  const WORDS_PER_MINUTE = 200;
  const CJK_CHARS_PER_MINUTE = 500;
  const cjkChars = text.match(CJK_CHAR)?.length ?? 0;
  const words = text.replace(CJK_CHAR, " ").trim().split(/\s+/).filter(Boolean).length;
  const minutes = words / WORDS_PER_MINUTE + cjkChars / CJK_CHARS_PER_MINUTE;
  return Math.max(1, Math.ceil(minutes));
}

export function extractExcerpt(markdown: string, maxLength = 200): string {
  const plain = markdown
    .replace(/```[\s\S]*?```/g, "")
    .replace(/`[^`]+`/g, "")
    .replace(/!\[.*?\]\(.*?\)/g, "")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/#{1,6}\s/g, "")
    .replace(/[*_~]/g, "")
    .replace(/\n+/g, " ")
    .trim();

  if (plain.length <= maxLength) return plain;
  return plain.slice(0, maxLength).replace(/\s\w+$/, "") + "...";
}

export function formatDate(date: Date): string {
  return date.toLocaleDateString("en-US", {
    year: "numeric",
    month: "long",
    day: "numeric",
  });
}

export function slugify(filename: string): string {
  return path.basename(filename, ".md");
}

export function renderMath(html: string): string {
  const codeBlocks: string[] = [];

  html = html.replace(/<(pre|code)[^>]*>[\s\S]*?<\/\1>/g, (match) => {
    codeBlocks.push(match);
    return `\x00CODE${codeBlocks.length - 1}\x00`;
  });

  html = html.replace(/\$\$([^$]+)\$\$/gs, (_, math) => {
    try {
      return katex.renderToString(math.trim(), {
        displayMode: true,
        throwOnError: false,
      });
    } catch {
      return _;
    }
  });

  html = html.replace(/\$([^$\n]+)\$/g, (_, math) => {
    try {
      return katex.renderToString(math.trim(), {
        displayMode: false,
        throwOnError: false,
      });
    } catch {
      return _;
    }
  });

  // oxlint-disable-next-line no-control-regex
  html = html.replace(/\x00CODE(\d+)\x00/g, (_, i) => codeBlocks[Number(i)]);

  return html;
}

const RASTER_SRC = /(<img\b[^>]*\bsrc=")(\/[^"]+?)\.(png|jpe?g)(")/gi;

export function swapRasterToWebp(html: string): string {
  const blocks: string[] = [];
  const masked = html.replace(/<pre>[\s\S]*?<\/pre>/gi, (m) => {
    blocks.push(m);
    return `\uE000IMGCODE${blocks.length - 1}\uE000`;
  });
  const swapped = masked.replace(
    RASTER_SRC,
    (_match, lead: string, pathNoExt: string, _ext: string, quote: string) =>
      `${lead}${pathNoExt}.webp${quote}`,
  );
  return swapped.replace(/\uE000IMGCODE(\d+)\uE000/g, (_, i) => blocks[Number(i)]);
}

export function parsePost(filePath: string, fileContent: string): Post {
  const { data, content: rawContent } = matter(fileContent);
  const fm = data as Partial<PostFrontmatter>;

  const slug = slugify(filePath);
  const date = fm.date ? new Date(fm.date) : new Date(NaN);
  if (Number.isNaN(date.getTime())) {
    throw new Error(`frontmatter 'date' is required and must be a valid date string`);
  }
  const htmlContent = swapRasterToWebp(renderMath(marked.parse(rawContent) as string));

  return {
    title: fm.title ?? "Untitled",
    date,
    dateFormatted: formatDate(date),
    description: fm.description ?? extractExcerpt(rawContent, 160),
    tags: fm.tags ?? [],
    category: fm.category ?? "uncategorized",
    author: fm.author ?? "Anonymous",
    lang: fm.lang?.trim().toLowerCase() || "en",
    draft: fm.draft ?? false,
    slug,
    href: `/posts/${slug}/`,
    htmlContent,
    hasMath: htmlContent.includes('class="katex"'),
    rawContent,
    readingTime: estimateReadingTime(rawContent),
    excerpt: extractExcerpt(rawContent, 200),
  };
}
