import { useCallback, useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import './LlmWikiPanel.css';

export interface WikiPageIndexItem {
  id: string;
  relativePath: string;
  title: string;
  category: string;
  summary: string;
  tags: string[];
  updatedAt: string;
  links: string[];
}

export interface WikiIndexData {
  root: string;
  totalPages: number;
  categories: Record<string, number> | string[];
  pages: WikiPageIndexItem[];
}

export interface WikiPageDetail {
  relativePath: string;
  title: string;
  category: string;
  summary: string;
  tags: string[];
  updatedAt: string;
  content: string;
  raw: string;
}

export interface WikiLogData {
  entries: string[];
  raw: string;
}

export interface WikiQueryMatch {
  source: string;
  heading: string;
  content: string;
  score: number;
}

export interface WikiQueryData {
  matches: WikiQueryMatch[];
}

export interface WikiIngestResult {
  relativePath: string;
  title: string;
  updatedAt: string;
}

export interface WikiLintIssue {
  severity: string;
  code: string;
  page: string;
  message: string;
}

export interface WikiLintData {
  healthy: boolean;
  totalPages: number;
  issues: WikiLintIssue[];
}

interface ApiResponse<T> {
  success?: boolean;
  data?: T;
  error?: string;
  message?: string;
}

type WikiTab = 'browse' | 'ingest' | 'health';

interface LlmWikiPanelProps {
  embedded?: boolean;
}

const DEFAULT_CATEGORIES = ['claims', 'rules', 'errors', 'operations', 'general'] as const;

const CATEGORY_LABELS: Record<string, string> = {
  all: 'ทั้งหมด',
  claims: 'การเคลม (claims)',
  rules: 'กติกา/เกณฑ์ (rules)',
  errors: 'ข้อผิดพลาด/REP (errors)',
  operations: 'วิธีปฏิบัติงาน (operations)',
  general: 'ทั่วไป (general)',
};

const ISSUE_CODE_LABELS: Record<string, string> = {
  BROKEN_LINK: 'ลิงก์ปลายทางไม่พบ',
  ORPHAN_PAGE: 'หน้าไม่มีลิงก์เชื่อมโยง',
  MISSING_SUMMARY: 'ไม่มีสรุปสั้น (Summary)',
  DUPLICATE_TITLE: 'ชื่อหัวข้อซ้ำ',
  EMPTY_CONTENT: 'เนื้อหาว่างเปล่า',
};

function getCategoryLabel(category: string): string {
  return CATEGORY_LABELS[category] || category;
}

function getCategoryClass(category: string): string {
  if (category === 'claims' || category === 'rules' || category === 'errors' || category === 'operations' || category === 'general') {
    return `cat-${category}`;
  }
  return 'cat-general';
}

function formatDateLabel(value?: string): string {
  if (!value) return '—';
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return parsed.toLocaleString('th-TH', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function normalizeLookupKey(raw: string): string {
  return raw
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\.?\//, '')
    .replace(/\.md$/i, '')
    .toLowerCase();
}

async function fetchJson<T>(url: string, init?: RequestInit): Promise<ApiResponse<T>> {
  const response = await fetch(url, init);
  let payload: ApiResponse<T> | null = null;
  try {
    payload = (await response.json()) as ApiResponse<T>;
  } catch {
    payload = null;
  }

  if (!response.ok) {
    if (response.status === 404) {
      throw new Error(payload?.error || payload?.message || 'ไม่พบข้อมูลหรือปลายทาง Wiki API (404)');
    }
    throw new Error(payload?.error || payload?.message || `คำขอไม่สำเร็จ (HTTP ${response.status})`);
  }

  if (!payload || payload.success === false) {
    throw new Error(payload?.error || payload?.message || 'รูปแบบข้อมูลจากเซิร์ฟเวอร์ไม่ถูกต้อง');
  }

  return payload;
}

function renderInlineMarkdown(
  text: string,
  onWikiLinkClick: (target: string) => void,
  keyPrefix: string,
): ReactNode[] {
  const tokenRegex = /(\[\[[^[\]]+\]\]|`[^`]+`|\*\*[^*]+\*\*|\*[^*]+\*)/g;
  const parts: ReactNode[] = [];
  let lastIndex = 0;
  let matchIndex = 0;

  for (const match of text.matchAll(tokenRegex)) {
    const start = match.index ?? 0;
    const token = match[0];
    if (start > lastIndex) {
      parts.push(text.slice(lastIndex, start));
    }

    const key = `${keyPrefix}-${matchIndex}`;
    matchIndex += 1;

    if (token.startsWith('[[') && token.endsWith(']]')) {
      const inner = token.slice(2, -2).trim();
      const [rawTarget, rawAlias] = inner.split('|');
      const target = (rawTarget || '').trim();
      const label = (rawAlias || rawTarget || '').trim();
      parts.push(
        <button
          key={key}
          type="button"
          className="llm-wiki-link"
          onClick={() => onWikiLinkClick(target)}
          title={`เปิดหน้า Wiki: ${target}`}
        >
          {label}
        </button>,
      );
    } else if (token.startsWith('`') && token.endsWith('`')) {
      parts.push(<code key={key}>{token.slice(1, -1)}</code>);
    } else if (token.startsWith('**') && token.endsWith('**')) {
      parts.push(<strong key={key}>{token.slice(2, -2)}</strong>);
    } else if (token.startsWith('*') && token.endsWith('*')) {
      parts.push(<em key={key}>{token.slice(1, -1)}</em>);
    } else {
      parts.push(token);
    }

    lastIndex = start + token.length;
  }

  if (lastIndex < text.length) {
    parts.push(text.slice(lastIndex));
  }

  return parts;
}

function MarkdownView({
  content,
  onWikiLinkClick,
}: {
  content: string;
  onWikiLinkClick: (target: string) => void;
}) {
  const blocks = useMemo(() => {
    const lines = content.replace(/\r\n/g, '\n').split('\n');
    const nodes: ReactNode[] = [];
    let i = 0;

    while (i < lines.length) {
      const line = lines[i];
      const trimmed = line.trim();

      if (!trimmed) {
        i += 1;
        continue;
      }

      if (trimmed.startsWith('```')) {
        const codeLines: string[] = [];
        i += 1;
        while (i < lines.length && !lines[i].trim().startsWith('```')) {
          codeLines.push(lines[i]);
          i += 1;
        }
        i += 1;
        nodes.push(
          <pre key={`code-${i}`}>
            <code>{codeLines.join('\n')}</code>
          </pre>,
        );
        continue;
      }

      if (/^---+$/.test(trimmed) || /^\*\*\*+$/.test(trimmed)) {
        nodes.push(<hr key={`hr-${i}`} />);
        i += 1;
        continue;
      }

      const headingMatch = /^(#{1,4})\s+(.+)$/.exec(trimmed);
      if (headingMatch) {
        const level = headingMatch[1].length;
        const text = headingMatch[2];
        const rendered = renderInlineMarkdown(text, onWikiLinkClick, `h-${i}`);
        if (level === 1) nodes.push(<h1 key={`h1-${i}`}>{rendered}</h1>);
        else if (level === 2) nodes.push(<h2 key={`h2-${i}`}>{rendered}</h2>);
        else if (level === 3) nodes.push(<h3 key={`h3-${i}`}>{rendered}</h3>);
        else nodes.push(<h4 key={`h4-${i}`}>{rendered}</h4>);
        i += 1;
        continue;
      }

      if (trimmed.startsWith('>')) {
        const quoteLines: string[] = [];
        while (i < lines.length && lines[i].trim().startsWith('>')) {
          quoteLines.push(lines[i].trim().replace(/^>\s?/, ''));
          i += 1;
        }
        nodes.push(
          <blockquote key={`bq-${i}`}>
            {renderInlineMarkdown(quoteLines.join(' '), onWikiLinkClick, `bq-${i}`)}
          </blockquote>,
        );
        continue;
      }

      if (trimmed.includes('|') && i + 1 < lines.length && /^\|?[\s:-]+\|[\s|:-]*$/.test(lines[i + 1].trim())) {
        const parseRow = (row: string) =>
          row
            .trim()
            .replace(/^\|/, '')
            .replace(/\|$/, '')
            .split('|')
            .map((cell) => cell.trim());

        const headers = parseRow(line);
        i += 2;
        const rows: string[][] = [];
        while (i < lines.length && lines[i].trim().includes('|')) {
          rows.push(parseRow(lines[i]));
          i += 1;
        }
        nodes.push(
          <table key={`tbl-${i}`}>
            <thead>
              <tr>
                {headers.map((cell, idx) => (
                  <th key={`th-${idx}`}>{renderInlineMarkdown(cell, onWikiLinkClick, `th-${i}-${idx}`)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, rowIdx) => (
                <tr key={`tr-${rowIdx}`}>
                  {row.map((cell, cellIdx) => (
                    <td key={`td-${cellIdx}`}>{renderInlineMarkdown(cell, onWikiLinkClick, `td-${i}-${rowIdx}-${cellIdx}`)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>,
        );
        continue;
      }

      if (/^[-*+]\s+/.test(trimmed)) {
        const items: string[] = [];
        while (i < lines.length && /^[-*+]\s+/.test(lines[i].trim())) {
          items.push(lines[i].trim().replace(/^[-*+]\s+/, ''));
          i += 1;
        }
        nodes.push(
          <ul key={`ul-${i}`}>
            {items.map((item, idx) => (
              <li key={`li-${idx}`}>{renderInlineMarkdown(item, onWikiLinkClick, `ul-${i}-${idx}`)}</li>
            ))}
          </ul>,
        );
        continue;
      }

      if (/^\d+\.\s+/.test(trimmed)) {
        const items: string[] = [];
        while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
          items.push(lines[i].trim().replace(/^\d+\.\s+/, ''));
          i += 1;
        }
        nodes.push(
          <ol key={`ol-${i}`}>
            {items.map((item, idx) => (
              <li key={`oli-${idx}`}>{renderInlineMarkdown(item, onWikiLinkClick, `ol-${i}-${idx}`)}</li>
            ))}
          </ol>,
        );
        continue;
      }

      const paragraphLines: string[] = [];
      while (
        i < lines.length &&
        lines[i].trim() !== '' &&
        !/^(#{1,4}\s+|```|---+$|\*\*\*+$|>|[-*+]\s+|\d+\.\s+)/.test(lines[i].trim())
      ) {
        paragraphLines.push(lines[i].trim());
        i += 1;
      }
      nodes.push(
        <p key={`p-${i}`}>
          {renderInlineMarkdown(paragraphLines.join(' '), onWikiLinkClick, `p-${i}`)}
        </p>,
      );
    }

    return nodes;
  }, [content, onWikiLinkClick]);

  return <div className="llm-wiki-markdown">{blocks}</div>;
}

export function LlmWikiPanel({ embedded = false }: LlmWikiPanelProps) {
  const [activeTab, setActiveTab] = useState<WikiTab>('browse');

  // Index & Browse state
  const [indexData, setIndexData] = useState<WikiIndexData | null>(null);
  const [indexLoading, setIndexLoading] = useState(false);
  const [indexError, setIndexError] = useState('');
  const [searchText, setSearchText] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('all');

  // Selected Page state
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [pageDetail, setPageDetail] = useState<WikiPageDetail | null>(null);
  const [pageLoading, setPageLoading] = useState(false);
  const [pageError, setPageError] = useState('');
  const [linkNotice, setLinkNotice] = useState('');
  const [showRaw, setShowRaw] = useState(false);

  // Semantic/API Query state
  const [queryMatches, setQueryMatches] = useState<WikiQueryMatch[] | null>(null);
  const [queryLoading, setQueryLoading] = useState(false);
  const [queryError, setQueryError] = useState('');

  // Ingest state
  const [ingestTitle, setIngestTitle] = useState('');
  const [ingestCategory, setIngestCategory] = useState<string>('claims');
  const [ingestSummary, setIngestSummary] = useState('');
  const [ingestTags, setIngestTags] = useState('');
  const [ingestSources, setIngestSources] = useState('');
  const [ingestContent, setIngestContent] = useState('');
  const [ingestSubmitting, setIngestSubmitting] = useState(false);
  const [ingestError, setIngestError] = useState('');
  const [ingestSuccess, setIngestSuccess] = useState<WikiIngestResult | null>(null);

  // Lint & Log state
  const [lintData, setLintData] = useState<WikiLintData | null>(null);
  const [lintLoading, setLintLoading] = useState(false);
  const [lintError, setLintError] = useState('');
  const [logData, setLogData] = useState<WikiLogData | null>(null);
  const [logLoading, setLogLoading] = useState(false);
  const [logError, setLogError] = useState('');

  const loadIndex = useCallback(async () => {
    setIndexLoading(true);
    setIndexError('');
    try {
      const payload = await fetchJson<WikiIndexData>('/api/wiki/index');
      const data = payload.data ?? { root: '', totalPages: 0, categories: {}, pages: [] };
      setIndexData({
        root: data.root || '',
        totalPages: typeof data.totalPages === 'number' ? data.totalPages : (data.pages?.length ?? 0),
        categories: data.categories ?? {},
        pages: Array.isArray(data.pages) ? data.pages : [],
      });
    } catch (caught) {
      setIndexError(caught instanceof Error ? caught.message : 'ไม่สามารถโหลดสารบัญคลังความรู้ได้');
    } finally {
      setIndexLoading(false);
    }
  }, []);

  const loadPage = useCallback(async (relativePath: string) => {
    setSelectedPath(relativePath);
    setPageLoading(true);
    setPageError('');
    setLinkNotice('');
    setShowRaw(false);
    try {
      const payload = await fetchJson<WikiPageDetail>(`/api/wiki/page?path=${encodeURIComponent(relativePath)}`);
      if (!payload.data) {
        throw new Error('ไม่พบเนื้อหาหน้า Wiki ที่เลือก');
      }
      setPageDetail(payload.data);
    } catch (caught) {
      setPageDetail(null);
      setPageError(caught instanceof Error ? caught.message : 'ไม่สามารถเปิดอ่านหน้า Wiki ได้');
    } finally {
      setPageLoading(false);
    }
  }, []);

  const loadLog = useCallback(async () => {
    setLogLoading(true);
    setLogError('');
    try {
      const payload = await fetchJson<WikiLogData>('/api/wiki/log?limit=50');
      const data = payload.data ?? { entries: [], raw: '' };
      setLogData({
        entries: Array.isArray(data.entries) ? data.entries : [],
        raw: typeof data.raw === 'string' ? data.raw : '',
      });
    } catch (caught) {
      setLogError(caught instanceof Error ? caught.message : 'ไม่สามารถโหลดประวัติ log.md ได้');
    } finally {
      setLogLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadIndex();
  }, [loadIndex]);

  useEffect(() => {
    if (activeTab === 'health' && !logData && !logLoading) {
      void loadLog();
    }
  }, [activeTab, loadLog, logData, logLoading]);

  const pages = useMemo(() => indexData?.pages ?? [], [indexData]);

  const availableCategories = useMemo(() => {
    const set = new Set<string>(DEFAULT_CATEGORIES);
    if (indexData?.categories) {
      if (Array.isArray(indexData.categories)) {
        indexData.categories.forEach((cat) => {
          if (cat) set.add(cat);
        });
      } else {
        Object.keys(indexData.categories).forEach((cat) => {
          if (cat) set.add(cat);
        });
      }
    }
    pages.forEach((page) => {
      if (page.category) set.add(page.category);
    });
    return ['all', ...Array.from(set)];
  }, [indexData, pages]);

  const filteredPages = useMemo(() => {
    const query = searchText.trim().toLowerCase();
    return pages.filter((page) => {
      if (selectedCategory !== 'all' && page.category !== selectedCategory) return false;
      if (!query) return true;
      const haystack = [
        page.title,
        page.summary,
        page.category,
        page.relativePath,
        ...(page.tags || []),
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return haystack.includes(query);
    });
  }, [pages, searchText, selectedCategory]);

  const selectedIndexItem = useMemo(
    () => pages.find((page) => page.relativePath === selectedPath) ?? null,
    [pages, selectedPath],
  );

  const resolvePagePath = useCallback(
    (target: string): string | null => {
      const normalized = normalizeLookupKey(target);
      if (!normalized) return null;
      const exact = pages.find((page) => {
        const relKey = normalizeLookupKey(page.relativePath);
        const idKey = normalizeLookupKey(page.id || '');
        const baseKey = relKey.split('/').pop() || '';
        const titleKey = page.title.trim().toLowerCase();
        return (
          relKey === normalized ||
          idKey === normalized ||
          baseKey === normalized ||
          titleKey === normalized ||
          relKey.endsWith(`/${normalized}`)
        );
      });
      return exact ? exact.relativePath : null;
    },
    [pages],
  );

  const handleWikiLinkClick = useCallback(
    (target: string) => {
      const resolved = resolvePagePath(target);
      if (resolved) {
        setActiveTab('browse');
        void loadPage(resolved);
        return;
      }
      setLinkNotice(`ไม่พบหน้าปลายทาง "[[${target}]]" ในสารบัญปัจจุบัน — คุณสามารถสร้างหน้านี้ได้ในแท็บ เพิ่ม/อัปเดตความรู้`);
    },
    [loadPage, resolvePagePath],
  );

  const handleDeepQuery = async () => {
    const query = searchText.trim();
    if (!query) {
      setQueryMatches(null);
      setQueryError('');
      return;
    }
    setQueryLoading(true);
    setQueryError('');
    try {
      const payload = await fetchJson<WikiQueryData>('/api/wiki/query', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query, limit: 10 }),
      });
      setQueryMatches(Array.isArray(payload.data?.matches) ? payload.data.matches : []);
    } catch (caught) {
      setQueryMatches(null);
      setQueryError(caught instanceof Error ? caught.message : 'ค้นหาในคลังความรู้ไม่สำเร็จ');
    } finally {
      setQueryLoading(false);
    }
  };

  const handleIngestSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const title = ingestTitle.trim();
    const content = ingestContent.trim();
    if (!title || !content) {
      setIngestError('กรุณาระบุหัวข้อและเนื้อหา Markdown ให้ครบถ้วน');
      return;
    }

    setIngestSubmitting(true);
    setIngestError('');
    setIngestSuccess(null);

    const tags = ingestTags
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean);
    const sources = ingestSources
      .split(/[\n,]/)
      .map((item) => item.trim())
      .filter(Boolean);

    try {
      const payload = await fetchJson<WikiIngestResult>('/api/wiki/ingest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title,
          category: ingestCategory,
          summary: ingestSummary.trim(),
          content,
          tags,
          sources,
        }),
      });
      const result = payload.data ?? { relativePath: '', title, updatedAt: new Date().toISOString() };
      setIngestSuccess(result);
      setIngestTitle('');
      setIngestSummary('');
      setIngestTags('');
      setIngestSources('');
      setIngestContent('');
      await loadIndex();
      if (logData) {
        void loadLog();
      }
    } catch (caught) {
      setIngestError(caught instanceof Error ? caught.message : 'บันทึกความรู้เข้าคลังไม่สำเร็จ');
    } finally {
      setIngestSubmitting(false);
    }
  };

  const handleRunLint = async () => {
    setLintLoading(true);
    setLintError('');
    try {
      const payload = await fetchJson<WikiLintData>('/api/wiki/lint', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      });
      const data = payload.data ?? { healthy: true, totalPages: pages.length, issues: [] };
      setLintData({
        healthy: Boolean(data.healthy),
        totalPages: typeof data.totalPages === 'number' ? data.totalPages : pages.length,
        issues: Array.isArray(data.issues) ? data.issues : [],
      });
    } catch (caught) {
      setLintError(caught instanceof Error ? caught.message : 'ไม่สามารถตรวจสุขภาพคลังความรู้ได้');
    } finally {
      setLintLoading(false);
    }
  };

  const groupedLintIssues = useMemo(() => {
    if (!lintData?.issues.length) return [];
    const groups = new Map<string, WikiLintIssue[]>();
    lintData.issues.forEach((issue) => {
      const key = issue.code || 'OTHER';
      const list = groups.get(key) ?? [];
      list.push(issue);
      groups.set(key, list);
    });
    return Array.from(groups.entries());
  }, [lintData]);

  return (
    <section className={`llm-wiki-panel ${embedded ? 'is-embedded' : ''}`} aria-label="คลังความรู้ AI (LLM Wiki)">
      <header className="llm-wiki-header">
        <div className="llm-wiki-title-group">
          <div className="llm-wiki-icon" aria-hidden="true">🧠</div>
          <div>
            <h2>คลังความรู้ AI (LLM Wiki)</h2>
            <p>สารบัญองค์ความรู้แบบเชื่อมโยงสำหรับงานเคลม กติกา สปสช. การแก้ข้อผิดพลาด REP และแนวทางปฏิบัติงาน</p>
          </div>
        </div>
        <div className="llm-wiki-stats">
          <span className="llm-wiki-stat-pill">📄 {indexData?.totalPages ?? pages.length} หน้า</span>
          {indexData?.root && (
            <span className="llm-wiki-stat-pill" title={indexData.root}>
              📁 {indexData.root.split(/[/\\]/).filter(Boolean).pop() || indexData.root}
            </span>
          )}
          <button
            type="button"
            className="llm-wiki-btn"
            onClick={() => void loadIndex()}
            disabled={indexLoading}
          >
            {indexLoading ? 'กำลังโหลด...' : '↻ รีเฟรชสารบัญ'}
          </button>
        </div>
      </header>

      <nav className="llm-wiki-tabs" role="tablist" aria-label="โหมดคลังความรู้ AI">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'browse'}
          className={`llm-wiki-tab ${activeTab === 'browse' ? 'is-active' : ''}`}
          onClick={() => setActiveTab('browse')}
        >
          📚 สารบัญ &amp; อ่าน Wiki (index.md)
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'ingest'}
          className={`llm-wiki-tab ${activeTab === 'ingest' ? 'is-active' : ''}`}
          onClick={() => setActiveTab('ingest')}
        >
          ✍️ เพิ่ม/อัปเดตความรู้ (Ingest)
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'health'}
          className={`llm-wiki-tab ${activeTab === 'health' ? 'is-active' : ''}`}
          onClick={() => setActiveTab('health')}
        >
          🩺 ตรวจสุขภาพคลัง (Lint) &amp; ประวัติ (Log)
        </button>
      </nav>

      {indexError && (
        <div className="llm-wiki-banner is-error" role="alert">
          <span>⚠️ {indexError}</span>
          <button type="button" className="llm-wiki-btn" onClick={() => void loadIndex()}>
            ลองใหม่
          </button>
        </div>
      )}

      {activeTab === 'browse' && (
        <>
          <div className="llm-wiki-toolbar">
            <div className="llm-wiki-search-row">
              <input
                type="search"
                className="llm-wiki-input llm-wiki-search-input"
                placeholder="ค้นหาชื่อเรื่อง, สรุป, แท็ก หรือพิมพ์คำถามเพื่อค้นหาเชิงลึก..."
                value={searchText}
                onChange={(event) => {
                  setSearchText(event.target.value);
                  if (!event.target.value.trim()) {
                    setQueryMatches(null);
                    setQueryError('');
                  }
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault();
                    void handleDeepQuery();
                  }
                }}
              />
              <button
                type="button"
                className="llm-wiki-btn llm-wiki-btn-primary"
                onClick={() => void handleDeepQuery()}
                disabled={queryLoading || !searchText.trim()}
              >
                {queryLoading ? 'กำลังค้นหา...' : '🔍 ค้นหาเชิงลึกในเนื้อหา'}
              </button>
              {queryMatches && (
                <button
                  type="button"
                  className="llm-wiki-btn"
                  onClick={() => {
                    setQueryMatches(null);
                    setQueryError('');
                  }}
                >
                  ล้างผลค้นหา
                </button>
              )}
            </div>

            <div className="llm-wiki-categories" role="group" aria-label="กรองตามหมวดหมู่">
              {availableCategories.map((category) => (
                <button
                  key={category}
                  type="button"
                  className={`llm-wiki-cat-pill ${selectedCategory === category ? 'is-active' : ''}`}
                  onClick={() => setSelectedCategory(category)}
                >
                  {getCategoryLabel(category)}
                </button>
              ))}
            </div>
          </div>

          {queryError && (
            <div className="llm-wiki-banner is-error" role="alert">
              <span>⚠️ {queryError}</span>
            </div>
          )}

          {queryMatches && (
            <div className="llm-wiki-query-results">
              <div className="llm-wiki-query-head">
                <strong>ผลการค้นหาเชิงลึกในเนื้อหา ({queryMatches.length} รายการ)</strong>
                <button
                  type="button"
                  className="llm-wiki-btn"
                  onClick={() => setQueryMatches(null)}
                >
                  ปิด
                </button>
              </div>
              {queryMatches.length === 0 ? (
                <p className="llm-wiki-query-snippet">ไม่พบเนื้อหาที่ตรงกับคำค้นหา "{searchText}"</p>
              ) : (
                <div className="llm-wiki-query-list">
                  {queryMatches.map((match, idx) => {
                    const resolved = resolvePagePath(match.source);
                    return (
                      <div key={`${match.source}-${idx}`} className="llm-wiki-query-item">
                        <div className="llm-wiki-query-item-top">
                          <div>
                            <strong>{match.heading || match.source}</strong>{' '}
                            <span className="llm-wiki-tag">{match.source}</span>
                          </div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                            <span className="llm-wiki-tag">คะแนน {match.score.toFixed(2)}</span>
                            {resolved && (
                              <button
                                type="button"
                                className="llm-wiki-btn"
                                onClick={() => void loadPage(resolved)}
                              >
                                เปิดอ่าน
                              </button>
                            )}
                          </div>
                        </div>
                        <p className="llm-wiki-query-snippet">{match.content}</p>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {linkNotice && (
            <div className="llm-wiki-banner is-info">
              <span>ℹ️ {linkNotice}</span>
              <button type="button" className="llm-wiki-btn" onClick={() => setLinkNotice('')}>
                ปิด
              </button>
            </div>
          )}

          <div className="llm-wiki-split">
            <div className="llm-wiki-list-pane" aria-label="รายการหน้า Wiki">
              {indexLoading && pages.length === 0 ? (
                <div className="llm-wiki-empty">
                  <strong>กำลังโหลดสารบัญคลังความรู้...</strong>
                  <span>โปรดรอสักครู่</span>
                </div>
              ) : filteredPages.length === 0 ? (
                <div className="llm-wiki-empty">
                  <strong>ไม่พบหน้าความรู้ที่ตรงเงื่อนไข</strong>
                  <span>ลองเปลี่ยนคำค้นหา เลือกหมวดหมู่ "ทั้งหมด" หรือเพิ่มความรู้ใหม่ในแท็บ Ingest</span>
                </div>
              ) : (
                filteredPages.map((page) => (
                  <button
                    key={page.relativePath}
                    type="button"
                    className={`llm-wiki-page-card ${selectedPath === page.relativePath ? 'is-selected' : ''}`}
                    onClick={() => void loadPage(page.relativePath)}
                  >
                    <div className="llm-wiki-page-card-head">
                      <strong>{page.title || page.relativePath}</strong>
                      <span className={`llm-wiki-badge ${getCategoryClass(page.category)}`}>
                        {page.category || 'general'}
                      </span>
                    </div>
                    {page.summary && <p>{page.summary}</p>}
                    <div className="llm-wiki-page-meta">
                      <span>🕒 {formatDateLabel(page.updatedAt)}</span>
                      {page.links?.length > 0 && <span>🔗 {page.links.length} ลิงก์</span>}
                    </div>
                    {page.tags?.length > 0 && (
                      <div className="llm-wiki-page-meta">
                        {page.tags.slice(0, 4).map((tag) => (
                          <span key={tag} className="llm-wiki-tag">#{tag}</span>
                        ))}
                      </div>
                    )}
                  </button>
                ))
              )}
            </div>

            <article className="llm-wiki-reader" aria-label="พื้นที่อ่านเนื้อหา Wiki">
              {pageLoading ? (
                <div className="llm-wiki-empty">
                  <strong>กำลังเปิดอ่านเนื้อหา...</strong>
                  <span>{selectedPath}</span>
                </div>
              ) : pageError ? (
                <div className="llm-wiki-banner is-error" role="alert">
                  <span>⚠️ {pageError}</span>
                  {selectedPath && (
                    <button type="button" className="llm-wiki-btn" onClick={() => void loadPage(selectedPath)}>
                      ลองโหลดใหม่
                    </button>
                  )}
                </div>
              ) : !pageDetail ? (
                <div className="llm-wiki-empty">
                  <strong>เลือกหัวข้อจากสารบัญด้านซ้ายเพื่ออ่านรายละเอียด</strong>
                  <span>รองรับการแสดงผล Markdown และคลิกข้ามหน้าผ่าน [[wikilinks]] ได้ทันที</span>
                </div>
              ) : (
                <>
                  <header className="llm-wiki-reader-header">
                    <div className="llm-wiki-reader-title-row">
                      <h3>{pageDetail.title || pageDetail.relativePath}</h3>
                      <button
                        type="button"
                        className="llm-wiki-btn"
                        onClick={() => setShowRaw((current) => !current)}
                      >
                        {showRaw ? '📖 มุมมองอ่านง่าย' : '📝 ดู Markdown ต้นฉบับ'}
                      </button>
                    </div>
                    <div className="llm-wiki-page-meta">
                      <span className={`llm-wiki-badge ${getCategoryClass(pageDetail.category)}`}>
                        {getCategoryLabel(pageDetail.category)}
                      </span>
                      <span className="llm-wiki-tag">📄 {pageDetail.relativePath}</span>
                      <span>อัปเดตล่าสุด: {formatDateLabel(pageDetail.updatedAt)}</span>
                    </div>
                    {pageDetail.summary && (
                      <p className="llm-wiki-reader-summary">{pageDetail.summary}</p>
                    )}
                    {pageDetail.tags?.length > 0 && (
                      <div className="llm-wiki-page-meta">
                        {pageDetail.tags.map((tag) => (
                          <span key={tag} className="llm-wiki-tag">#{tag}</span>
                        ))}
                      </div>
                    )}
                  </header>

                  {showRaw ? (
                    <pre className="llm-wiki-raw">{pageDetail.raw || pageDetail.content}</pre>
                  ) : (
                    <MarkdownView
                      content={pageDetail.content || pageDetail.raw || ''}
                      onWikiLinkClick={handleWikiLinkClick}
                    />
                  )}

                  {selectedIndexItem && selectedIndexItem.links?.length > 0 && (
                    <footer className="llm-wiki-links-footer">
                      <strong style={{ fontSize: 13 }}>🔗 ลิงก์เชื่อมโยงในหน้านี้</strong>
                      <div className="llm-wiki-links-footer-list">
                        {selectedIndexItem.links.map((linkTarget) => (
                          <button
                            key={linkTarget}
                            type="button"
                            className="llm-wiki-link"
                            onClick={() => handleWikiLinkClick(linkTarget)}
                          >
                            [[{linkTarget}]]
                          </button>
                        ))}
                      </div>
                    </footer>
                  )}
                </>
              )}
            </article>
          </div>
        </>
      )}

      {activeTab === 'ingest' && (
        <form className="llm-wiki-form" onSubmit={(event) => void handleIngestSubmit(event)}>
          <div>
            <h3 style={{ margin: 0, fontSize: 17 }}>✍️ เพิ่มหรืออัปเดตหน้าความรู้ใน LLM Wiki</h3>
            <p style={{ margin: '4px 0 0', fontSize: 13, color: 'var(--wiki-muted)' }}>
              บันทึกองค์ความรู้ใหม่เป็น Markdown ระบบจะอัปเดตสารบัญ <code>index.md</code> และบันทึกประวัติ <code>log.md</code> ให้อัตโนมัติ
            </p>
          </div>

          {ingestError && (
            <div className="llm-wiki-banner is-error" role="alert">
              <span>⚠️ {ingestError}</span>
            </div>
          )}

          {ingestSuccess && (
            <div className="llm-wiki-banner is-success" role="status">
              <span>
                ✅ บันทึก <strong>{ingestSuccess.title}</strong> ({ingestSuccess.relativePath}) สำเร็จเมื่อ{' '}
                {formatDateLabel(ingestSuccess.updatedAt)}
              </span>
              {ingestSuccess.relativePath && (
                <button
                  type="button"
                  className="llm-wiki-btn"
                  onClick={() => {
                    setActiveTab('browse');
                    void loadPage(ingestSuccess.relativePath);
                  }}
                >
                  เปิดอ่านหน้านี้ทันที
                </button>
              )}
            </div>
          )}

          <div className="llm-wiki-form-row">
            <div className="llm-wiki-field">
              <label htmlFor="wiki-ingest-title">หัวข้อ *</label>
              <input
                id="wiki-ingest-title"
                type="text"
                className="llm-wiki-input"
                placeholder="เช่น เกณฑ์ตรวจเบิก PPFS คัดกรองเบาหวาน"
                value={ingestTitle}
                onChange={(event) => setIngestTitle(event.target.value)}
                required
              />
            </div>

            <div className="llm-wiki-field">
              <label htmlFor="wiki-ingest-category">หมวดหมู่ *</label>
              <select
                id="wiki-ingest-category"
                className="llm-wiki-select"
                value={ingestCategory}
                onChange={(event) => setIngestCategory(event.target.value)}
              >
                {DEFAULT_CATEGORIES.map((category) => (
                  <option key={category} value={category}>
                    {getCategoryLabel(category)}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="llm-wiki-field">
            <label htmlFor="wiki-ingest-summary">สรุปสั้น</label>
            <input
              id="wiki-ingest-summary"
              type="text"
              className="llm-wiki-input"
              placeholder="สรุปสาระสำคัญ 1-2 ประโยค เพื่อให้ AI และเจ้าหน้าที่ค้นเจอได้แม่นยำ"
              value={ingestSummary}
              onChange={(event) => setIngestSummary(event.target.value)}
            />
          </div>

          <div className="llm-wiki-form-row">
            <div className="llm-wiki-field">
              <label htmlFor="wiki-ingest-tags">แท็ก (คั่นด้วยเครื่องหมายจุลภาค)</label>
              <input
                id="wiki-ingest-tags"
                type="text"
                className="llm-wiki-input"
                placeholder="เช่น ppfs, dm, adp-12003, nhso"
                value={ingestTags}
                onChange={(event) => setIngestTags(event.target.value)}
              />
            </div>

            <div className="llm-wiki-field">
              <label htmlFor="wiki-ingest-sources">แหล่งอ้างอิง (ไม่บังคับ)</label>
              <input
                id="wiki-ingest-sources"
                type="text"
                className="llm-wiki-input"
                placeholder="เช่น ประกาศ สปสช. 2569, คู่มือ FDH"
                value={ingestSources}
                onChange={(event) => setIngestSources(event.target.value)}
              />
            </div>
          </div>

          <div className="llm-wiki-field">
            <label htmlFor="wiki-ingest-content">เนื้อหา Markdown *</label>
            <textarea
              id="wiki-ingest-content"
              className="llm-wiki-textarea"
              placeholder={'## เงื่อนไขสำคัญ\n- ระบุรายละเอียดการตรวจสอบ\n- เชื่อมโยงหน้าอื่นด้วย [[ชื่อหน้าปลายทาง]]'}
              value={ingestContent}
              onChange={(event) => setIngestContent(event.target.value)}
              required
            />
            <small>รองรับ Markdown มาตรฐาน (# หัวข้อ, - รายการ, ตาราง, โค้ด) และลิงก์เชื่อมโยงแบบ [[ชื่อหน้า]] — ห้ามระบุข้อมูลส่วนบุคคลผู้ป่วย (HN/CID/ชื่อ-สกุล)</small>
          </div>

          <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
            <button
              type="button"
              className="llm-wiki-btn"
              onClick={() => {
                setIngestTitle('');
                setIngestSummary('');
                setIngestTags('');
                setIngestSources('');
                setIngestContent('');
                setIngestError('');
                setIngestSuccess(null);
              }}
              disabled={ingestSubmitting}
            >
              ล้างแบบฟอร์ม
            </button>
            <button
              type="submit"
              className="llm-wiki-btn llm-wiki-btn-primary"
              disabled={ingestSubmitting || !ingestTitle.trim() || !ingestContent.trim()}
            >
              {ingestSubmitting ? 'กำลังบันทึก...' : '💾 บันทึกเข้าคลังความรู้'}
            </button>
          </div>
        </form>
      )}

      {activeTab === 'health' && (
        <div className="llm-wiki-health-grid">
          <div className="llm-wiki-card">
            <div className="llm-wiki-card-head">
              <div>
                <h3>🩺 ตรวจสุขภาพคลังความรู้ (Wiki Lint)</h3>
                <p>ตรวจสอบลิงก์เสีย (broken links), หน้าที่ไม่มีการเชื่อมโยง (orphans), และหน้าที่ขาดสรุปสั้น (missing summary)</p>
              </div>
              <button
                type="button"
                className="llm-wiki-btn llm-wiki-btn-primary"
                onClick={() => void handleRunLint()}
                disabled={lintLoading}
              >
                {lintLoading ? 'กำลังตรวจสุขภาพ...' : '🔍 ตรวจสุขภาพ Wiki (Lint)'}
              </button>
            </div>

            {lintError && (
              <div className="llm-wiki-banner is-error" role="alert">
                <span>⚠️ {lintError}</span>
              </div>
            )}

            {!lintData && !lintLoading && !lintError && (
              <div className="llm-wiki-empty">
                <strong>ยังไม่ได้รันการตรวจสุขภาพ</strong>
                <span>กดปุ่ม "🔍 ตรวจสุขภาพ Wiki (Lint)" เพื่อตรวจสอบความสมบูรณ์ของหน้าความรู้ทั้งหมด</span>
              </div>
            )}

            {lintData && (
              <>
                <div className={`llm-wiki-banner ${lintData.healthy ? 'is-success' : 'is-error'}`}>
                  <strong>
                    {lintData.healthy
                      ? '✅ คลังความรู้สมบูรณ์ ไม่พบข้อผิดพลาด'
                      : `⚠️ พบประเด็นที่ควรปรับปรุงทั้งหมด ${lintData.issues.length} รายการ`}
                  </strong>
                  <span>ตรวจทั้งหมด {lintData.totalPages} หน้า</span>
                </div>

                {groupedLintIssues.length > 0 && (
                  <div className="llm-wiki-lint-summary">
                    {groupedLintIssues.map(([code, items]) => (
                      <span key={code} className="llm-wiki-stat-pill">
                        {ISSUE_CODE_LABELS[code] || code}: {items.length}
                      </span>
                    ))}
                  </div>
                )}

                {lintData.issues.length > 0 && (
                  <div className="llm-wiki-issue-list">
                    {lintData.issues.map((issue, idx) => {
                      const sev = (issue.severity || 'info').toLowerCase();
                      const resolved = issue.page ? resolvePagePath(issue.page) : null;
                      return (
                        <div key={`${issue.code}-${issue.page}-${idx}`} className={`llm-wiki-issue-item sev-${sev}`}>
                          <div>
                            <div className="llm-wiki-issue-meta">
                              <span className={`llm-wiki-sev-pill sev-${sev}`}>{issue.severity || 'info'}</span>
                              <strong>{ISSUE_CODE_LABELS[issue.code] || issue.code}</strong>
                              {issue.page && <span className="llm-wiki-tag">{issue.page}</span>}
                            </div>
                            <div style={{ fontSize: 13 }}>{issue.message}</div>
                          </div>
                          {resolved && (
                            <button
                              type="button"
                              className="llm-wiki-btn"
                              onClick={() => {
                                setActiveTab('browse');
                                void loadPage(resolved);
                              }}
                            >
                              เปิดหน้า
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </>
            )}
          </div>

          <div className="llm-wiki-card">
            <div className="llm-wiki-card-head">
              <div>
                <h3>📜 ประวัติการเปลี่ยนแปลงคลังความรู้ (log.md)</h3>
                <p>แสดงรายการบันทึกล่าสุด 50 รายการตามลำดับเวลา</p>
              </div>
              <button
                type="button"
                className="llm-wiki-btn"
                onClick={() => void loadLog()}
                disabled={logLoading}
              >
                {logLoading ? 'กำลังโหลด...' : '↻ รีเฟรชประวัติ'}
              </button>
            </div>

            {logError && (
              <div className="llm-wiki-banner is-error" role="alert">
                <span>⚠️ {logError}</span>
              </div>
            )}

            {logLoading && !logData ? (
              <div className="llm-wiki-empty">
                <strong>กำลังโหลดประวัติ log.md...</strong>
              </div>
            ) : logData && logData.entries.length > 0 ? (
              <ul className="llm-wiki-log-list">
                {logData.entries.map((entry, idx) => (
                  <li key={`${idx}-${entry.slice(0, 24)}`} className="llm-wiki-log-item">
                    {entry}
                  </li>
                ))}
              </ul>
            ) : logData?.raw ? (
              <pre className="llm-wiki-raw">{logData.raw}</pre>
            ) : (
              <div className="llm-wiki-empty">
                <strong>ยังไม่มีประวัติการเปลี่ยนแปลงใน log.md</strong>
                <span>เมื่อมีการเพิ่มหรืออัปเดตหน้าความรู้ ระบบจะบันทึกประวัติไว้ที่นี่</span>
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
