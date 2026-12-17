import fs from 'node:fs';
import { getUTFConnection, closeDatabasePools } from '../../server/db.ts';

async function main() {
  const conn = await getUTFConnection();
  try {
    const [incomes] = await conn.query('SELECT income, name FROM income ORDER BY income');
    const [nd] = await conn.query(`
      SELECT n.icode, n.name, n.income, i.name AS income_name,
             n.billcode, n.nhso_adp_code, n.moph_price_item_code,
             n.price, n.price2, n.price3,
             n.ipd_price, n.ipd_price2, n.ipd_price3,
             n.istatus,
             (SELECT COUNT(*) FROM er_oper_code e WHERE e.icode = n.icode) AS er_cnt,
             (SELECT COUNT(*) FROM lab_items l WHERE l.icode = n.icode) AS lab_cnt,
             (SELECT COUNT(*) FROM xray_items x WHERE x.icode = n.icode) AS xray_cnt,
             (SELECT COUNT(*) FROM dttm d WHERE d.icode = n.icode) AS dttm_cnt,
             (SELECT COUNT(*) FROM ipt_oper_code ip WHERE ip.icode = n.icode) AS ipt_cnt
      FROM nondrugitems n
      LEFT JOIN income i ON n.income = i.income
      ORDER BY n.income, n.icode
    `);

    const outDir = 'd:/fdh_migrade/tools/hosxp-price-reviewer';
    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(
      `${outDir}/hosxp_snapshot.json`,
      JSON.stringify({ generatedAt: new Date().toISOString(), incomes, nondrugitems: nd }, null, 2),
      'utf8'
    );
    console.log(`Exported ${(nd as any[]).length} nondrugitems and ${(incomes as any[]).length} incomes.`);
  } finally {
    conn.release();
    await closeDatabasePools();
  }
}

main().catch((err) => {
  console.error('ERR:', err.message);
  process.exit(1);
});
