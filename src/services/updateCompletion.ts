type JobLike = { status: 'queued' | 'running' | 'completed' | 'failed' } | null | undefined;

export type UpdateOutcome = 'done' | 'failed' | 'running' | 'waiting';

/**
 * ตัดสินผลจากสถานะงานเป็นหลัก เพราะ HEAD เปลี่ยนตั้งแต่ขั้นดาวน์โหลด ก่อน build เสร็จ
 * และงานที่ completed แล้วต้องจบเสมอ แม้หน้าจอไม่รู้ commit เดิม ไม่เช่นนั้นจะค้างรอตลอด
 */
export function resolveUpdateOutcome(input: {
  job: JobLike;
  currentCommit: string;
  expectedCommit: string;
  initialCommit: string;
}): UpdateOutcome {
  const { job, currentCommit, expectedCommit, initialCommit } = input;
  if (job?.status === 'failed') return 'failed';
  if (job?.status === 'queued' || job?.status === 'running') return 'running';
  if (job?.status === 'completed') return 'done';
  const reachedExpected = Boolean(expectedCommit) && currentCommit.startsWith(expectedCommit.slice(0, 7));
  const leftInitial = Boolean(initialCommit) && Boolean(currentCommit) && currentCommit !== initialCommit;
  return reachedExpected || leftInitial ? 'done' : 'waiting';
}

export function extractEntryScript(html: string): string {
  return html.match(/\/assets\/index-[^"'\s]+\.js/)?.[0] || '';
}

async function fetchWithTimeout(url: string, timeoutMs: number) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { cache: 'no-store', signal: controller.signal });
    return { ok: response.ok, text: await response.text() };
  } finally { clearTimeout(timer); }
}

/** หน้าเว็บและ API พร้อมทั้งคู่หรือยัง และไฟล์หน้าเว็บที่เซิร์ฟเวอร์ให้คือไฟล์ใด */
export async function probeServer(timeoutMs = 5000): Promise<{ ready: boolean; entryScript: string }> {
  try {
    const [page, api] = await Promise.all([
      fetchWithTimeout('/', timeoutMs),
      fetchWithTimeout('/api/ready', timeoutMs),
    ]);
    return { ready: page.ok && api.ok, entryScript: page.ok ? extractEntryScript(page.text) : '' };
  } catch {
    return { ready: false, entryScript: '' };
  }
}
