import type { HospitalConnection } from './hospitalDatabase.js';

export interface IpdWalkinItem {
  hos_guid: string;
  an: string;
  vn: string;
  hn: string;
  icode: string;
  item_name: string;
  rxdate: string;
  qty: number;
  unitprice: number;
  sum_price: number;
}

/** จำนวนสูงสุดที่ยืนยันลบได้ต่อครั้ง */
export const MAX_IPD_WALKIN_DELETE = 1000;

/**
 * Check if a given code / icode corresponds to a WALKIN service item
 */
export const isWalkinAdpItem = (code?: unknown, icode?: unknown, walkinIcode?: unknown): boolean => {
  const c = String(code ?? '').trim().toUpperCase();
  const ic = String(icode ?? '').trim().toUpperCase();
  const targetWalkinIcode = String(walkinIcode ?? '').trim().toUpperCase();
  return c === 'WALKIN'
    || c.includes('WALKIN')
    || (Boolean(targetWalkinIcode) && (ic === targetWalkinIcode || c === targetWalkinIcode));
};

/**
 * Filters out WALKIN records from ADP rows for IPD admissions
 */
export const filterIpdWalkinFromAdp = <T extends Record<string, unknown>>(
  rows: T[],
  options?: { isIpdExport?: boolean; walkinIcode?: string }
): T[] => {
  return rows.filter((row) => {
    const an = String(row.AN ?? '').trim();
    const code = String(row.CODE ?? '');
    const icode = String(row._ICODE ?? row.ICODE ?? '');
    const isIpd = Boolean(options?.isIpdExport || an);
    if (isIpd && isWalkinAdpItem(code, icode, options?.walkinIcode)) {
      return false;
    }
    return true;
  });
};

type QueryConnection = Pick<HospitalConnection, 'query'>;

/** รหัสรายการ WALKIN ทั้งหมดของโรงพยาบาล รวมรหัส uc_walkin_icode ที่ตั้งไว้ในหน้าตั้งค่า */
export const listWalkinIcodes = async (connection: QueryConnection, configuredIcode: string): Promise<string[]> => {
  const [rows] = await connection.query(`
    SELECT icode FROM s_drugitems WHERE nhso_adp_code = 'WALKIN' OR UPPER(name) LIKE '%WALKIN%'
    UNION
    SELECT icode FROM nondrugitems WHERE nhso_adp_code = 'WALKIN' OR UPPER(name) LIKE '%WALKIN%'
  `);
  const codes = [configuredIcode, ...(rows as Array<{ icode: unknown }>).map((row) => row.icode)];
  return Array.from(new Set(codes.map((code) => String(code ?? '').trim()).filter(Boolean)));
};

/** เงื่อนไขต่อท้าย JOIN เพื่อไม่ให้รายการ WALKIN เข้าแฟ้มส่งออกผู้ป่วยใน */
export const excludeIcodesSql = (alias: string, icodes: string[]): string => {
  const safe = icodes.filter((code) => /^[A-Za-z0-9_-]+$/.test(code));
  return safe.length > 0 ? ` AND COALESCE(${alias}.icode, '') NOT IN (${safe.map((code) => `'${code}'`).join(', ')})` : '';
};

const selectIpdWalkinItems = async (connection: QueryConnection, configuredIcode: string, condition: string, params: unknown[]): Promise<IpdWalkinItem[]> => {
  const icodes = await listWalkinIcodes(connection, configuredIcode);
  if (icodes.length === 0) return [];
  const [rows] = await connection.query(`
    SELECT opi.hos_guid, opi.an, opi.vn, opi.hn, opi.icode, opi.qty, opi.unitprice, opi.sum_price,
           DATE_FORMAT(opi.rxdate, '%Y-%m-%d') AS rxdate,
           COALESCE(sd.name, nd.name, opi.icode) AS item_name
    FROM opitemrece opi
    LEFT JOIN s_drugitems sd ON sd.icode = opi.icode
    LEFT JOIN nondrugitems nd ON nd.icode = opi.icode
    WHERE opi.icode IN (${icodes.map(() => '?').join(',')})
      AND ${condition}
    ORDER BY opi.an, opi.vn
  `, [...icodes, ...params]);
  return (rows as Array<Record<string, unknown>>).map((row) => ({
    hos_guid: String(row.hos_guid || ''),
    an: String(row.an || ''),
    vn: String(row.vn || ''),
    hn: String(row.hn || ''),
    icode: String(row.icode || ''),
    item_name: String(row.item_name || ''),
    rxdate: String(row.rxdate || ''),
    qty: Number(row.qty || 0),
    unitprice: Number(row.unitprice || 0),
    sum_price: Number(row.sum_price || 0),
  }));
};

/** อ่านอย่างเดียว: รายการ WALKIN ของผู้ป่วยในที่รับไว้หรือจำหน่ายในช่วงวันที่ */
export const findIpdWalkinItems = (connection: QueryConnection, configuredIcode: string, startDate: string, endDate: string): Promise<IpdWalkinItem[]> => {
  const stays = 'FROM ipt WHERE regdate BETWEEN ? AND ? OR dchdate BETWEEN ? AND ?';
  const range = [startDate, endDate, startDate, endDate];
  return selectIpdWalkinItems(
    connection,
    configuredIcode,
    `(opi.an IN (SELECT an ${stays}) OR opi.vn IN (SELECT vn ${stays}))`,
    [...range, ...range],
  );
};

/**
 * ลบเฉพาะรายการที่ผู้ใช้เห็นและยืนยันแล้ว โดยตรวจซ้ำว่ายังเป็นรายการ WALKIN ของผู้ป่วยใน
 * ต้องเก็บสำเนาลง z_fdh_ipd_walkin_delete_audit ได้ก่อน ถ้าเก็บไม่ได้จะไม่ลบ
 */
export const deleteIpdWalkinItems = async (
  connection: HospitalConnection,
  configuredIcode: string,
  hosGuids: string[],
  actor: string,
): Promise<{ deletedCount: number }> => {
  const guids = Array.from(new Set(hosGuids.map((guid) => guid.trim()).filter(Boolean)));
  if (guids.length === 0 || guids.length > MAX_IPD_WALKIN_DELETE) {
    throw new Error(`ต้องระบุรายการที่จะลบ 1-${MAX_IPD_WALKIN_DELETE} รายการ`);
  }
  const items = await selectIpdWalkinItems(
    connection,
    configuredIcode,
    `opi.hos_guid IN (${guids.map(() => '?').join(',')})
      AND (TRIM(COALESCE(opi.an, '')) <> '' OR EXISTS (SELECT 1 FROM ipt WHERE ipt.vn = opi.vn))`,
    guids,
  );
  if (items.length === 0) return { deletedCount: 0 };

  await connection.query(`
    CREATE TABLE IF NOT EXISTS z_fdh_ipd_walkin_delete_audit (
      id INT AUTO_INCREMENT PRIMARY KEY,
      hos_guid VARCHAR(50) NULL,
      an VARCHAR(15) NULL,
      vn VARCHAR(15) NULL,
      hn VARCHAR(15) NULL,
      icode VARCHAR(10) NULL,
      item_name VARCHAR(250) NULL,
      unitprice DECIMAL(10,2) NULL,
      sum_price DECIMAL(10,2) NULL,
      qty INT NULL,
      deleted_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      deleted_by VARCHAR(100) DEFAULT 'system_auto_ipd_clean',
      INDEX idx_an (an),
      INDEX idx_vn (vn)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `);
  await connection.beginTransaction();
  try {
    for (const item of items) {
      await connection.query(
        `INSERT INTO z_fdh_ipd_walkin_delete_audit (hos_guid, an, vn, hn, icode, item_name, unitprice, sum_price, qty, deleted_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [item.hos_guid, item.an || null, item.vn || null, item.hn || null, item.icode, item.item_name, item.unitprice, item.sum_price, item.qty, actor.slice(0, 100)],
      );
    }
    const [result] = await connection.query(
      `DELETE FROM opitemrece WHERE hos_guid IN (${items.map(() => '?').join(',')})`,
      items.map((item) => item.hos_guid),
    );
    await connection.commit();
    return { deletedCount: Number((result as { affectedRows?: number }).affectedRows || 0) };
  } catch (error) {
    await connection.rollback();
    throw error;
  }
};
