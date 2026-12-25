/** Safety rules that keep the reclassification rehearsal away from a live database. */
export interface ServerIdentity { hostname: string; port: string; datadir: string }

const readCopyServer = (env: NodeJS.ProcessEnv, database: string) => {
  const host = String(env.REHEARSAL_DB_HOST || '').trim();
  const user = String(env.REHEARSAL_DB_USER || '').trim();
  if (!host || !database || !user) throw new Error('กรุณาตั้ง REHEARSAL_DB_HOST, REHEARSAL_DB_NAME และ REHEARSAL_DB_USER ใน .env.rehearsal');
  const live = [env.HOSXP_HOST, env.REPSTM_HOST].map((value) => String(value || '').trim().toLowerCase()).filter(Boolean);
  if (live.includes(host.toLowerCase())) throw new Error('เครื่องฐานซ้อมต้องไม่ใช่เครื่องฐานจริง');
  return { host, database, user, port: Number(env.REHEARSAL_DB_PORT || 3306), password: env.REHEARSAL_DB_PASSWORD || '' };
};

export const readRehearsalConfig = (env: NodeJS.ProcessEnv) => {
  const config = readCopyServer(env, String(env.REHEARSAL_DB_NAME || '').trim());
  if (!/^[A-Za-z0-9_]+_rehearsal$/.test(config.database)) throw new Error('ชื่อฐานซ้อมต้องลงท้ายด้วย _rehearsal');
  return config;
};

/** A backup sits on the same server as the rehearsal, under a dated name such as hos_backup_20261224. */
export const readBackupConfig = (env: NodeJS.ProcessEnv, database: string) => {
  if (!/^[A-Za-z0-9_]+_backup_\d{8}$/.test(database)) throw new Error('ระบุชื่อฐานสำรองเป็น --backup=ชื่อ_backup_YYYYMMDD');
  return readCopyServer(env, database);
};

/** Catches an alias or tunnel that still leads to the live server. */
export const assertDifferentServers = (rehearsal: ServerIdentity, live: ServerIdentity) => {
  if (!rehearsal.hostname || !live.hostname) throw new Error('ยืนยันไม่ได้ว่าฐานซ้อมเป็นคนละเครื่องกับฐานจริง');
  if (rehearsal.hostname.toLowerCase() === live.hostname.toLowerCase()) {
    throw new Error('ฐานซ้อมกับฐานจริงเป็นเครื่องเดียวกัน จึงหยุดทำงาน');
  }
};
