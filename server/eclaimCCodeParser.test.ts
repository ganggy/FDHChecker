import assert from 'node:assert/strict';
import test from 'node:test';
import {
  groupEclaimRows,
  parseEclaimFileTextOrWorkbook,
  parseEclaimHtmlTable,
  parseEclaimMatrixRows,
} from '../src/utils/eclaimCCodeParser.js';

const SYNTHETIC_HTML_EXPORT = `
<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel">
<head><meta http-equiv="Content-Type" content="text/html; charset=UTF-8"></head>
<body>
<table>
<thead>
<tr>
<th>row</th><th>EClaim No</th><th>ประเภทผู้ป่วย</th><th>สิทธิประโยชน์</th><th>หมายเลขบัตร</th><th>ชื่อผู้ป่วย</th><th>เลขบัตรประจำตัวผู้ป่วย(HN)</th><th>บัตรประจำตัวผู้ป่วยใน (AN)</th><th>วันที่เข้ารับบริการ</th><th>เวลารับบริการ</th><th>วันที่จำหน่าย</th><th>เวลาจำหน่าย</th><th>สถานะข้อมูล</th><th>ชื่อผู้บันทึกเบิกชดเชย</th><th>Tran ID</th><th>ค่าใช้จ่ายสูง</th><th>ยอดเรียกเก็บ</th><th>REP</th><th>STM</th><th>SEQ</th><th>รายละเอียดการตรวจสอบ</th><th>Deny/Warning</th><th>Channel</th>
</tr>
</thead>
<tbody>
<tr><td>1</td><td>EC-TEST-001</td><td>1</td><td>UCS</td><td>1100100000001</td><td>นาย ทดสอบ หนึ่ง</td><td>HN00001</td><td>null</td><td>2026-12-15</td><td>08:00:00</td><td>null</td><td>null</td><td>3</td><td>ผู้บันทึก ก</td><td>8000001</td><td>0</td><td>1500</td><td>691200100</td><td>null</td><td>691215000001</td><td>514</td><td></td><td>FDH</td></tr>
<tr><td>2</td><td>EC-TEST-002</td><td>1</td><td>UCS</td><td>1100100000002</td><td>นาง ทดสอบ สอง</td><td>HN00002</td><td>null</td><td>2026-12-15</td><td>09:00:00</td><td>null</td><td>null</td><td>3</td><td>ผู้บันทึก ก</td><td>8000002</td><td>0</td><td>240.5</td><td>691200100</td><td>null</td><td>691215000002</td><td>DENY</td><td>D936, D936, D936</td><td>FDH</td></tr>
<tr><td>3</td><td>EC-TEST-003</td><td>2</td><td>UCS</td><td>1100100000003</td><td>ด.ช. ทดสอบ สาม</td><td>HN00003</td><td>AN690001</td><td>2026-12-14</td><td>10:00:00</td><td>2026-12-15</td><td>14:00:00</td><td>3</td><td>ผู้บันทึก ข</td><td>8000003</td><td>0</td><td>4200</td><td>691200088</td><td>null</td><td>null</td><td>239,756</td><td></td><td>FDH</td></tr>
</tbody>
</table>
</body>
</html>
`;

test('parseEclaimHtmlTable parses OPD, DENY with duplicate warning codes, and IPD rows', () => {
  const rows = parseEclaimHtmlTable(SYNTHETIC_HTML_EXPORT);
  assert.equal(rows.length, 3);

  assert.equal(rows[0].patientType, 'OPD');
  assert.equal(rows[0].seq, '691215000001');
  assert.equal(rows[0].an, null);
  assert.equal(rows[0].claimAmount, 1500);
  assert.equal(rows[0].primaryGroupKey, '514');

  assert.equal(rows[1].patientType, 'OPD');
  assert.deepEqual(rows[1].denyCodes, ['D936']);
  assert.equal(rows[1].primaryGroupKey, 'DENY:D936');
  assert.equal(rows[1].primaryGroupLabel, 'DENY (D936)');

  assert.equal(rows[2].patientType, 'IPD');
  assert.equal(rows[2].an, 'AN690001');
  assert.equal(rows[2].seq, null);
  assert.equal(rows[2].dchdate, '2026-12-15');
  assert.equal(rows[2].primaryGroupKey, '239,756');
});

test('parseEclaimFileTextOrWorkbook and parseEclaimMatrixRows handle Excel matrix exports', () => {
  const matrix = [
    ['รายงานรายการติด C จากระบบ e-Claim'],
    ['row', 'EClaim No', 'ประเภทผู้ป่วย', 'สิทธิประโยชน์', 'หมายเลขบัตร', 'ชื่อผู้ป่วย', 'เลขบัตรประจำตัวผู้ป่วย(HN)', 'บัตรประจำตัวผู้ป่วยใน (AN)', 'วันที่เข้ารับบริการ', 'ยอดเรียกเก็บ', 'REP', 'SEQ', 'รายละเอียดการตรวจสอบ', 'Deny/Warning'],
    [1, 'EC-MAT-01', '1', 'UCS', '1100100000011', 'นาย เมทริกซ์ หนึ่ง', 'HN00101', 'null', '2026-12-10', '870.00', '691200088', '6912100001', '756', ''],
    [2, 'EC-MAT-02', '1', 'UCS', '1100100000012', 'นาง เมทริกซ์ สอง', 'HN00102', 'null', '2026-12-10', '870.00', '691200088', '6912100002', '756', ''],
  ];

  const rows = parseEclaimFileTextOrWorkbook(null, matrix);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].primaryGroupKey, '756');
  assert.equal(rows[1].hn, 'HN00102');

  const direct = parseEclaimMatrixRows(matrix);
  assert.equal(direct.length, 2);
});

test('groupEclaimRows aggregates counts, OPD/IPD splits, and totals by error_group, rep, and patient_type', () => {
  const rows = parseEclaimHtmlTable(SYNTHETIC_HTML_EXPORT);
  const extraHtml = SYNTHETIC_HTML_EXPORT.replace('EC-TEST-001', 'EC-TEST-004').replace('691215000001', '691215000004');
  const combined = [
    ...rows,
    parseEclaimHtmlTable(extraHtml)[0],
  ];
  // ensure distinct rowKey for combined test row
  combined[3] = { ...combined[3], rowKey: 'EC-TEST-004|OPD|691215000004|1' };

  const byError = groupEclaimRows(combined, 'error_group');
  assert.equal(byError[0].key, '514');
  assert.equal(byError[0].count, 2);
  assert.equal(byError[0].opdCount, 2);
  assert.equal(byError[0].ipdCount, 0);
  assert.equal(byError[0].totalAmount, 3000);

  const byRep = groupEclaimRows(combined, 'rep');
  assert.equal(byRep[0].key, '691200100');
  assert.equal(byRep[0].count, 3);

  const byType = groupEclaimRows(combined, 'patient_type');
  assert.equal(byType.find((g) => g.key === 'OPD')?.count, 3);
  assert.equal(byType.find((g) => g.key === 'IPD')?.count, 1);
});
