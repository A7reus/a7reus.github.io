import { describe, expect, it } from "vitest";
import {
  estimateReadingTime,
  extractExcerpt,
  formatDate,
  parsePost,
  renderMath,
  slugify,
  swapRasterToWebp,
} from "../scripts/parser.ts";

describe("estimateReadingTime", () => {
  it("returns 1 for empty and short text", () => {
    expect(estimateReadingTime("")).toBe(1);
    expect(estimateReadingTime("hello world")).toBe(1);
  });

  it("scales with word count at 200 wpm", () => {
    expect(estimateReadingTime(Array(400).fill("word").join(" "))).toBe(2);
    expect(estimateReadingTime(Array(401).fill("word").join(" "))).toBe(3);
  });

  it("counts CJK characters at 500 cpm", () => {
    const cjk = "あ".repeat(500);
    expect(estimateReadingTime(cjk)).toBe(1);
    expect(estimateReadingTime("あ".repeat(1000))).toBe(2);
  });

  it("mixes latin words and CJK correctly", () => {
    const text = `${"word ".repeat(200)}${"あ".repeat(250)}`;
    // 1 min from latin + 0.5 from CJK -> ceil 2
    expect(estimateReadingTime(text)).toBe(2);
  });
});

describe("extractExcerpt", () => {
  it("strips markdown syntax", () => {
    expect(extractExcerpt("# Hi\n**bold** and `code` and [link](http://x)")).toBe(
      "Hi bold and  and link",
    );
  });

  it("strips images and code blocks", () => {
    expect(extractExcerpt("![alt](/img.png) hello\n```js\ncode\n```\nworld")).toBe("hello world");
  });

  it("truncates and avoids cutting words", () => {
    const long = "word ".repeat(100);
    const out = extractExcerpt(long, 20);
    expect(out.length).toBeLessThanOrEqual(23); // 20 + "..."
    expect(out.endsWith("...")).toBe(true);
    expect(out).not.toMatch(/\s\w+\.\.\.$/);
  });

  it("returns short text as-is", () => {
    expect(extractExcerpt("short", 200)).toBe("short");
  });
});

describe("formatDate", () => {
  it("formats in en-US long style", () => {
    expect(formatDate(new Date("2026-01-15T00:00:00Z"))).toMatch(/January 15, 2026/);
  });
});

describe("slugify", () => {
  it("strips directory and .md extension", () => {
    expect(slugify("/a/b/my-post.md")).toBe("my-post");
    expect(slugify("content/posts/hello.md")).toBe("hello");
  });
});

describe("renderMath", () => {
  it("renders inline and display math", () => {
    expect(renderMath("a $x^2$ b")).toContain('class="katex"');
    expect(renderMath("$$x^2$$")).toContain("katex-display");
  });

  it("leaves dollar signs inside code blocks untouched", () => {
    const html = "<pre><code>$not math$</code></pre>";
    expect(renderMath(html)).toBe(html);
  });

  it("is a no-op without math", () => {
    expect(renderMath("<p>hello</p>")).toBe("<p>hello</p>");
  });
});

describe("swapRasterToWebp", () => {
  it("rewrites raster src to webp", () => {
    expect(swapRasterToWebp('<img src="/a/b.png" alt="x">')).toContain('src="/a/b.webp"');
    expect(swapRasterToWebp('<img src="/x/photo.JPG">')).toContain("photo.webp");
    expect(swapRasterToWebp('<img src="/x/y.jpeg">')).toContain("y.webp");
  });

  it("leaves svg/webp/external untouched", () => {
    expect(swapRasterToWebp('<img src="/a.svg">')).toContain(".svg");
    expect(swapRasterToWebp('<img src="/x.webp">')).toContain(".webp");
    expect(swapRasterToWebp('<img src="https://cdn/x.png">')).not.toContain(".webp");
  });

  it("does not rewrite inside pre blocks", () => {
    const html = '<pre><img src="/a.png"></pre><p><img src="/b.png"></p>';
    const out = swapRasterToWebp(html);
    expect(out).toContain('src="/a.png"');
    expect(out).toContain('src="/b.webp"');
  });
});

describe("parsePost", () => {
  const base = `---
title: "My Post"
date: "2026-08-20"
description: "desc"
category: "Life"
tags: ["a", "b"]
author: "Tester"
lang: "ja"
---
Hello **world**`;

  it("parses frontmatter and derives fields", () => {
    const post = parsePost("content/posts/hello.md", base);
    expect(post.slug).toBe("hello");
    expect(post.href).toBe("/posts/hello/");
    expect(post.title).toBe("My Post");
    expect(post.lang).toBe("ja");
    expect(post.author).toBe("Tester");
    expect(post.draft).toBe(false);
    expect(post.readingTime).toBeGreaterThanOrEqual(1);
  });

  it("applies defaults for optional fields", () => {
    const minimal = `---
title: "T"
date: "2026-01-01"
---
Hi`;
    const post = parsePost("content/posts/min.md", minimal);
    expect(post.category).toBe("uncategorized");
    expect(post.tags).toEqual([]);
    expect(post.author).toBe("Anonymous");
    expect(post.lang).toBe("en");
    expect(post.description.length).toBeGreaterThan(0);
  });

  it("throws on missing or invalid date", () => {
    expect(() => parsePost("x.md", `---\ntitle: T\n---\nHi`)).toThrow(/date.*required/i);
    expect(() => parsePost("x.md", `---\ntitle: T\ndate: not-a-date\n---\nHi`)).toThrow(/date/);
  });

  it("detects hasMath and swaps raster images", () => {
    const md = `---
title: T
date: "2026-01-01"
---
Inline $x$ and <img src="/a.png">`;
    const post = parsePost("content/posts/math.md", md);
    expect(post.hasMath).toBe(true);
    expect(post.htmlContent).toContain("/a.webp");
    expect(post.htmlContent).toContain('class="katex"');
  });
});
