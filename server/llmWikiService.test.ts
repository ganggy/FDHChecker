import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  getLlmWikiRoot,
  ingestWikiPage,
  invalidateWikiSearchCache,
  lintWiki,
  queryWiki,
  readWikiIndex,
  readWikiLog,
  readWikiPage,
} from './llmWikiService.js';

const withTempWikiRoot = async (run: (tempRoot: string) => Promise<void>) => {
  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'fdh-llm-wiki-'));
  const previous = process.env.LLM_WIKI_PATH;
  process.env.LLM_WIKI_PATH = tempRoot;
  invalidateWikiSearchCache();
  try {
    await run(tempRoot);
  } finally {
    invalidateWikiSearchCache();
    if (previous === undefined) delete process.env.LLM_WIKI_PATH;
    else process.env.LLM_WIKI_PATH = previous;
    await fs.rm(tempRoot, { recursive: true, force: true });
  }
};

test('getLlmWikiRoot respects LLM_WIKI_PATH environment variable', async () => {
  await withTempWikiRoot(async (tempRoot) => {
    assert.equal(getLlmWikiRoot(), path.resolve(tempRoot));
  });
});

test('ingestWikiPage writes frontmatter, creates revision backup, rebuilds index.md, and appends log.md', async () => {
  await withTempWikiRoot(async (tempRoot) => {
    await assert.rejects(
      () => ingestWikiPage({ title: '   ', content: 'เนื้อหาทดสอบ' }),
      /ห้ามว่าง/,
    );
    await assert.rejects(
      () => ingestWikiPage({ title: 'หัวข้อทดสอบ', content: '' }),
      /ห้ามว่าง/,
    );

    const created = await ingestWikiPage({
      title: 'แนวทางตรวจสอบสิทธิ์ผู้ป่วยนอก',
      category: 'claims',
      summary: 'สรุปหลักเกณฑ์การตรวจสอบสิทธิ์ก่อนส่งเบิก OPD',
      content: 'ตรวจสอบสิทธิ์ทุกครั้งก่อนบันทึกการส่งเบิกและดู [[operations/daily-check]]',
      tags: ['OPD', 'สิทธิ์การรักษา'],
      sources: ['synthetic-policy-v1'],
      actor: 'tester',
      stableId: 'opd-right-guide',
    });

    assert.equal(created.relativePath, 'wiki/claims/opd-right-guide.md');
    assert.equal(created.updated, false);

    const updated = await ingestWikiPage({
      title: 'แนวทางตรวจสอบสิทธิ์ผู้ป่วยนอก',
      category: 'claims',
      summary: 'สรุปหลักเกณฑ์การตรวจสอบสิทธิ์ก่อนส่งเบิก OPD (ฉบับปรับปรุง)',
      content: 'เวอร์ชันปรับปรุง: ตรวจสอบสิทธิ์และปิดสิทธิ์ให้ครบก่อนส่งเบิก',
      tags: ['OPD', 'ปิดสิทธิ์'],
      actor: 'tester2',
      stableId: 'opd-right-guide',
    });

    assert.equal(updated.updated, true);

    // Revision backup created
    const revDir = path.join(tempRoot, '_revisions', 'claims', 'opd-right-guide');
    const revisions = await fs.readdir(revDir);
    assert.equal(revisions.length, 1);

    // index.md rebuilt
    const indexMd = await fs.readFile(path.join(tempRoot, 'index.md'), 'utf8');
    assert.match(indexMd, /\[\[claims\/opd-right-guide\|แนวทางตรวจสอบสิทธิ์ผู้ป่วยนอก\]\]/);

    // readWikiIndex reflects updated metadata
    const index = await readWikiIndex();
    assert.equal(index.totalPages, 1);
    assert.deepEqual(index.categories, ['claims']);
    assert.equal(index.pages[0].id, 'opd-right-guide');
    assert.match(index.pages[0].summary, /ฉบับปรับปรุง/);

    // log.md contains both create and update entries
    const log = await readWikiLog(10);
    assert.equal(log.entries.length, 2);
    assert.match(log.entries[0], /update: แนวทางตรวจสอบสิทธิ์ผู้ป่วยนอก/);
    assert.match(log.entries[1], /create: แนวทางตรวจสอบสิทธิ์ผู้ป่วยนอก/);
  });
});

test('readWikiPage reads valid pages and rejects path-traversal attempts', async () => {
  await withTempWikiRoot(async (tempRoot) => {
    await ingestWikiPage({
      title: 'คู่มือรหัสข้อผิดพลาด',
      category: 'errors',
      summary: 'รหัสข้อผิดพลาดจำลองสำหรับการทดสอบ',
      content: 'รายละเอียดรหัส E-999 สำหรับทดสอบระบบ',
      stableId: 'error-codes-sample',
    });

    // Put a secret file outside wiki/ to ensure traversal cannot reach it
    await fs.writeFile(path.join(tempRoot, 'secret.md'), 'TOP SECRET', 'utf8');

    const pageFull = await readWikiPage('wiki/errors/error-codes-sample.md');
    assert.equal(pageFull.title, 'คู่มือรหัสข้อผิดพลาด');
    assert.match(pageFull.content, /E-999/);

    const pageShort = await readWikiPage('errors/error-codes-sample');
    assert.equal(pageShort.relativePath, 'wiki/errors/error-codes-sample.md');

    const traversalAttempts = [
      '../secret.md',
      'wiki/../secret.md',
      'wiki/../../package.json',
      'errors/../../secret.md',
      '/etc/passwd',
      'C:\\Windows\\win.ini',
      'errors/error-codes-sample.md\0.txt',
      '',
    ];
    for (const attempt of traversalAttempts) {
      await assert.rejects(
        () => readWikiPage(attempt),
        /Invalid wiki page path/,
        `expected rejection for path: ${attempt}`,
      );
    }
  });
});

test('queryWiki finds relevant Thai and English wiki pages via index-first and hybrid search', async () => {
  await withTempWikiRoot(async () => {
    await ingestWikiPage({
      title: 'หลักเกณฑ์เบิกจ่ายค่าฟอกไตเทียม',
      category: 'claims',
      summary: 'แนวทางตรวจสอบเอกสารเบิกจ่ายบริการฟอกเลือดด้วยเครื่องไตเทียม',
      content: 'การเบิกจ่ายฟอกไตต้องแนบรหัสหัตถการและตรวจสอบสิทธิ์กองทุนทุกครั้ง',
      tags: ['ฟอกไต', 'hemodialysis', 'claims'],
      stableId: 'dialysis-claim-sample',
    });

    await ingestWikiPage({
      title: 'ขั้นตอนสำรองข้อมูลประจำวัน',
      category: 'operations',
      summary: 'คู่มือการสำรองฐานข้อมูลและตรวจสอบความสมบูรณ์ของไฟล์',
      content: 'รันสคริปต์สำรองข้อมูลเวลา 02:00 น. และตรวจสอบ log',
      tags: ['backup', 'operations'],
      stableId: 'daily-backup-sample',
    });

    const result = await queryWiki('เบิกจ่ายฟอกไต', { limit: 5, includeLegacy: false });
    assert.ok(result.matches.length >= 1);
    assert.equal(result.matches[0].source, 'wiki/claims/dialysis-claim-sample.md');
    assert.ok(result.matches[0].score > 0);
  });
});

test('lintWiki reports healthy state for interlinked valid wiki and detects broken links, orphans, missing fields, duplicates, and stale pages', async () => {
  await withTempWikiRoot(async (tempRoot) => {
    // 1. Healthy interlinked pair (including inline code and fenced code blocks containing [[...]])
    await ingestWikiPage({
      title: 'หน้าแม่แบบหลัก',
      category: 'rules',
      summary: 'เอกสารหลักที่เชื่อมไปยังเอกสารรอง',
      content: [
        'ดูรายละเอียดเพิ่มเติมที่ [[rules/secondary-page]]',
        'ตัวอย่างโค้ด inline `[[wikilinks]]` ไม่ควรถูกนับเป็นลิงก์เสีย',
        '```markdown',
        'ตัวอย่างโค้ด block [[not-a-real-link]]',
        '```',
      ].join('\n'),
      stableId: 'primary-page',
    });
    await ingestWikiPage({
      title: 'หน้าแม่แบบรอง',
      category: 'rules',
      summary: 'เอกสารรองที่เชื่อมกลับไปยังเอกสารหลัก',
      content: 'อ้างอิงจาก [[rules/primary-page]]',
      stableId: 'secondary-page',
    });

    const healthyLint = await lintWiki();
    assert.equal(healthyLint.healthy, true);
    assert.equal(healthyLint.totalPages, 2);
    assert.equal(healthyLint.issues.length, 0);

    // 2. Add a page with a broken link and no incoming links (orphan)
    await ingestWikiPage({
      title: 'หน้าที่มีลิงก์เสีย',
      category: 'errors',
      summary: 'หน้าทดสอบสำหรับตรวจสอบ broken link และ orphan',
      content: 'อ้างอิงหน้าไม่มีอยู่จริง [[claims/does-not-exist]]',
      stableId: 'broken-link-page',
    });

    // 3. Add a raw markdown file without frontmatter and with stale mtime (>90 days)
    const rawMissingFm = path.join(tempRoot, 'wiki', 'general', 'no-frontmatter.md');
    await fs.mkdir(path.dirname(rawMissingFm), { recursive: true });
    await fs.writeFile(rawMissingFm, '# ไม่มี Frontmatter\n\nเนื้อหาทดสอบ', 'utf8');
    const staleDate = new Date(Date.now() - 120 * 24 * 60 * 60 * 1000);
    await fs.utimes(rawMissingFm, staleDate, staleDate);

    // 4. Add a page with duplicate ID & title
    const dupPage = path.join(tempRoot, 'wiki', 'operations', 'dup-primary.md');
    await fs.mkdir(path.dirname(dupPage), { recursive: true });
    await fs.writeFile(dupPage, [
      '---',
      'id: "primary-page"',
      'title: "หน้าแม่แบบหลัก"',
      'category: "operations"',
      'summary: "หน้าซ้ำเพื่อทดสอบ duplicate check"',
      `updated_at: ${JSON.stringify(new Date().toISOString())}`,
      '---',
      '',
      'เนื้อหาทดสอบ',
    ].join('\n'), 'utf8');

    const unhealthyLint = await lintWiki();
    assert.equal(unhealthyLint.healthy, false);
    assert.equal(unhealthyLint.totalPages, 5);

    const codes = new Set(unhealthyLint.issues.map((i) => i.code));
    assert.ok(codes.has('BROKEN_LINK'), 'should detect BROKEN_LINK');
    assert.ok(codes.has('ORPHAN_PAGE'), 'should detect ORPHAN_PAGE');
    assert.ok(codes.has('MISSING_FRONTMATTER'), 'should detect MISSING_FRONTMATTER');
    assert.ok(codes.has('MISSING_SUMMARY'), 'should detect MISSING_SUMMARY');
    assert.ok(codes.has('DUPLICATE_ID'), 'should detect DUPLICATE_ID');
    assert.ok(codes.has('DUPLICATE_TITLE'), 'should detect DUPLICATE_TITLE');
    assert.ok(codes.has('STALE_PAGE'), 'should detect STALE_PAGE');
  });
});
