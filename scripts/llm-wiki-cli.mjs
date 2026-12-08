#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, '..');

const CATEGORY_META = {
  claims: { order: 1, label: 'Claims & Coverage (สิทธิ ช่องทางเบิก และชุดข้อมูล)' },
  rules: { order: 2, label: 'Business Rules & Screening (กฎธุรกิจและเกณฑ์คัดกรอง)' },
  errors: { order: 3, label: 'Error Catalogs (รหัสข้อผิดพลาดและการแก้ไข)' },
  operations: { order: 4, label: 'Operations & Governance (ขั้นตอนปฏิบัติงานและธรรมาภิบาล)' },
  general: { order: 5, label: 'General Knowledge (ความรู้ทั่วไป)' },
};

const REQUIRED_FIELDS = ['id', 'title', 'category', 'summary', 'tags', 'sources', 'updated_at'];

function getWikiRoot() {
  if (process.env.LLM_WIKI_PATH) {
    return path.resolve(process.env.LLM_WIKI_PATH);
  }
  return path.join(projectRoot, 'knowlage', 'llm-wiki');
}

function toPosix(p) {
  return p.split(path.sep).join('/');
}

function walkMarkdownFiles(dir, baseDir = dir, results = []) {
  if (!fs.existsSync(dir)) return results;
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.name.startsWith('.') || entry.name === '_revisions') continue;
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkMarkdownFiles(fullPath, baseDir, results);
    } else if (entry.isFile() && entry.name.toLowerCase().endsWith('.md')) {
      const relativePath = toPosix(path.relative(baseDir, fullPath));
      results.push({ fullPath, relativePath });
    }
  }
  return results.sort((a, b) => a.relativePath.localeCompare(b.relativePath));
}

function unquote(value) {
  const trimmed = value.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

function parseInlineArray(raw) {
  const trimmed = raw.trim();
  if (!trimmed.startsWith('[') || !trimmed.endsWith(']')) return null;
  try {
    const parsed = JSON.parse(trimmed);
    if (Array.isArray(parsed)) {
      return parsed.map((v) => String(v).trim()).filter(Boolean);
    }
  } catch {
    // Fallback for unquoted YAML inline list: [a, b, c]
    const inner = trimmed.slice(1, -1).trim();
    if (!inner) return [];
    return inner
      .split(',')
      .map((item) => unquote(item))
      .filter(Boolean);
  }
  return [];
}

function parseFrontmatter(content) {
  const normalized = content.replace(/\r\n/g, '\n');
  if (!normalized.startsWith('---\n')) {
    return { frontmatter: null, body: normalized };
  }
  const endIdx = normalized.indexOf('\n---\n', 4);
  const altEndIdx = endIdx === -1 && normalized.endsWith('\n---') ? normalized.length - 4 : endIdx;
  if (altEndIdx === -1) {
    return { frontmatter: null, body: normalized };
  }

  const rawBlock = normalized.slice(4, altEndIdx);
  const body = normalized.slice(altEndIdx + 5);
  const data = {};
  const lines = rawBlock.split('\n');

  let currentArrayKey = null;
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;

    if (currentArrayKey && /^\s*-\s+/.test(line)) {
      const item = unquote(line.replace(/^\s*-\s+/, ''));
      if (item) data[currentArrayKey].push(item);
      continue;
    }

    currentArrayKey = null;
    const colonIdx = line.indexOf(':');
    if (colonIdx === -1) continue;

    const key = line.slice(0, colonIdx).trim();
    const rawValue = line.slice(colonIdx + 1).trim();
    if (!key) continue;

    if (!rawValue) {
      data[key] = [];
      currentArrayKey = key;
      continue;
    }

    const inlineArr = parseInlineArray(rawValue);
    if (inlineArr !== null) {
      data[key] = inlineArr;
    } else {
      data[key] = unquote(rawValue);
    }
  }

  return { frontmatter: data, body };
}

function stripCodeBlocksAndInlineCode(markdown) {
  const withoutFenced = markdown.replace(/```[\s\S]*?```/g, '');
  return withoutFenced.replace(/`[^`\n]*`/g, '');
}

function extractWikilinks(body) {
  const cleaned = stripCodeBlocksAndInlineCode(body);
  const links = [];
  const regex = /\[\[([^\]]+)\]\]/g;
  let match;
  while ((match = regex.exec(cleaned)) !== null) {
    const rawInside = match[1].trim();
    if (!rawInside) continue;
    const [targetWithAnchor] = rawInside.split('|');
    const [targetRaw] = targetWithAnchor.split('#');
    const target = targetRaw.trim();
    if (target) {
      links.push({ raw: match[0], target });
    }
  }
  return links;
}

function normalizeLinkTarget(target) {
  let normalized = toPosix(target).trim();
  normalized = normalized.replace(/^\.\//, '');
  normalized = normalized.replace(/^wiki\//i, '');
  normalized = normalized.replace(/\.md$/i, '');
  return normalized.toLowerCase();
}

function loadWikiPages(wikiRoot) {
  const wikiDir = path.join(wikiRoot, 'wiki');
  const files = walkMarkdownFiles(wikiDir);
  return files.map(({ fullPath, relativePath }) => {
    const raw = fs.readFileSync(fullPath, 'utf8');
    const { frontmatter, body } = parseFrontmatter(raw);
    const stem = relativePath.replace(/\.md$/i, '');
    const basename = path.posix.basename(stem);
    const links = extractWikilinks(body);
    return {
      fullPath,
      relativePath,
      stem,
      basename,
      frontmatter,
      body,
      links,
    };
  });
}

function runIndex(wikiRoot) {
  const pages = loadWikiPages(wikiRoot);
  const grouped = new Map();

  for (const page of pages) {
    const fm = page.frontmatter || {};
    const category = (typeof fm.category === 'string' && fm.category.trim()) || 'general';
    if (!grouped.has(category)) grouped.set(category, []);
    grouped.get(category).push(page);
  }

  const sortedCategories = Array.from(grouped.keys()).sort((a, b) => {
    const orderA = CATEGORY_META[a]?.order ?? 99;
    const orderB = CATEGORY_META[b]?.order ?? 99;
    if (orderA !== orderB) return orderA - orderB;
    return a.localeCompare(b);
  });

  const lines = [
    '# FDH Checker LLM Wiki — Master Index',
    '',
    '> สารบัญกลางของคลังความรู้ LLM Wiki (สร้างอัตโนมัติด้วย `npm run wiki:index` — อ่านกฎการใช้งานใน [SCHEMA.md](./SCHEMA.md) และประวัติใน [log.md](./log.md))',
    '',
    `- **จำนวนหน้าความรู้ทั้งหมด:** ${pages.length} หน้า`,
    `- **หมวดหมู่:** ${sortedCategories.join(', ')}`,
    '',
  ];

  for (const category of sortedCategories) {
    const label = CATEGORY_META[category]?.label || category;
    lines.push(`## ${label}`);
    lines.push('');

    const catPages = grouped.get(category).sort((a, b) => a.stem.localeCompare(b.stem));
    for (const page of catPages) {
      const fm = page.frontmatter || {};
      const title = fm.title || page.basename;
      const summary = fm.summary || '(ไม่มีคำอธิบายสรุป)';
      const updated = fm.updated_at ? ` *(updated: ${fm.updated_at})*` : '';
      lines.push(`- [[${page.stem}|${title}]] — ${summary}${updated}`);
    }
    lines.push('');
  }

  const indexPath = path.join(wikiRoot, 'index.md');
  fs.writeFileSync(indexPath, lines.join('\n'), 'utf8');
  console.log(`[wiki:index] Rebuilt ${toPosix(path.relative(projectRoot, indexPath))} (${pages.length} pages across ${sortedCategories.length} categories).`);
}

function runLint(wikiRoot) {
  const pages = loadWikiPages(wikiRoot);
  const issues = [];

  if (pages.length === 0) {
    issues.push({
      severity: 'error',
      code: 'EMPTY_WIKI',
      page: 'wiki/',
      message: 'No markdown pages found under wiki/.',
    });
  }

  const targetLookup = new Map();
  const idMap = new Map();
  const titleMap = new Map();
  const incomingCount = new Map();

  for (const page of pages) {
    incomingCount.set(page.stem.toLowerCase(), 0);
    targetLookup.set(page.stem.toLowerCase(), page.stem.toLowerCase());
    if (!targetLookup.has(page.basename.toLowerCase())) {
      targetLookup.set(page.basename.toLowerCase(), page.stem.toLowerCase());
    }

    const fm = page.frontmatter;
    if (!fm) {
      issues.push({
        severity: 'error',
        code: 'MISSING_FRONTMATTER',
        page: page.relativePath,
        message: 'Missing YAML frontmatter block.',
      });
      continue;
    }

    for (const field of REQUIRED_FIELDS) {
      const val = fm[field];
      const isEmpty =
        val === undefined ||
        val === null ||
        (typeof val === 'string' && val.trim() === '') ||
        (Array.isArray(val) && val.length === 0);
      if (isEmpty) {
        issues.push({
          severity: 'error',
          code: field === 'summary' ? 'MISSING_SUMMARY' : 'MISSING_FIELD',
          page: page.relativePath,
          message: `Missing required frontmatter field: "${field}".`,
        });
      }
    }

    if (typeof fm.id === 'string' && fm.id.trim()) {
      const idKey = fm.id.trim().toLowerCase();
      if (!targetLookup.has(idKey)) {
        targetLookup.set(idKey, page.stem.toLowerCase());
      }
      if (idMap.has(idKey)) {
        issues.push({
          severity: 'error',
          code: 'DUPLICATE_ID',
          page: page.relativePath,
          message: `Duplicate frontmatter id "${fm.id}" (already used by ${idMap.get(idKey)}).`,
        });
      } else {
        idMap.set(idKey, page.relativePath);
      }
    }

    if (typeof fm.title === 'string' && fm.title.trim()) {
      const titleKey = fm.title.trim().toLowerCase();
      if (titleMap.has(titleKey)) {
        issues.push({
          severity: 'error',
          code: 'DUPLICATE_TITLE',
          page: page.relativePath,
          message: `Duplicate frontmatter title "${fm.title}" (already used by ${titleMap.get(titleKey)}).`,
        });
      } else {
        titleMap.set(titleKey, page.relativePath);
      }
    }
  }

  for (const page of pages) {
    const sourceStem = page.stem.toLowerCase();
    for (const link of page.links) {
      const norm = normalizeLinkTarget(link.target);
      const resolvedStem = targetLookup.get(norm);
      if (!resolvedStem) {
        issues.push({
          severity: 'error',
          code: 'BROKEN_WIKILINK',
          page: page.relativePath,
          message: `Broken wikilink ${link.raw} (target "${link.target}" not found).`,
        });
      } else if (resolvedStem !== sourceStem) {
        incomingCount.set(resolvedStem, (incomingCount.get(resolvedStem) || 0) + 1);
      }
    }
  }

  if (pages.length > 1) {
    for (const page of pages) {
      const count = incomingCount.get(page.stem.toLowerCase()) || 0;
      if (count === 0) {
        issues.push({
          severity: 'error',
          code: 'ORPHAN_PAGE',
          page: page.relativePath,
          message: 'Orphan page: no other wiki page links to this page.',
        });
      }
    }
  }

  const indexPath = path.join(wikiRoot, 'index.md');
  if (!fs.existsSync(indexPath)) {
    issues.push({
      severity: 'error',
      code: 'MISSING_INDEX',
      page: 'index.md',
      message: 'Missing index.md. Run "node scripts/llm-wiki-cli.mjs index" to generate it.',
    });
  }

  const logPath = path.join(wikiRoot, 'log.md');
  if (!fs.existsSync(logPath)) {
    issues.push({
      severity: 'error',
      code: 'MISSING_LOG',
      page: 'log.md',
      message: 'Missing log.md.',
    });
  }

  if (issues.length === 0) {
    console.log(`[wiki:lint] PASS — ${pages.length} pages checked, 0 issues found.`);
    process.exit(0);
  } else {
    console.error(`[wiki:lint] FAIL — ${pages.length} pages checked, ${issues.length} issue(s) found:`);
    for (const issue of issues) {
      console.error(`  - [${issue.code}] ${issue.page}: ${issue.message}`);
    }
    process.exit(1);
  }
}

const command = process.argv[2];
const wikiRoot = getWikiRoot();

if (command === 'index') {
  runIndex(wikiRoot);
} else if (command === 'lint') {
  runLint(wikiRoot);
} else {
  console.error('Usage: node scripts/llm-wiki-cli.mjs <index|lint>');
  process.exit(2);
}
