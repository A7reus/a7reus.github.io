import { describe, expect, it } from "vitest";
import { escapeHtml, extractHeadings, getRelatedPosts, injectHeadingIds } from "../utils/lib.ts";
import type { Post } from "../scripts/types.ts";

describe("escapeHtml", () => {
  it("escapes all five entities", () => {
    expect(escapeHtml(`&<>"'`)).toBe("&amp;&lt;&gt;&quot;&#039;");
  });

  it("leaves plain text untouched", () => {
    expect(escapeHtml("hello world")).toBe("hello world");
  });

  it("escapes mixed content", () => {
    expect(escapeHtml('<a href="x&y">')).toBe("&lt;a href=&quot;x&amp;y&quot;&gt;");
  });
});

describe("extractHeadings", () => {
  it("extracts h2 and h3 with ids", () => {
    const html = "<h2>Hello World</h2><h3>Sub section</h3><h4>ignored</h4>";
    expect(extractHeadings(html)).toEqual([
      { level: 2, text: "Hello World", id: "hello-world" },
      { level: 3, text: "Sub section", id: "sub-section" },
    ]);
  });

  it("strips inner tags before id generation", () => {
    expect(extractHeadings("<h2><code>foo</code> bar</h2>")[0].id).toBe("foo-bar");
  });

  it("normalizes special characters and whitespace", () => {
    expect(extractHeadings("<h2>Hello!  World</h2>")[0].id).toBe("hello-world");
  });

  it("returns empty for no headings", () => {
    expect(extractHeadings("<p>nope</p>")).toEqual([]);
  });
});

describe("injectHeadingIds", () => {
  it("adds id attributes to h2/h3", () => {
    const html = "<h2>Foo Bar</h2><h3>Baz</h3>";
    const out = injectHeadingIds(html);
    expect(out).toContain('<h2 id="foo-bar">');
    expect(out).toContain('<h3 id="baz">');
  });

  it("leaves h1/h4 untouched", () => {
    const html = "<h1>Title</h1><h4>Deep</h4>";
    expect(injectHeadingIds(html)).toBe(html);
  });

  it("preserves existing attributes", () => {
    const html = '<h2 class="x">Hello</h2>';
    expect(injectHeadingIds(html)).toContain('class="x"');
    expect(injectHeadingIds(html)).toContain('id="hello"');
  });
});

function makePost(overrides: Partial<Post> & Pick<Post, "slug">): Post {
  return {
    title: "Post",
    date: new Date("2026-01-01"),
    dateFormatted: "January 1, 2026",
    description: "desc",
    tags: [],
    category: "misc",
    author: "Tester",
    lang: "en",
    draft: false,
    href: `/posts/${overrides.slug}/`,
    htmlContent: "",
    hasMath: false,
    rawContent: "",
    readingTime: 1,
    excerpt: "desc",
    ...overrides,
  };
}

describe("getRelatedPosts", () => {
  it("excludes the post itself and drafts", () => {
    const a = makePost({ slug: "a", category: "cat", tags: ["x"] });
    const draft = makePost({ slug: "draft", category: "cat", tags: ["x"], draft: true });
    const b = makePost({ slug: "b", category: "cat", tags: ["x"] });
    expect(getRelatedPosts(a, [a, b, draft]).map((p) => p.slug)).toEqual(["b"]);
  });

  it("scores category (+3) and tags (+2)", () => {
    const target = makePost({ slug: "target", category: "cat", tags: ["x", "y"] });
    const catOnly = makePost({ slug: "catOnly", category: "cat", tags: [] });
    const tagOnly = makePost({ slug: "tagOnly", category: "other", tags: ["x"] });
    const both = makePost({ slug: "both", category: "cat", tags: ["x"] });
    const none = makePost({ slug: "none", category: "other", tags: ["z"] });
    const result = getRelatedPosts(target, [target, tagOnly, none, catOnly, both]);
    expect(result.map((p) => p.slug)).toEqual(["both", "catOnly", "tagOnly"]);
    expect(result).not.toContainEqual(expect.objectContaining({ slug: "none" }));
  });

  it("filters out score zero", () => {
    const a = makePost({ slug: "a", category: "cat", tags: ["x"] });
    const b = makePost({ slug: "b", category: "other", tags: ["y"] });
    expect(getRelatedPosts(a, [a, b])).toEqual([]);
  });

  it("caps at max and breaks ties by date", () => {
    const target = makePost({ slug: "target", category: "cat", tags: ["x"] });
    const old = makePost({
      slug: "old",
      category: "cat",
      tags: ["x"],
      date: new Date("2026-01-01"),
    });
    const mid = makePost({
      slug: "mid",
      category: "cat",
      tags: ["x"],
      date: new Date("2026-02-01"),
    });
    const recent = makePost({
      slug: "recent",
      category: "cat",
      tags: ["x"],
      date: new Date("2026-03-01"),
    });
    const extra = makePost({
      slug: "extra",
      category: "cat",
      tags: ["x"],
      date: new Date("2026-04-01"),
    });
    // all score 5, sorted by date desc
    expect(
      getRelatedPosts(target, [target, old, mid, recent, extra], 2).map((p) => p.slug),
    ).toEqual(["extra", "recent"]);
  });

  it("returns empty for empty input", () => {
    expect(getRelatedPosts(makePost({ slug: "a" }), [])).toEqual([]);
  });

  it("respects custom max", () => {
    const target = makePost({ slug: "target", category: "cat" });
    const posts = Array.from({ length: 5 }, (_, i) => makePost({ slug: `p${i}`, category: "cat" }));
    expect(getRelatedPosts(target, [target, ...posts], 1)).toHaveLength(1);
  });
});
