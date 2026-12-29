import crypto from 'crypto';
import { execFile } from 'child_process';
import { promises as fs, existsSync } from 'fs';
import path from 'path';

export type SystemUpdateJobStatus = 'queued' | 'running' | 'completed' | 'failed';
export type SystemUpdateAction = 'update' | 'rollback';

export type SystemVersionNote = {
  commit: string;
  shortCommit: string;
  subject: string;
  details: string;
  authoredAt: string;
  author: string;
};

export type SystemUpdateJob = {
  id: string;
  status: SystemUpdateJobStatus;
  stage: string;
  progress: number;
  message: string;
  action: SystemUpdateAction;
  actor: string;
  changeSummary: string;
  branch: string;
  fromCommit: string;
  toCommit: string;
  startedAt: string;
  updatedAt: string;
  completedAt?: string;
  runnerName?: string;
};

export type SystemUpdateInfo = {
  enabled: boolean;
  supported: boolean;
  branch: string;
  currentBranch: string;
  currentCommit: string;
  remoteCommit: string;
  available: boolean;
  behind: number;
  ahead: number;
  dirty: boolean;
  changes: SystemVersionNote[];
  versions: SystemVersionNote[];
  history: SystemUpdateJob[];
  checkedAt: string;
  checkError?: string;
  job: SystemUpdateJob | null;
  directSupported?: boolean;
  canResetLock?: boolean;
  isWindows?: boolean;
};

const commandTimeoutMs = 60_000;
const activeJobMaxAgeMs = 2 * 60 * 60 * 1000;
const runnerStartupGraceMs = 90_000;

const appDirectory = () => path.resolve(process.env.FDH_APP_DIR || process.cwd());
const stateDirectory = () => path.resolve(process.env.FDH_UPDATE_STATE_DIR || path.join(appDirectory(), '.update-state'));
const currentJobPath = () => path.join(stateDirectory(), 'current.json');

export const validateUpdateBranch = (value: string) => /^[A-Za-z0-9._/-]+$/.test(value) && !value.includes('..');

const configuredBranch = () => {
  const branch = String(process.env.FDH_DEPLOY_BRANCH || 'main').trim();
  if (!validateUpdateBranch(branch)) throw new Error('FDH_DEPLOY_BRANCH มีรูปแบบไม่ถูกต้อง');
  return branch;
};

const run = (command: string, args: string[], timeout = commandTimeoutMs, extraEnv: NodeJS.ProcessEnv = {}) => new Promise<string>((resolve, reject) => {
  const nodeBin = path.join(appDirectory(), 'node_modules', '.bin');
  const pathSep = process.platform === 'win32' ? ';' : ':';
  const existingPath = process.env.PATH || '';
  const extendedPath = process.platform === 'win32'
    ? `${nodeBin}${pathSep}${existingPath}`
    : `${nodeBin}:/usr/local/bin:/usr/bin:/bin:/usr/local/sbin:/usr/sbin:/sbin${existingPath ? `:${existingPath}` : ''}`;

  const env = {
    ...process.env,
    PATH: extendedPath,
    ...extraEnv,
  };
  execFile(command, args, {
    cwd: appDirectory(),
    timeout,
    windowsHide: true,
    maxBuffer: 4 * 1024 * 1024,
    env,
  }, (error, stdout, stderr) => {
    if (error) {
      const out = String(stdout || '').trim();
      const err = String(stderr || '').trim();
      const combined = [err, out].filter(Boolean).join('\n');
      const lines = combined.split(/\r?\n/).filter((l) => !l.startsWith('>'));
      const detail = lines.slice(-6).join(' | ');
      reject(new Error(detail || error.message || `คำสั่ง ${command} ทำงานไม่สำเร็จ`));
      return;
    }
    resolve(String(stdout || '').trim());
  });
});

/** ตรวจใบรับรอง TLS เสมอ เพราะโค้ดที่ดึงมาจะถูกติดตั้งบน server; เครือข่ายที่ใช้ CA ภายในให้ตั้ง FDH_GIT_CA_FILE */
export const buildGitArgs = (args: string[], source: NodeJS.ProcessEnv = process.env) => {
  const prefixArgs = ['-c', 'http.sslVerify=true'];
  const caFile = String(source.FDH_GIT_CA_FILE || '').trim();
  if (caFile) prefixArgs.push('-c', `http.sslCAInfo=${caFile}`);
  const token = String(source.GITHUB_TOKEN || source.GH_TOKEN || source.FDH_GITHUB_TOKEN || '').trim();
  if (token) {
    const authHeader = `AUTHORIZATION: basic ${Buffer.from(`x-access-token:${token}`).toString('base64')}`;
    prefixArgs.push('-c', `http.extraHeader=${authHeader}`);
  }
  return [...prefixArgs, ...args];
};

// Git ปิดการตรวจ TLS ทันทีที่มีตัวแปรนี้ แม้ค่าเป็น false จึงต้องเอาออกจาก environment
const runGit = (args: string[], timeout?: number) => (
  run('git', buildGitArgs(args), timeout, { GIT_SSL_NO_VERIFY: undefined })
);

const runNpm = (args: string[], timeout = 300_000, extraEnv: NodeJS.ProcessEnv = {}) => {
  const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  return run(npmCmd, args, timeout, extraEnv);
};

const runPm2 = (args: string[], timeout = 30_000) => {
  const pm2Cmd = process.platform === 'win32' ? 'pm2.cmd' : 'pm2';
  return run(pm2Cmd, args, timeout);
};

const readVersionNote = async (commit: string): Promise<SystemVersionNote> => {
  const output = await runGit(['show', '-s', '--format=%H%n%h%n%aI%n%an%n%s%n%b', commit]);
  const [fullCommit = '', shortCommit = '', authoredAt = '', author = '', subject = '', ...body] = output.split(/\r?\n/);
  return {
    commit: fullCommit,
    shortCommit,
    subject: subject || '(ไม่มีรายละเอียด)',
    details: body.join('\n').trim(),
    authoredAt,
    author,
  };
};

const listVersionNotes = async (revision: string, maxCount: number): Promise<SystemVersionNote[]> => {
  const hashes = (await runGit(['rev-list', `--max-count=${maxCount}`, revision]))
    .split(/\r?\n/).map((value) => value.trim()).filter(Boolean);
  return Promise.all(hashes.map(readVersionNote));
};

const normalizeJob = (value: SystemUpdateJob): SystemUpdateJob => ({
  ...value,
  action: value.action === 'rollback' ? 'rollback' : 'update',
  actor: String(value.actor || 'admin'),
  changeSummary: String(value.changeSummary || ''),
});

export const reconcileUpdateJob = (
  job: SystemUpdateJob, runnerAlive: boolean | null, now = Date.now(),
): SystemUpdateJob => {
  if (!['queued', 'running'].includes(job.status)) return job;
  const age = now - Date.parse(job.updatedAt);
  if (age <= runnerStartupGraceMs || runnerAlive === true) return job;
  // An unavailable PM2 status is not evidence that a managed worker died.
  if (runnerAlive === null && job.runnerName) return {
    ...job,
    message: `ยังตรวจสถานะตัวอัปเดตจาก PM2 ไม่ได้ (ขั้น ${job.stage}) กรุณาตรวจ PM2 และ log บนเซิร์ฟเวอร์ก่อนเริ่มงานใหม่`,
  };
  if (runnerAlive === null && age <= activeJobMaxAgeMs) return job;
  return {
    ...job, status: 'failed', stage: 'interrupted',
    message: `ตัวอัปเดตหยุดตอบสนองในขั้น ${job.stage} ยังไม่ยืนยันว่าอัปเดตครบ กรุณาตรวจ log update-${job.id}.log`,
    updatedAt: new Date(now).toISOString(), completedAt: new Date(now).toISOString(),
  };
};

const runnerChecks = new Map<string, { checkedAt: number; alive: boolean | null }>();
export const parsePm2ProcessList = (output: string): Array<{
  name?: string; pid?: number; pm2_env?: { status?: string; pm_cwd?: string };
}> => {
  // Some PM2 versions print a daemon/CLI version warning even with --silent.
  for (let offset = output.indexOf('['); offset !== -1; offset = output.indexOf('[', offset + 1)) {
    try {
      const parsed = JSON.parse(output.slice(offset).trim());
      if (Array.isArray(parsed)) return parsed;
    } catch { /* Try the next array start after the diagnostic prefix. */ }
  }
  throw new Error('PM2 did not return a process list');
};
export function validateUpdateRuntime(list: ReturnType<typeof parsePm2ProcessList>, directory: string, apps: string[]) {
  if (!apps.length || apps.some(name => !/^[A-Za-z0-9_-]+$/.test(name))) throw new Error('ชื่อบริการ FDH_PM2_APPS ไม่ถูกต้อง');
  for (const name of apps) {
    const entry = list.find(item => item.name === name);
    if (!entry?.pid || entry.pm2_env?.status !== 'online') {
      throw new Error(`ไม่พบ PM2 ${name} ที่ online ภายใต้ผู้ใช้ของ API หากติดตั้งด้วย systemd ให้ใช้ขั้นตอนอัปเดต systemd ในคู่มือติดตั้ง`);
    }
    if (!entry.pm2_env.pm_cwd || path.resolve(entry.pm2_env.pm_cwd) !== path.resolve(directory)) {
      throw new Error(`PM2 ${name} ใช้โฟลเดอร์ต่างจากระบบนี้ กรุณาตรวจ ecosystem.config.cjs`);
    }
  }
}
const preflightUpdateRuntime = async () => {
  if (process.platform === 'win32') return;
  let list: ReturnType<typeof parsePm2ProcessList>;
  try { list = parsePm2ProcessList(await runPm2(['jlist', '--silent'], 5_000)); }
  catch { throw new Error('ไม่สามารถเรียก PM2 จากผู้ใช้ของ API ได้ กรุณาตรวจ PATH และบัญชีที่รันบริการก่อนอัปเดต'); }
  validateUpdateRuntime(list, appDirectory(), (process.env.FDH_PM2_APPS || 'fdh-backend fdh-frontend').trim().split(/\s+/));
  await fs.access(path.join(appDirectory(), 'deploy/scripts/self-update-runner.sh'));
  await fs.mkdir(stateDirectory(), { recursive: true });
  await fs.access(stateDirectory(), fs.constants.W_OK);
};
const runnerIsAlive = async (name: string): Promise<boolean | null> => {
  const cached = runnerChecks.get(name);
  if (cached && Date.now() - cached.checkedAt < 15_000) return cached.alive;
  let alive: boolean | null = null;
  try {
    const list = parsePm2ProcessList(await runPm2(['jlist', '--silent'], 5_000));
    if (Array.isArray(list)) alive = list.some((entry) => entry.name === name
      && Boolean(entry.pid) && entry.pm2_env?.status === 'online');
  } catch { /* Keep the active job locked when PM2 cannot be queried. */ }
  if (runnerChecks.size > 20) runnerChecks.clear();
  runnerChecks.set(name, { checkedAt: Date.now(), alive });
  return alive;
};

export const cleanupStoppedRunners = async (): Promise<void> => {
  try {
    const list = parsePm2ProcessList(await runPm2(['jlist', '--silent'], 5_000));
    if (!Array.isArray(list)) return;
    const stopped = list.filter((entry) => entry.name?.startsWith('fdh-update-') && entry.pm2_env?.status !== 'online');
    for (const entry of stopped) {
      if (entry.name) {
        await runPm2(['delete', entry.name], 5_000).catch(() => undefined);
      }
    }
  } catch {
    /* Ignore PM2 errors during cleanup */
  }
};

const readCurrentJob = async (): Promise<SystemUpdateJob | null> => {
  try {
    const raw = await fs.readFile(currentJobPath(), 'utf8');
    const job = normalizeJob(JSON.parse(raw) as SystemUpdateJob);
    if (!job?.id || !job.status) return null;
    if (['queued', 'running'].includes(job.status) && Date.now() - Date.parse(job.updatedAt) > runnerStartupGraceMs) {
      const alive = job.runnerName ? await runnerIsAlive(job.runnerName) : null;
      // The runner may have completed while we were querying PM2.
      const latest = normalizeJob(JSON.parse(await fs.readFile(currentJobPath(), 'utf8')) as SystemUpdateJob);
      if (latest.id !== job.id || latest.updatedAt !== job.updatedAt || latest.status !== job.status) return latest;
      return reconcileUpdateJob(job, alive);
    }
    return job;
  } catch {
    return null;
  }
};

const readHistory = async (): Promise<SystemUpdateJob[]> => {
  try {
    const entries = (await fs.readdir(stateDirectory()))
      .filter((name) => /^history-[A-Za-z0-9-]+\.json$/.test(name))
      .sort().reverse().slice(0, 20);
    const jobs = await Promise.all(entries.map(async (name) => {
      try {
        return normalizeJob(JSON.parse(await fs.readFile(path.join(stateDirectory(), name), 'utf8')) as SystemUpdateJob);
      } catch {
        return null;
      }
    }));
    return jobs.filter((job): job is SystemUpdateJob => Boolean(job?.id));
  } catch {
    return [];
  }
};

const isSupported = () => true;
const isEnabled = () => String(process.env.FDH_SELF_UPDATE_ENABLED || '1') !== '0';

export const getSystemUpdateInfo = async (refreshRemote = false): Promise<SystemUpdateInfo> => {
  const branch = configuredBranch();
  const checkedAt = new Date().toISOString();
  const [job, history] = await Promise.all([readCurrentJob(), readHistory()]);
  const base: SystemUpdateInfo = {
    enabled: isEnabled(),
    supported: isSupported(),
    branch,
    currentBranch: '',
    currentCommit: '',
    remoteCommit: '',
    available: false,
    behind: 0,
    ahead: 0,
    dirty: false,
    changes: [],
    versions: [],
    history,
    checkedAt,
    job,
    directSupported: true,
    canResetLock: Boolean(job && ['queued', 'running', 'failed'].includes(job.status)),
    isWindows: process.platform === 'win32',
  };

  try {
    await fs.access(path.join(appDirectory(), '.git'));
    const [currentBranch, currentCommit, worktree] = await Promise.all([
      runGit(['branch', '--show-current']),
      runGit(['rev-parse', 'HEAD']),
      runGit(['status', '--porcelain', '-uno']),
    ]);
    base.currentBranch = currentBranch;
    base.currentCommit = currentCommit;
    const dirtyLines = (worktree || '')
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line && !/^[MADRCU?!]{1,2}\s+(server\/)?package-lock\.json$/i.test(line));
    if (worktree && worktree.trim() && dirtyLines.length === 0) {
      await runGit(['checkout', '--', 'package-lock.json', 'server/package-lock.json']).catch(() => undefined);
    }
    base.dirty = dirtyLines.length > 0;

    if (refreshRemote) {
      await runGit(['fetch', '--prune', 'origin', branch], 120_000);
    }

    base.remoteCommit = await runGit(['rev-parse', `origin/${branch}`]);
    const [behindText, aheadText, changeHashes, versions] = await Promise.all([
      runGit(['rev-list', '--count', `HEAD..origin/${branch}`]),
      runGit(['rev-list', '--count', `origin/${branch}..HEAD`]),
      runGit(['rev-list', '--max-count=12', `HEAD..origin/${branch}`]),
      listVersionNotes('HEAD', 12),
    ]);
    base.behind = Number(behindText || 0);
    base.ahead = Number(aheadText || 0);
    base.available = base.behind > 0;
    const pendingHashes = changeHashes.split(/\r?\n/).map((value) => value.trim()).filter(Boolean);
    base.changes = await Promise.all(pendingHashes.map(readVersionNote));
    base.versions = versions;
  } catch (error) {
    base.checkError = error instanceof Error ? error.message : 'ตรวจสอบ GitHub ไม่สำเร็จ';
  }

  return base;
};

const writeInitialJob = async (job: SystemUpdateJob) => {
  await fs.mkdir(stateDirectory(), { recursive: true });
  const tempPath = `${currentJobPath()}.tmp`;
  await fs.writeFile(tempPath, `${JSON.stringify(job, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 });
  await fs.rename(tempPath, currentJobPath());
};

export const buildUpdateRunnerConfig = (job: SystemUpdateJob, directory: string, stateDir: string) => ({
  apps: [{
    name: `fdh-update-${job.id}`,
    script: path.join(stateDir, `runner-${job.id}.sh`),
    interpreter: 'bash', cwd: directory,
    autorestart: false, watch: false,
    out_file: path.join(stateDir, `launcher-${job.id}.log`),
    error_file: path.join(stateDir, `launcher-${job.id}.log`),
    env: {
      PATH: process.env.PATH || '',
      FDH_APP_DIR: directory, FDH_UPDATE_STATE_DIR: stateDir,
      FDH_UPDATE_JOB_ID: job.id, FDH_UPDATE_STARTED_AT: job.startedAt,
      FDH_UPDATE_FROM_COMMIT: job.fromCommit, FDH_UPDATE_TO_COMMIT: job.toCommit,
      FDH_UPDATE_ACTOR: job.actor.slice(0, 80), FDH_UPDATE_ACTION: job.action,
      FDH_UPDATE_CHANGE_SUMMARY: job.changeSummary, FDH_DEPLOY_BRANCH: job.branch,
      FDH_UPDATE_RUNNER_NAME: `fdh-update-${job.id}`,
      FDH_PM2_APPS: process.env.FDH_PM2_APPS || 'fdh-backend fdh-frontend',
      FDH_GIT_CA_FILE: process.env.FDH_GIT_CA_FILE || '',
      GITHUB_TOKEN: process.env.GITHUB_TOKEN || process.env.GH_TOKEN || process.env.FDH_GITHUB_TOKEN || '',
    },
  }],
});

const launchUpdateRunner = async (job: SystemUpdateJob) => {
  await preflightUpdateRuntime();
  await cleanupStoppedRunners();
  job.runnerName = `fdh-update-${job.id}`;
  await writeInitialJob(job);
  let launchRequested = false;
  try {
    const config = buildUpdateRunnerConfig(job, appDirectory(), stateDirectory());
    await fs.copyFile(path.join(appDirectory(), 'deploy/scripts/self-update-runner.sh'), config.apps[0].script);
    await fs.chmod(config.apps[0].script, 0o700);
    const configPath = path.join(stateDirectory(), `runner-${job.id}.json`);
    await fs.writeFile(configPath, JSON.stringify(config), { mode: 0o600 });
    // PM2's daemon owns the worker; restarting the backend must not kill its child tree.
    // Do not save the global process list: it includes unrelated apps and this one-shot job.
    launchRequested = true;
    await runPm2(['start', configPath], 60_000);
  } catch (error) {
    await fs.appendFile(path.join(stateDirectory(), `launcher-${job.id}.log`),
      `${new Date().toISOString()} launch failed: ${error instanceof Error ? error.message : 'unknown error'}\n`,
      { mode: 0o600 }).catch(() => undefined);
    // A timed-out CLI may already have launched the worker. Never overwrite its state
    // or report it as failed until PM2 confirms it is absent/stopped.
    const alive = launchRequested ? await runnerIsAlive(job.runnerName) : false;
    if (alive !== false) return;
    const current = await readCurrentJob();
    if (current?.id === job.id && current.stage === 'queued') {
      await writeInitialJob({ ...job, status: 'failed', stage: 'launch_failed',
        message: 'เริ่มตัวอัปเดตผ่าน PM2 ไม่สำเร็จ กรุณาตรวจ PM2 และ launcher log บนเซิร์ฟเวอร์',
        updatedAt: new Date().toISOString(), completedAt: new Date().toISOString() });
    }
    throw new Error('เริ่มตัวอัปเดตผ่าน PM2 ไม่สำเร็จ');
  }
};

export const startSystemUpdate = async (expectedRemoteCommit: string, actor: string) => {
  if (!isEnabled()) throw new Error('ระบบอัปเดตอัตโนมัติถูกปิดหรือไม่รองรับบนเครื่องนี้');
  if (!/^[a-f0-9]{40}$/i.test(expectedRemoteCommit)) throw new Error('รหัสรุ่นที่ยืนยันไม่ถูกต้อง');

  if (process.platform === 'win32') {
    return startDirectSystemUpdate({ expectedRemoteCommit, actor, force: false });
  }

  const existingJob = await readCurrentJob();
  if (existingJob?.status === 'queued' || existingJob?.status === 'running') {
    throw new Error('มีงานอัปเดตกำลังทำงานอยู่ ระบบจะติดตามงานเดิมต่ออัตโนมัติ');
  }

  const info = await getSystemUpdateInfo(true);
  if (info.checkError) throw new Error(info.checkError);
  if (info.currentBranch !== info.branch) throw new Error(`เซิร์ฟเวอร์อยู่ branch ${info.currentBranch || '(detached)'} แต่กำหนดให้อัปเดต ${info.branch}`);
  if (info.dirty) throw new Error('เซิร์ฟเวอร์มีไฟล์ที่ยังไม่ได้ commit กรุณาตรวจสอบก่อนอัปเดต');
  if (!info.available) throw new Error('เซิร์ฟเวอร์เป็นรุ่นล่าสุดแล้ว');
  if (info.remoteCommit.toLowerCase() !== expectedRemoteCommit.toLowerCase()) {
    throw new Error('GitHub มีรุ่นใหม่กว่าใบยืนยัน กรุณาตรวจสอบรายการเปลี่ยนแปลงอีกครั้ง');
  }

  const now = new Date().toISOString();
  const jobId = `${Date.now()}-${crypto.randomBytes(5).toString('hex')}`;
  const job: SystemUpdateJob = {
    id: jobId,
    status: 'queued',
    stage: 'queued',
    progress: 1,
    message: `รับคำสั่งอัปเดตจาก ${actor || 'admin'} แล้ว`,
    action: 'update',
    actor: actor || 'admin',
    changeSummary: info.changes.map((item) => item.subject).join(' • ').slice(0, 2000),
    branch: info.branch,
    fromCommit: info.currentCommit,
    toCommit: info.remoteCommit,
    startedAt: now,
    updatedAt: now,
  };
  await launchUpdateRunner(job);
  return job;
};

export const startSystemRollback = async (targetCommit: string, actor: string) => {
  if (!isEnabled()) throw new Error('ระบบย้อนเวอร์ชันอัตโนมัติถูกปิดหรือไม่รองรับบนเครื่องนี้');
  if (!/^[a-f0-9]{40}$/i.test(targetCommit)) throw new Error('รหัสเวอร์ชันที่ต้องการย้อนไม่ถูกต้อง');

  const existingJob = await readCurrentJob();
  if (existingJob?.status === 'queued' || existingJob?.status === 'running') {
    throw new Error('มีงานอัปเดตหรือย้อนเวอร์ชันกำลังทำงานอยู่ ระบบจะติดตามงานเดิมต่ออัตโนมัติ');
  }

  const info = await getSystemUpdateInfo(false);
  if (info.checkError) throw new Error(info.checkError);
  if (info.currentBranch !== info.branch) throw new Error(`เซิร์ฟเวอร์อยู่ branch ${info.currentBranch || '(detached)'} แต่กำหนด branch ${info.branch}`);
  if (info.dirty) throw new Error('เซิร์ฟเวอร์มีไฟล์ที่ยังไม่ได้ commit กรุณาตรวจสอบก่อนย้อนเวอร์ชัน');
  if (info.currentCommit.toLowerCase() === targetCommit.toLowerCase()) throw new Error('เซิร์ฟเวอร์ใช้งานเวอร์ชันนี้อยู่แล้ว');

  const isAncestor = await runGit(['merge-base', '--is-ancestor', targetCommit, info.currentCommit])
    .then(() => true, () => false);
  if (!isAncestor) throw new Error('เลือกย้อนกลับได้เฉพาะเวอร์ชันก่อนหน้าที่ตรวจสอบแล้วใน branch นี้');
  const target = await readVersionNote(targetCommit);
  if (!target.commit || target.commit.toLowerCase() !== targetCommit.toLowerCase()) throw new Error('ไม่พบเวอร์ชันที่เลือกใน Git repository');

  const now = new Date().toISOString();
  const jobId = `${Date.now()}-${crypto.randomBytes(5).toString('hex')}`;
  const job: SystemUpdateJob = {
    id: jobId,
    status: 'queued',
    stage: 'queued',
    progress: 1,
    message: `รับคำสั่งย้อนเวอร์ชันจาก ${actor || 'admin'} แล้ว`,
    action: 'rollback',
    actor: actor || 'admin',
    changeSummary: `ย้อนกลับเป็น ${target.shortCommit}: ${target.subject}`,
    branch: info.branch,
    fromCommit: info.currentCommit,
    toCommit: target.commit,
    startedAt: now,
    updatedAt: now,
  };
  await launchUpdateRunner(job);
  return job;
};

export const startDirectSystemUpdate = async (options: {
  force?: boolean;
  actor?: string;
  expectedRemoteCommit?: string;
} = {}): Promise<SystemUpdateJob> => {
  const branch = configuredBranch();
  const actor = options.actor || 'admin';
  const force = Boolean(options.force);

  await fs.access(path.join(appDirectory(), '.git')).catch(() => {
    throw new Error('ไม่พบโฟลเดอร์ Git repository บนเซิร์ฟเวอร์');
  });

  const fromCommit = await runGit(['rev-parse', 'HEAD']);

  // Fetch remote branch
  await runGit(['fetch', '--prune', 'origin', branch], 120_000);
  const toCommit = await runGit(['rev-parse', `origin/${branch}`]);

  if (options.expectedRemoteCommit && options.expectedRemoteCommit.toLowerCase() !== toCommit.toLowerCase() && !force) {
    throw new Error('GitHub มีรุ่นใหม่กว่าใบยืนยัน กรุณาตรวจสอบรายการเปลี่ยนแปลงอีกครั้ง');
  }

  // Check dirty working tree
  const worktreeStatus = await runGit(['status', '--porcelain', '-uno']);
  const isDirty = Boolean(worktreeStatus.trim());

  if (isDirty) {
    if (!force) {
      throw new Error('เซิร์ฟเวอร์มีไฟล์แก้ไขค้างอยู่ กรุณากดเลือก "สำรอง/ข้ามไฟล์ค้าง (Force/Stash)" เพื่อดำเนินการ');
    }
    // Stash local modifications
    try {
      await runGit(['stash', 'push', '-u', '-m', `fdh-auto-stash-before-update-${Date.now()}`]);
    } catch {
      await runGit(['reset', '--hard', 'HEAD']);
    }
  }

  // Update working branch to latest
  try {
    await runGit(['checkout', branch]);
    if (force) {
      await runGit(['reset', '--hard', `origin/${branch}`]);
    } else {
      await runGit(['pull', 'origin', branch]);
    }
  } catch {
    await runGit(['reset', '--hard', `origin/${branch}`]);
  }

  const finalCommit = await runGit(['rev-parse', 'HEAD']);

  // 1. Install dependencies
  try {
    await runNpm(['install', '--no-package-lock', '--include=dev', '--no-audit'], 300_000, {
      NODE_ENV: 'development',
      npm_config_omit: '',
      npm_config_production: 'false',
    });
  } catch {
    // Non-fatal if offline
  }

  // 2. Build frontend
  let buildSucceeded = false;
  let firstBuildError = '';
  try {
    await runNpm(['run', 'build'], 300_000, {
      NODE_ENV: 'production',
    });
    buildSucceeded = true;
  } catch (buildErr) {
    firstBuildError = buildErr instanceof Error ? buildErr.message : String(buildErr);
  }

  if (!buildSucceeded) {
    // Fallback: If `tsc -b` failed, try building frontend bundle via vite directly
    try {
      const viteBin = path.join(appDirectory(), 'node_modules', '.bin', process.platform === 'win32' ? 'vite.cmd' : 'vite');
      if (existsSync(viteBin)) {
        await run(viteBin, ['build'], 300_000);
      } else {
        const npxCmd = process.platform === 'win32' ? 'npx.cmd' : 'npx';
        await run(npxCmd, ['--yes', 'vite', 'build'], 300_000);
      }
      buildSucceeded = true;
    } catch (viteErr) {
      const viteErrMsg = viteErr instanceof Error ? viteErr.message : String(viteErr);
      throw new Error(`ดึงโค้ดสำเร็จ (${finalCommit.slice(0, 8)}) แต่ Build ไม่สำเร็จ: ${firstBuildError} | Vite fallback: ${viteErrMsg}`);
    }
  }

  // 3. Build server bundle
  try {
    await runNpm(['run', 'build:server'], 120_000);
  } catch {
    // Non-fatal if running directly via tsx
  }

  // Ensure npm install / build did not leave tracked files (e.g. package-lock.json) dirty
  await runGit(['reset', '--hard', 'HEAD']).catch(() => undefined);

  // Record completed job
  const jobId = `direct-${Date.now()}`;
  const now = new Date().toISOString();
  const job: SystemUpdateJob = {
    id: jobId,
    status: 'completed',
    stage: 'completed',
    progress: 100,
    message: `อัปเดตระบบตรงสำเร็จโดย ${actor} (รุ่น ${finalCommit.slice(0, 8)})`,
    action: 'update',
    actor,
    changeSummary: `Direct update: ${fromCommit.slice(0, 8)} -> ${finalCommit.slice(0, 8)}`,
    branch,
    fromCommit,
    toCommit: finalCommit,
    startedAt: now,
    updatedAt: now,
    completedAt: now,
  };

  await fs.mkdir(stateDirectory(), { recursive: true });
  await fs.writeFile(currentJobPath(), `${JSON.stringify(job, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 });
  await fs.writeFile(path.join(stateDirectory(), `history-${jobId}.json`), `${JSON.stringify(job, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 });

  // Schedule PM2 restart shortly after returning the HTTP response so the client receives success cleanly
  const restartTimer = setTimeout(() => {
    void runPm2(['restart', 'all'], 30_000).catch(() =>
      runPm2(['reload', 'all'], 30_000).catch(() => undefined)
    );
  }, 800);
  restartTimer.unref?.();

  return job;
};

export const resetSystemUpdateLock = async (actor: string = 'admin') => {
  await cleanupStoppedRunners();
  let clearedJobId: string | null = null;
  try {
    const current = await readCurrentJob();
    if (current) {
      clearedJobId = current.id;
      const updatedJob: SystemUpdateJob = {
        ...current,
        status: 'failed',
        stage: 'unlocked',
        message: `ผู้ดูแลระบบ (${actor}) ทำการปลดล็อกสถานะงานเรียบร้อยแล้ว`,
        updatedAt: new Date().toISOString(),
        completedAt: new Date().toISOString(),
      };
      await fs.writeFile(path.join(stateDirectory(), `history-${current.id}.json`), `${JSON.stringify(updatedJob, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 });
      await fs.unlink(currentJobPath()).catch(() => undefined);
    } else {
      await fs.unlink(currentJobPath()).catch(() => undefined);
    }
  } catch {
    await fs.unlink(currentJobPath()).catch(() => undefined);
  }

  return {
    success: true,
    clearedJobId,
    message: 'ปลดล็อกสถานะงานเรียบร้อยแล้ว สามารถเริ่มอัปเดตใหม่ได้ทันที',
  };
};

let cachedUpdateCheck: { available: boolean; behind: number; checkedAt: string; changesCount: number } | null = null;
let lastRemoteFetchTime = 0;
const REMOTE_CHECK_INTERVAL_MS = 10 * 60 * 1000; // 10 minutes cache

export const getQuickUpdateCheck = async (forceRefresh = false): Promise<{ available: boolean; behind: number; checkedAt: string; changesCount: number }> => {
  const now = Date.now();
  const shouldFetch = forceRefresh || (now - lastRemoteFetchTime > REMOTE_CHECK_INTERVAL_MS);

  if (!shouldFetch && cachedUpdateCheck) {
    return cachedUpdateCheck;
  }

  try {
    const info = await getSystemUpdateInfo(shouldFetch);
    lastRemoteFetchTime = now;
    cachedUpdateCheck = {
      available: Boolean(info.available),
      behind: Number(info.behind || 0),
      checkedAt: info.checkedAt || new Date().toISOString(),
      changesCount: Array.isArray(info.changes) ? info.changes.length : Number(info.behind || 0),
    };
    return cachedUpdateCheck;
  } catch {
    return cachedUpdateCheck || { available: false, behind: 0, checkedAt: new Date().toISOString(), changesCount: 0 };
  }
};

