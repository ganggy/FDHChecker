import crypto from 'crypto';
import fsSync, { promises as fs } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { VaultKnowledgeBase, tokenizeThai, type VaultMatch } from './vaultKnowledge.js';

export type LlmWikiCategory =
  | 'claims'
  | 'rules'
  | 'errors'
  | 'operations'
  | 'data'
  | 'programming'
  | 'terminology'
  | 'learning'
  | 'general';

export type WikiPageMeta = {
  id: string;
  relativePath: string;
  title: string;
  category: string;
  summary: string;
  tags: string[];
  sources: string[];
  updatedAt: string | null;
  links: string[];
};

export type WikiPageDetail = WikiPageMeta & {
  content: string;
  raw: string;
};

export type WikiIndexResult = {
  root: string;
  totalPages: number;
  categories: string[];
  pages: WikiPageMeta[];
};

export type WikiLogResult = {
  entries: string[];
  raw: string;
};

export type WikiQueryOptions = {
  limit?: number;
  includeLegacy?: boolean;
  category?: string;
  rootOverride?: string;
};

export type WikiQueryResult = {
  matches: VaultMatch[];
};

export type WikiIngestInput = {
  title: string;
  category?: string;
  summary?: string;
  content: string;
  sources?: string[];
  tags?: string[];
  links?: string[];
  actor?: string;
  stableId?: string;
  rootOverride?: string;
};

export type WikiIngestResult = {
  id: string;
  relativePath: string;
  title: string;
  category: string;
  summary: string;
  updatedAt: string;
  updated: boolean;
};

export type WikiLintIssueCode =
  | 'BROKEN_LINK'
  | 'ORPHAN_PAGE'
  | 'MISSING_FRONTMATTER'
  | 'MISSING_SUMMARY'
  | 'DUPLICATE_ID'
  | 'DUPLICATE_TITLE'
  | 'STALE_PAGE';

export type WikiLintIssue = {
  severity: 'error' | 'warning';
  code: WikiLintIssueCode;
  page: string;
  message: string;
};

export type WikiLintResult = {
  healthy: boolean;
  totalPages: number;
  issues: WikiLintIssue[];
};

const moduleDirectory = path.dirname(fileURLToPath(import.meta.url));

const ALLOWED_CATEGORIES = new Set<string>([
  'claims',
  'rules',
  'errors',
  'operations',
  'data',
  'programming',
  'terminology',
  'learning',
  'general',
]);

const IGNORED_WIKI_DIRS = new Set(['_revisions', '.git', '.obsidian', 'node_modules']);
const STALE_THRESHOLD_MS = 90 * 24 * 60 * 60 * 1000;

const wikiVaultCache = new Map<string, VaultKnowledgeBase>();
const legacyVaultCache = new Map<string, VaultKnowledgeBase>();

const resolveProjectRoot = (): string => {
  const candidates = [
    path.resolve(moduleDirectory, '..'),
    path.resolve(moduleDirectory, '..', '..', '..'),
    process.cwd(),
  ];

  for (const candidate of candidates) {
    if (fsSync.existsSync(path.join(candidate, 'knowlage', 'llm-wiki'))) {
      return candidate;
    }
  }
  for (const candidate of candidates) {
    if (fsSync.existsSync(path.join(candidate, 'knowlage'))) {
      return candidate;
    }
  }
  return process.cwd();
};

export const getLlmWikiRoot = (rootOverride?: string): string => {
  if (rootOverride?.trim()) return path.resolve(rootOverride.trim());
  const configured = process.env.LLM_WIKI_PATH?.trim();
  if (configured) return path.resolve(configured);
  return path.join(resolveProjectRoot(), 'knowlage', 'llm-wiki');
};

export const invalidateWikiSearchCache = (rootOverride?: string): void => {
  if (rootOverride) {
    const wikiDir = path.join(getLlmWikiRoot(rootOverride), 'wiki');
    wikiVaultCache.delete(wikiDir);
    return;
  }
  wikiVaultCache.clear();
};

const safeSlug = (value: string, fallback = 'page'): string => (
  String(value || '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^a-z0-9ก-๙_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 100) || fallback
);

const normalizeText = (value: string): string => (
  String(value || '')
    .normalize('NFC')
    .toLocaleLowerCase('th-TH')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
);

const atomicWrite = async (target: string, content: string): Promise<void> => {
  await fs.mkdir(path.dirname(target), { recursive: true });
  const tempPath = `${target}.${process.pid}.${Date.now()}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  await fs.writeFile(tempPath, content, 'utf8');
  await fs.rename(tempPath, target);
};

const stripQuotes = (value: string): string => {
  const trimmed = value.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"'))
    || (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    if (trimmed.startsWith('"')) {
      try {
        return String(JSON.parse(trimmed));
      } catch {
        return trimmed.slice(1, -1);
      }
    }
    return trimmed.slice(1, -1);
  }
  return trimmed;
};

const parseInlineArray = (raw: string): string[] => {
  const trimmed = raw.trim();
  if (!trimmed.startsWith('[') || !trimmed.endsWith(']')) {
    return trimmed ? [stripQuotes(trimmed)] : [];
  }
  try {
    const parsed = JSON.parse(trimmed) as unknown;
    if (Array.isArray(parsed)) {
      return parsed.map((item) => String(item).trim()).filter(Boolean);
    }
  } catch {
    // Fallback for unquoted YAML inline list: [a, b, c]
  }
  const inner = trimmed.slice(1, -1).trim();
  if (!inner) return [];
  return inner
    .split(',')
    .map((item) => stripQuotes(item))
    .map((item) => item.trim())
    .filter(Boolean);
};

type ParsedFrontmatter = {
  hasFrontmatter: boolean;
  data: Record<string, string | string[]>;
  body: string;
};

export const parseFrontmatter = (raw: string): ParsedFrontmatter => {
  const normalized = raw.replace(/\r\n/g, '\n');
  const match = normalized.match(/^---\n([\s\S]*?)\n---(?:\n|$)/);
  if (!match) {
    return { hasFrontmatter: false, data: {}, body: normalized };
  }
  const frontmatterBlock = match[1];
  const body = normalized.slice(match[0].length);
  const data: Record<string, string | string[]> = {};
  const lines = frontmatterBlock.split('\n');

  let activeListKey: string | null = null;
  for (const line of lines) {
    if (!line.trim() || line.trim().startsWith('#')) continue;

    const listItem = line.match(/^\s+-\s+(.*)$/);
    if (listItem && activeListKey) {
      const existing = Array.isArray(data[activeListKey]) ? (data[activeListKey] as string[]) : [];
      const itemValue = stripQuotes(listItem[1]).trim();
      if (itemValue) existing.push(itemValue);
      data[activeListKey] = existing;
      continue;
    }

    const kv = line.match(/^([A-Za-z0-9_-]+)\s*:\s*(.*)$/);
    if (!kv) {
      activeListKey = null;
      continue;
    }
    const key = kv[1].trim();
    const rawValue = kv[2].trim();
    if (!rawValue) {
      activeListKey = key;
      data[key] = [];
    } else if (rawValue.startsWith('[') && rawValue.endsWith(']')) {
      activeListKey = null;
      data[key] = parseInlineArray(rawValue);
    } else {
      activeListKey = null;
      data[key] = stripQuotes(rawValue);
    }
  }

  return { hasFrontmatter: true, data, body };
};

const stripMarkdownCode = (markdown: string): string => (
  markdown
    .replace(/\r\n/g, '\n')
    .replace(/^(`{3,}|~{3,})[^\n]*\n[\s\S]*?^\1[ \t]*$/gm, '')
    .replace(/`+[^`\r\n]+`+/g, '')
);

export const extractWikiLinks = (markdown: string): string[] => {
  const sanitized = stripMarkdownCode(markdown);
  const links: string[] = [];
  const seen = new Set<string>();
  const regex = /\[\[([^\]|#\r\n]+)(?:#[^\]|\r\n]+)?(?:\|[^\]\r\n]+)?\]\]/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(sanitized)) !== null) {
    const target = match[1].trim().replace(/\\/g, '/');
    if (target && !seen.has(target)) {
      seen.add(target);
      links.push(target);
    }
  }
  return links;
};

const getStringField = (data: Record<string, string | string[]>, ...keys: string[]): string => {
  for (const key of keys) {
    const value = data[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return '';
};

const getArrayField = (data: Record<string, string | string[]>, ...keys: string[]): string[] => {
  for (const key of keys) {
    const value = data[key];
    if (Array.isArray(value)) return value.map((item) => item.trim()).filter(Boolean);
    if (typeof value === 'string' && value.trim()) return parseInlineArray(value);
  }
  return [];
};

const deriveHeadingTitle = (body: string, fallback: string): string => {
  const heading = body.match(/^#\s+(.+)$/m);
  return heading ? heading[1].trim() : fallback;
};

const deriveSummary = (body: string): string => {
  const lines = body.replace(/\r\n/g, '\n').split('\n');
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (trimmed.startsWith('#') || trimmed.startsWith('---') || trimmed.startsWith('```')) continue;
    const cleaned = trimmed.replace(/^[-*+]\s+/, '').replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, '$2').replace(/\[\[([^\]]+)\]\]/g, '$1');
    if (cleaned.length >= 4) return cleaned.slice(0, 180);
  }
  return '';
};

const walkWikiMarkdownFiles = async (wikiDir: string): Promise<string[]> => {
  const results: string[] = [];
  const visit = async (dir: string) => {
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name.startsWith('.') || IGNORED_WIKI_DIRS.has(entry.name)) continue;
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        await visit(fullPath);
      } else if (entry.isFile() && entry.name.toLowerCase().endsWith('.md')) {
        results.push(fullPath);
      }
    }
  };
  await visit(wikiDir);
  return results.sort();
};

const buildPageRecord = (
  root: string,
  fullPath: string,
  raw: string,
  mtimeIso: string | null,
): { detail: WikiPageDetail; hasFrontmatter: boolean; explicitSummary: string } => {
  const relFromRoot = path.relative(root, fullPath).split(path.sep).join('/');
  const relUnderWiki = relFromRoot.startsWith('wiki/') ? relFromRoot.slice('wiki/'.length) : relFromRoot;
  const segments = relUnderWiki.split('/');
  const inferredCategory = segments.length > 1 ? segments[0] : 'general';
  const basenameNoExt = path.basename(fullPath, '.md');

  const parsed = parseFrontmatter(raw);
  const id = getStringField(parsed.data, 'id') || basenameNoExt;
  const title = getStringField(parsed.data, 'title') || deriveHeadingTitle(parsed.body, basenameNoExt);
  const category = getStringField(parsed.data, 'category') || inferredCategory;
  const explicitSummary = getStringField(parsed.data, 'summary');
  const summary = explicitSummary || deriveSummary(parsed.body);
  const tags = getArrayField(parsed.data, 'tags');
  const sources = getArrayField(parsed.data, 'sources', 'source');
  const updatedAt = getStringField(parsed.data, 'updated_at', 'updatedAt') || mtimeIso;
  const links = extractWikiLinks(parsed.body);

  const detail: WikiPageDetail = {
    id,
    relativePath: relFromRoot,
    title,
    category,
    summary,
    tags,
    sources,
    updatedAt,
    links,
    content: parsed.body.trim(),
    raw,
  };
  return { detail, hasFrontmatter: parsed.hasFrontmatter, explicitSummary };
};

export const readWikiIndex = async (rootOverride?: string): Promise<WikiIndexResult> => {
  const root = getLlmWikiRoot(rootOverride);
  const wikiDir = path.join(root, 'wiki');
  const files = await walkWikiMarkdownFiles(wikiDir);
  const pages: WikiPageMeta[] = [];

  for (const file of files) {
    const [raw, stat] = await Promise.all([
      fs.readFile(file, 'utf8'),
      fs.stat(file).catch(() => null),
    ]);
    const { detail } = buildPageRecord(root, file, raw, stat ? stat.mtime.toISOString() : null);
    pages.push({
      id: detail.id,
      relativePath: detail.relativePath,
      title: detail.title,
      category: detail.category,
      summary: detail.summary,
      tags: detail.tags,
      sources: detail.sources,
      updatedAt: detail.updatedAt,
      links: detail.links,
    });
  }

  pages.sort((a, b) => (
    a.category.localeCompare(b.category, 'en')
    || a.title.localeCompare(b.title, 'th')
  ));

  const categories = Array.from(new Set(pages.map((p) => p.category))).sort((a, b) => a.localeCompare(b, 'en'));
  return {
    root,
    totalPages: pages.length,
    categories,
    pages,
  };
};

const resolveSafeWikiFilePath = (root: string, relativePath: string): { fullPath: string; normalizedRelative: string } => {
  const wikiDir = path.resolve(root, 'wiki');
  const rawInput = String(relativePath || '').trim();
  if (!rawInput || rawInput.includes('\0')) {
    throw new Error('Invalid wiki page path');
  }

  const slashNormalized = rawInput.replace(/\\/g, '/');
  if (slashNormalized.startsWith('/') || /^[a-zA-Z]:/.test(slashNormalized)) {
    throw new Error('Invalid wiki page path');
  }
  const parts = slashNormalized.split('/');
  if (parts.some((part) => part === '..' || part === '.')) {
    throw new Error('Invalid wiki page path');
  }

  const stripped = slashNormalized.startsWith('wiki/') ? slashNormalized.slice('wiki/'.length) : slashNormalized;
  if (!stripped) {
    throw new Error('Invalid wiki page path');
  }
  const withExtension = path.extname(stripped) ? stripped : `${stripped}.md`;
  const candidate = path.resolve(wikiDir, withExtension);
  const rel = path.relative(wikiDir, candidate);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel) || !candidate.toLowerCase().endsWith('.md')) {
    throw new Error('Invalid wiki page path');
  }
  const normalizedRelative = `wiki/${rel.split(path.sep).join('/')}`;
  return { fullPath: candidate, normalizedRelative };
};

export const readWikiPage = async (relativePath: string, rootOverride?: string): Promise<WikiPageDetail> => {
  const root = getLlmWikiRoot(rootOverride);
  const { fullPath } = resolveSafeWikiFilePath(root, relativePath);
  const [raw, stat] = await Promise.all([
    fs.readFile(fullPath, 'utf8'),
    fs.stat(fullPath).catch(() => null),
  ]);
  const { detail } = buildPageRecord(root, fullPath, raw, stat ? stat.mtime.toISOString() : null);
  return detail;
};

export const readWikiLog = async (limit = 50, rootOverride?: string): Promise<WikiLogResult> => {
  const root = getLlmWikiRoot(rootOverride);
  const logPath = path.join(root, 'log.md');
  const raw = await fs.readFile(logPath, 'utf8').catch(() => '');
  if (!raw.trim()) return { entries: [], raw: '' };

  const boundedLimit = Math.max(1, Math.min(200, Math.floor(Number(limit) || 50)));
  const normalized = raw.replace(/\r\n/g, '\n');
  const blocks: string[] = [];
  let current: string[] = [];

  for (const line of normalized.split('\n')) {
    if (/^##\s+\[/.test(line)) {
      if (current.length) blocks.push(current.join('\n').trim());
      current = [line];
    } else if (current.length) {
      current.push(line);
    }
  }
  if (current.length) blocks.push(current.join('\n').trim());

  const parsedEntries = blocks.length > 0
    ? blocks
    : normalized.split('\n').map((line) => line.trim()).filter((line) => line && !line.startsWith('#'));

  return {
    entries: parsedEntries.slice(-boundedLimit).reverse(),
    raw: normalized,
  };
};

export const rebuildWikiIndexFile = async (rootOverride?: string): Promise<WikiIndexResult> => {
  const index = await readWikiIndex(rootOverride);
  const grouped = new Map<string, WikiPageMeta[]>();
  for (const page of index.pages) {
    const list = grouped.get(page.category) || [];
    list.push(page);
    grouped.set(page.category, list);
  }

  const lines: string[] = [
    '# FDH Checker LLM Wiki Index',
    '',
    `> Updated: ${new Date().toISOString()} | Total pages: ${index.totalPages}`,
    '',
  ];

  for (const category of index.categories) {
    const categoryPages = grouped.get(category) || [];
    lines.push(`## ${category} (${categoryPages.length})`);
    lines.push('');
    for (const page of categoryPages) {
      const linkTarget = page.relativePath.replace(/^wiki\//, '').replace(/\.md$/i, '');
      const summarySuffix = page.summary ? ` — ${page.summary}` : '';
      lines.push(`- [[${linkTarget}|${page.title}]]${summarySuffix}`);
    }
    lines.push('');
  }

  await atomicWrite(path.join(index.root, 'index.md'), lines.join('\n'));
  return index;
};

export const ingestWikiPage = async (input: WikiIngestInput): Promise<WikiIngestResult> => {
  const root = getLlmWikiRoot(input.rootOverride);
  const title = String(input.title || '').trim().slice(0, 160);
  const content = String(input.content || '').trim().slice(0, 50_000);
  if (!title || !content) {
    throw new Error('title และ content ของ Wiki ห้ามว่าง');
  }

  const requestedCategory = safeSlug(String(input.category || 'general'), 'general');
  const category = ALLOWED_CATEGORIES.has(requestedCategory) ? requestedCategory : 'general';
  const fallbackId = crypto.createHash('sha1').update(title).digest('hex').slice(0, 12);
  const id = safeSlug(input.stableId || title, fallbackId);

  const relativePath = `wiki/${category}/${id}.md`;
  const { fullPath } = resolveSafeWikiFilePath(root, relativePath);

  const existing = await fs.readFile(fullPath, 'utf8').catch(() => '');
  const now = new Date();
  const updatedAt = now.toISOString();
  if (existing) {
    const revisionId = updatedAt.replace(/[:.]/g, '-');
    const revisionPath = path.join(root, '_revisions', category, id, `${revisionId}.md`);
    await atomicWrite(revisionPath, existing);
  }

  const tags = Array.from(new Set(
    (Array.isArray(input.tags) ? input.tags : [])
      .map((tag) => safeSlug(String(tag), ''))
      .filter(Boolean),
  )).slice(0, 20);

  const sources = Array.from(new Set(
    (Array.isArray(input.sources) ? input.sources : [])
      .map((source) => String(source || '').trim().slice(0, 240))
      .filter(Boolean),
  )).slice(0, 20);

  const links = Array.from(new Set(
    (Array.isArray(input.links) ? input.links : [])
      .map((link) => String(link || '').trim().replace(/^\[\[|\]\]$/g, ''))
      .filter(Boolean),
  )).slice(0, 30);

  const actor = String(input.actor || 'system').trim().slice(0, 128) || 'system';
  const summary = String(input.summary || '').trim().slice(0, 240) || deriveSummary(content) || title;

  let body = content;
  if (!/^#\s+/m.test(body)) {
    body = `# ${title}\n\n${body}`;
  }
  const existingLinks = new Set(extractWikiLinks(body));
  const missingLinks = links.filter((link) => !existingLinks.has(link));
  if (missingLinks.length > 0) {
    body = `${body.trimEnd()}\n\n## เอกสารที่เกี่ยวข้อง\n\n${missingLinks.map((link) => `- [[${link}]]`).join('\n')}`;
  }

  const markdown = [
    '---',
    `id: ${JSON.stringify(id)}`,
    `title: ${JSON.stringify(title)}`,
    `category: ${JSON.stringify(category)}`,
    `summary: ${JSON.stringify(summary)}`,
    `tags: ${JSON.stringify(tags)}`,
    `sources: ${JSON.stringify(sources)}`,
    `updated_at: ${JSON.stringify(updatedAt)}`,
    `updated_by: ${JSON.stringify(actor)}`,
    '---',
    '',
    body.trimEnd(),
    '',
  ].join('\n');

  await atomicWrite(fullPath, markdown);
  await rebuildWikiIndexFile(root);

  const dateStamp = updatedAt.slice(0, 10);
  const actionLabel = existing ? 'update' : 'create';
  const logPath = path.join(root, 'log.md');
  const existingLog = await fs.readFile(logPath, 'utf8').catch(() => '');
  const logHeader = existingLog.trim() ? '' : '# FDH Checker LLM Wiki Log\n\n';
  const logEntry = [
    `## [${dateStamp}] ingest | ${actionLabel}: ${title} (\`${relativePath}\`)`,
    `- actor: ${actor}`,
    `- category: ${category}`,
    summary ? `- summary: ${summary}` : '',
    '',
  ].filter((line, idx, arr) => line !== '' || idx === arr.length - 1).join('\n');
  await fs.mkdir(path.dirname(logPath), { recursive: true });
  await fs.appendFile(logPath, `${logHeader}${logEntry}\n`, 'utf8');

  invalidateWikiSearchCache(root);

  return {
    id,
    relativePath,
    title,
    category,
    summary,
    updatedAt,
    updated: Boolean(existing),
  };
};

const getCachedVault = (cache: Map<string, VaultKnowledgeBase>, dir: string): VaultKnowledgeBase => {
  let instance = cache.get(dir);
  if (!instance) {
    instance = new VaultKnowledgeBase(
      dir,
      Number(process.env.VAULT_CACHE_MS) || 5 * 60_000,
      Number(process.env.VAULT_MAX_FILE_BYTES) || 2_500_000,
    );
    cache.set(dir, instance);
  }
  return instance;
};

const scoreWikiIndexPages = (
  pages: WikiPageMeta[],
  question: string,
  categoryFilter?: string,
): Array<{ page: WikiPageMeta; score: number }> => {
  const normalizedQuery = normalizeText(question);
  const queryTokens = tokenizeThai(normalizedQuery);
  if (!normalizedQuery && !queryTokens.length) return [];

  const scored: Array<{ page: WikiPageMeta; score: number }> = [];
  for (const page of pages) {
    if (categoryFilter && page.category !== categoryFilter) continue;
    const titleNorm = normalizeText(page.title);
    const summaryNorm = normalizeText(page.summary);
    const tagsNorm = page.tags.map(normalizeText);
    const idNorm = normalizeText(page.id);

    let score = 0;
    if (normalizedQuery.length >= 3) {
      if (titleNorm.includes(normalizedQuery)) score += 16;
      if (summaryNorm.includes(normalizedQuery)) score += 10;
      if (idNorm.includes(normalizedQuery)) score += 8;
    }

    for (const token of queryTokens) {
      if (titleNorm.includes(token)) score += 4.5;
      if (summaryNorm.includes(token)) score += 3;
      if (tagsNorm.some((tag) => tag.includes(token))) score += 3.5;
      if (idNorm.includes(token)) score += 2.5;
    }

    if (score >= 3) {
      scored.push({ page, score: score + 6 }); // Priority boost for curated LLM Wiki index hits
    }
  }

  return scored.sort((a, b) => b.score - a.score);
};

export const queryWiki = async (question: string, options: WikiQueryOptions = {}): Promise<WikiQueryResult> => {
  const trimmedQuestion = String(question || '').trim();
  if (!trimmedQuestion) return { matches: [] };

  const limit = Math.max(1, Math.min(20, Math.floor(Number(options.limit) || 5)));
  const includeLegacy = options.includeLegacy !== false;
  const root = getLlmWikiRoot(options.rootOverride);
  const wikiDir = path.join(root, 'wiki');

  const collected: VaultMatch[] = [];

  // 1. Index-first scoring on LLM Wiki metadata
  const index = await readWikiIndex(root);
  const indexHits = scoreWikiIndexPages(index.pages, trimmedQuestion, options.category).slice(0, limit * 2);
  for (const hit of indexHits) {
    try {
      const page = await readWikiPage(hit.page.relativePath, root);
      collected.push({
        source: page.relativePath,
        heading: page.title,
        content: page.content.slice(0, 2_400),
        score: hit.score,
        sparseScore: hit.score,
      });
    } catch {
      // Ignore transient file read errors
    }
  }

  // 2. Hybrid Thai/dense VaultKnowledgeBase search across knowlage/llm-wiki/wiki/
  if (fsSync.existsSync(wikiDir)) {
    try {
      const wikiKb = getCachedVault(wikiVaultCache, wikiDir);
      const wikiMatches = await wikiKb.search(trimmedQuestion, limit * 2);
      for (const match of wikiMatches) {
        const normalizedSource = match.source.replace(/\\/g, '/');
        const prefixed = normalizedSource.startsWith('wiki/') ? normalizedSource : `wiki/${normalizedSource}`;
        if (options.category && !prefixed.startsWith(`wiki/${options.category}/`)) continue;
        collected.push({
          ...match,
          source: prefixed,
          score: match.score + 4, // Slight priority over legacy vault chunks
        });
      }
    } catch {
      // Proceed with index matches / legacy fallback
    }
  }

  // 3. Legacy fallback to knowlage/ksp-vault and knowlage/vault
  if (includeLegacy) {
    const projectRoot = resolveProjectRoot();
    const legacyRoots = Array.from(new Set([
      process.env.KSP_VAULT_PATH?.trim() ? path.resolve(process.env.KSP_VAULT_PATH.trim()) : path.join(projectRoot, 'knowlage', 'ksp-vault'),
      process.env.VAULT_PATH?.trim() ? path.resolve(process.env.VAULT_PATH.trim()) : path.join(projectRoot, 'knowlage', 'vault'),
    ]));

    for (const legacyDir of legacyRoots) {
      if (legacyDir === root || legacyDir === wikiDir) continue;
      if (!fsSync.existsSync(legacyDir)) continue;
      try {
        const legacyKb = getCachedVault(legacyVaultCache, legacyDir);
        const legacyMatches = await legacyKb.search(trimmedQuestion, limit);
        for (const match of legacyMatches) {
          collected.push({
            ...match,
            source: match.source.replace(/\\/g, '/'),
          });
        }
      } catch {
        // Ignore unavailable legacy vault roots
      }
    }
  }

  // Deduplicate by (source, heading), keeping highest score
  const bestByKey = new Map<string, VaultMatch>();
  for (const match of collected) {
    const key = `${match.source}\u0000${normalizeText(match.heading)}`;
    const existing = bestByKey.get(key);
    if (!existing || match.score > existing.score) {
      bestByKey.set(key, match);
    }
  }

  const matches = Array.from(bestByKey.values())
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);

  return { matches };
};

export const lintWiki = async (rootOverride?: string): Promise<WikiLintResult> => {
  const root = getLlmWikiRoot(rootOverride);
  const wikiDir = path.join(root, 'wiki');
  const files = await walkWikiMarkdownFiles(wikiDir);
  const issues: WikiLintIssue[] = [];

  type LoadedPage = {
    detail: WikiPageDetail;
    hasFrontmatter: boolean;
    explicitSummary: string;
    mtimeMs: number;
  };

  const loaded: LoadedPage[] = [];
  for (const file of files) {
    const [raw, stat] = await Promise.all([
      fs.readFile(file, 'utf8'),
      fs.stat(file).catch(() => null),
    ]);
    const mtimeMs = stat ? stat.mtimeMs : Date.now();
    const record = buildPageRecord(root, file, raw, stat ? stat.mtime.toISOString() : null);
    loaded.push({ ...record, mtimeMs });
  }

  // Build resolution lookup sets for Obsidian [[wikilinks]]
  const targetToPage = new Map<string, string>();
  const registerTarget = (key: string, relativePath: string) => {
    const norm = key.trim().toLowerCase().replace(/\\/g, '/');
    if (norm && !targetToPage.has(norm)) targetToPage.set(norm, relativePath);
  };

  const idOccurrences = new Map<string, string[]>();
  const titleOccurrences = new Map<string, string[]>();

  for (const item of loaded) {
    const { detail } = item;
    const relNoWiki = detail.relativePath.replace(/^wiki\//i, '');
    const relNoExt = relNoWiki.replace(/\.md$/i, '');
    const fullNoExt = detail.relativePath.replace(/\.md$/i, '');
    const basenameNoExt = path.basename(detail.relativePath, '.md');

    registerTarget(detail.relativePath, detail.relativePath);
    registerTarget(fullNoExt, detail.relativePath);
    registerTarget(relNoWiki, detail.relativePath);
    registerTarget(relNoExt, detail.relativePath);
    registerTarget(basenameNoExt, detail.relativePath);
    registerTarget(detail.id, detail.relativePath);
    registerTarget(detail.title, detail.relativePath);

    const idKey = detail.id.toLowerCase();
    idOccurrences.set(idKey, [...(idOccurrences.get(idKey) || []), detail.relativePath]);

    const titleKey = normalizeText(detail.title);
    if (titleKey) {
      titleOccurrences.set(titleKey, [...(titleOccurrences.get(titleKey) || []), detail.relativePath]);
    }
  }

  const incomingLinks = new Map<string, number>();
  for (const item of loaded) {
    incomingLinks.set(item.detail.relativePath, 0);
  }

  const nowMs = Date.now();

  for (const item of loaded) {
    const { detail, hasFrontmatter, explicitSummary, mtimeMs } = item;

    if (!hasFrontmatter) {
      issues.push({
        severity: 'error',
        code: 'MISSING_FRONTMATTER',
        page: detail.relativePath,
        message: 'ไม่พบ YAML frontmatter (--- ... ---) ที่ส่วนหัวของหน้า',
      });
    }

    if (!explicitSummary) {
      issues.push({
        severity: 'error',
        code: 'MISSING_SUMMARY',
        page: detail.relativePath,
        message: 'ไม่พบฟิลด์ summary ใน frontmatter',
      });
    }

    for (const link of detail.links) {
      const normalizedLink = link.trim().toLowerCase().replace(/\\/g, '/');
      const resolved = targetToPage.get(normalizedLink)
        || targetToPage.get(normalizedLink.replace(/\.md$/i, ''))
        || targetToPage.get(normalizedLink.replace(/^wiki\//i, '').replace(/\.md$/i, ''));

      if (!resolved) {
        issues.push({
          severity: 'error',
          code: 'BROKEN_LINK',
          page: detail.relativePath,
          message: `ลิงก์ [[${link}]] ไม่พบหน้าปลายทางใน wiki`,
        });
      } else if (resolved !== detail.relativePath) {
        incomingLinks.set(resolved, (incomingLinks.get(resolved) || 0) + 1);
      }
    }

    const updatedMs = detail.updatedAt ? Date.parse(detail.updatedAt) : Number.NaN;
    const effectiveMs = Number.isFinite(updatedMs) ? updatedMs : mtimeMs;
    if (nowMs - effectiveMs > STALE_THRESHOLD_MS) {
      issues.push({
        severity: 'warning',
        code: 'STALE_PAGE',
        page: detail.relativePath,
        message: `หน้านี้ไม่ได้อัปเดตเกิน 90 วัน (ล่าสุด ${new Date(effectiveMs).toISOString().slice(0, 10)})`,
      });
    }
  }

  for (const [idKey, pagesWithId] of idOccurrences.entries()) {
    if (pagesWithId.length > 1) {
      for (const pagePath of pagesWithId) {
        issues.push({
          severity: 'error',
          code: 'DUPLICATE_ID',
          page: pagePath,
          message: `พบ id ซ้ำ "${idKey}" ในหลายหน้า (${pagesWithId.join(', ')})`,
        });
      }
    }
  }

  for (const [, pagesWithTitle] of titleOccurrences.entries()) {
    if (pagesWithTitle.length > 1) {
      for (const pagePath of pagesWithTitle) {
        issues.push({
          severity: 'error',
          code: 'DUPLICATE_TITLE',
          page: pagePath,
          message: `พบหัวข้อซ้ำในหลายหน้า (${pagesWithTitle.join(', ')})`,
        });
      }
    }
  }

  if (loaded.length > 1) {
    for (const item of loaded) {
      const count = incomingLinks.get(item.detail.relativePath) || 0;
      if (count === 0) {
        issues.push({
          severity: 'warning',
          code: 'ORPHAN_PAGE',
          page: item.detail.relativePath,
          message: 'ไม่มีหน้าอื่นเชื่อมโยง [[wikilink]] มายังหน้านี้ (Orphan page)',
        });
      }
    }
  }

  const healthy = !issues.some((issue) => issue.severity === 'error');
  return {
    healthy,
    totalPages: loaded.length,
    issues,
  };
};
