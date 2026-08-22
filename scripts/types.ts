export type PostFrontmatter = {
  title: string;
  date: string;
  description?: string;
  tags?: string[];
  category?: string;
  author?: string;
  lang?: string;
  draft?: boolean;
};

export type Post = {
  title: string;
  date: Date;
  dateFormatted: string;
  description: string;
  tags: string[];
  category: string;
  author: string;
  lang: string;
  draft: boolean;

  slug: string;
  href: string;
  htmlContent: string;
  hasMath: boolean;
  rawContent: string;
  readingTime: number;
  excerpt: string;
};

export type GiscusConfig = {
  repo: string;
  repoId: string;
  category: string;
  categoryId: string;
};

export type SiteConfig = {
  title: string;
  description: string;
  author: string;
  baseUrl: string;
  siteUrl: string;
  year: number;
  socials: {
    github?: string;
    linkedin?: string;
    email?: string;
  };
  comments?: GiscusConfig;
};

export type SearchIndexEntry = {
  title: string;
  excerpt: string;
  description: string;
  tags: string[];
  category: string;
  href: string;
  dateFormatted: string;
  readingTime: number;
};
