/** Helpers shared by the REP/STM copy, live stage A and undo scripts. */
import mysql from 'mysql2/promise';

export type Row = Record<string, unknown>;
// Parents first, so foreign keys always resolve.
export const TABLES = ['repstm_import_batch', 'repstm_import_row', 'repstm_statement_data', 'rep_data'];
export const MAX_INSERT_BYTES = 3_000_000;
export const connectionOptions = {
  charset: 'utf8mb4', dateStrings: true, supportBigNumbers: true, bigNumberStrings: true, connectTimeout: 10_000,
};

export const log = (message: string) => console.log(`[${new Date().toLocaleTimeString('en-GB')}] ${message}`);
export const argument = (name: string) => process.argv.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3) || '';

export const read = async (connection: mysql.Connection, sql: string, params: unknown[] = []) => {
  const [rows] = await connection.query({ sql, timeout: 170_000 }, params);
  return rows as Row[];
};

export const setSession = async (connection: mysql.Connection) => {
  await connection.query('SET NAMES utf8mb4 COLLATE utf8mb4_unicode_ci');
  await connection.query("SET SESSION time_zone = '+00:00'");
};

export const identity = async (connection: mysql.Connection) => {
  const [row] = await read(connection, 'SELECT @@hostname AS hostname, @@port AS port, @@datadir AS datadir');
  return { hostname: String(row.hostname || ''), port: String(row.port || ''), datadir: String(row.datadir || '') };
};

export const columnsOf = async (connection: mysql.Connection, table: string) => (
  (await connection.query(`SELECT * FROM ${table} LIMIT 0`))[1].map((field) => field.name)
);

/** One checksum over every column of a row; it reads the same on MariaDB and MySQL. */
export const rowChecksumSql = (columns: string[]) => (
  `CRC32(CONCAT_WS(0x1F, ${columns.map((name) => `COALESCE(CAST(\`${name}\` AS BINARY), '~')`).join(', ')}))`
);

export const fingerprint = async (connection: mysql.Connection, table: string) => {
  const columns = (await columnsOf(connection, table)).sort();
  const [row] = await read(connection, `SELECT COUNT(*) AS n, MAX(id) AS last_id, SUM(${rowChecksumSql(columns)}) AS checksum FROM ${table}`);
  return `${row.n} แถว / id ${row.last_id} / ${row.checksum}`;
};

export const toSqlValue = (value: unknown) => (
  value !== null && typeof value === 'object' && !Buffer.isBuffer(value) ? JSON.stringify(value) : value
);

/** Inserts rows in packets of a safe size. */
export const insertRows = async (connection: mysql.Connection, table: string, columns: string[], rows: Row[], suffix = '') => {
  const insert = `INSERT INTO ${table} (${columns.map((name) => `\`${name}\``).join(', ')}) VALUES ? ${suffix}`;
  let chunk: unknown[][] = []; let bytes = 0;
  const flush = async () => {
    if (chunk.length > 0) await connection.query(insert, [chunk]);
    chunk = []; bytes = 0;
  };
  for (const row of rows) {
    const values = columns.map((name) => toSqlValue(row[name]));
    const size = values.reduce<number>((sum, value) => sum + (value == null ? 4 : Buffer.byteLength(String(value)) + 4), 0);
    if (bytes + size > MAX_INSERT_BYTES) await flush();
    chunk.push(values); bytes += size;
  }
  await flush();
};
