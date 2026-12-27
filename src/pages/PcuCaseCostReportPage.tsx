import React, { useState, useEffect, useCallback, useMemo } from 'react';
import * as XLSX from 'xlsx';
import { ArTabs, Metric, Metrics } from '../components/ArPage';
import { NetworkNav, OfflineNotice, PcuDrillDialog, type DrillTarget } from '../components/NetworkFinanceParts';
import { Field, Notice, WorkHead } from '../components/WorkPage';
import { useHospitalProfile } from '../hooks/useHospitalProfile';
import { baht, count, DRUG_CATEGORIES, type DrugCategory } from '../utils/networkFinance';

export interface HerbalMasterItem {
  id: number;
  name: string;
  size: string;
  cost: number;
  unitCost: number;
  keywords: string[];
  category?: 'herbal' | 'iron_folic';
  monthlyRateNote?: string;
}

export interface PcuHerbalSummary {
  pcu_code: string;
  pcu_name: string;
  host_ip: string;
  is_online: boolean;
  total_dispense_count: number;
  total_dispensed_qty: number;
  total_drug_cost: number;
  total_charge_amt: number;
  hsub_claim_amt: number;
  hsub_hc_drug: number;
  hsub_total_paid: number;
  item_breakdown: Array<{
    herbal_id: number;
    herbal_name: string;
    size: string;
    cost_price: number;
    dispense_count: number;
    dispensed_qty: number;
    total_cost: number;
    total_charge: number;
    category?: string;
  }>;
}

export interface PcuHerbalResponse {
  period: { startDate: string; endDate: string };
  grand_total: {
    total_dispense_count: number;
    total_dispensed_qty: number;
    total_drug_cost: number;
    total_charge_amt: number;
    hsub_claim_amt: number;
    hsub_hc_drug: number;
    hsub_total_paid: number;
    gross_profit: number;
    payable_profit: number;
  };
  pcus: PcuHerbalSummary[];
  master_items: HerbalMasterItem[];
}

export const PcuCaseCostReportPage: React.FC = () => {
  const { network } = useHospitalProfile();
  const [data, setData] = useState<PcuHerbalResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  // Filters
  const [selectedHcode, setSelectedHcode] = useState<string>('all');
  const [selectedCategory, setSelectedCategory] = useState<DrugCategory>('all');
  const [startDate, setStartDate] = useState<string>('2025-10-01');
  const [endDate, setEndDate] = useState<string>('2026-10-31');
  const [searchTerm, setSearchTerm] = useState<string>('');

  // View Mode: 'matrix' (ตารางเปรียบเทียบ รพ.สต. ในเครือข่าย) | 'pcu_detail' (ตารางแยกตาม รพ.สต.)
  const [viewMode, setViewMode] = useState<'matrix' | 'pcu_detail'>('matrix');

  const [drill, setDrill] = useState<DrillTarget | null>(null);

  // Load Data
  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({
        startDate,
        endDate,
        category: selectedCategory,
      });
      if (selectedHcode !== 'all') {
        params.append('hcode', selectedHcode);
      }
      const res = await fetch(`/api/pcu-herbal/summary?${params.toString()}`);
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'ไม่สามารถโหลดข้อมูลจำนวนเคสและราคาทุนได้');
      }
      setData(json.data);
    } catch (err: any) {
      setData(null);
      setError(err.message || 'เกิดข้อผิดพลาดในการโหลดข้อมูล');
    } finally {
      setLoading(false);
    }
  }, [startDate, endDate, selectedHcode, selectedCategory]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  // Filter master items based on search term and category
  const filteredMasterItems = useMemo(() => {
    if (!data?.master_items) return [];
    return data.master_items.filter((item) => {
      const matchCat =
        selectedCategory === 'all' ||
        (selectedCategory === 'iron_folic' && item.category === 'iron_folic') ||
        (selectedCategory === 'herbal' && item.category !== 'iron_folic');
      const matchSearch =
        !searchTerm.trim() ||
        item.name.toLowerCase().includes(searchTerm.toLowerCase().trim()) ||
        item.keywords.some((k) => k.toLowerCase().includes(searchTerm.toLowerCase().trim()));
      return matchCat && matchSearch;
    });
  }, [data?.master_items, selectedCategory, searchTerm]);

  // Build matrix map for each herbal item across PCUs
  // Map: herbal_id -> Map: pcu_code -> { dispense_count, dispensed_qty, total_cost }
  const matrixData = useMemo(() => {
    const itemPcuMap = new Map<number, Map<string, { count: number; qty: number; cost: number }>>();
    if (!data?.pcus) return itemPcuMap;

    for (const pcu of data.pcus) {
      for (const item of pcu.item_breakdown) {
        if (!itemPcuMap.has(item.herbal_id)) {
          itemPcuMap.set(item.herbal_id, new Map());
        }
        const pcuMap = itemPcuMap.get(item.herbal_id)!;
        pcuMap.set(pcu.pcu_code, {
          count: item.dispense_count,
          qty: item.dispensed_qty,
          cost: item.total_cost,
        });
      }
    }
    return itemPcuMap;
  }, [data?.pcus]);

  // Total summary across 5 PCUs
  const grandTotals = useMemo(() => {
    if (!data?.pcus) return { count: 0, qty: 0, cost: 0, avgCost: 0 };
    const count = data.pcus.reduce((a, b) => a + b.total_dispense_count, 0);
    const qty = data.pcus.reduce((a, b) => a + b.total_dispensed_qty, 0);
    const cost = Math.round(data.pcus.reduce((a, b) => a + b.total_drug_cost, 0) * 100) / 100;
    const avgCost = count > 0 ? Math.round((cost / count) * 100) / 100 : 0;
    return { count, qty, cost, avgCost };
  }, [data?.pcus]);

  // Export to Excel
  const handleExportExcel = () => {
    if (!data) return;

    // Sheet 1: Matrix View (รายการยา x รพ.สต. ในเครือข่าย)
    const matrixRows = filteredMasterItems.map((m) => {
      const pcuMap = matrixData.get(m.id) || new Map();
      let totalItemCases = 0;
      let totalItemQty = 0;
      let totalItemCost = 0;

      const row: Record<string, any> = {
        'ลำดับ': m.id,
        'หมวดหมู่': m.category === 'iron_folic' ? 'Triferdine & Folic' : 'ยาสมุนไพร 46 รายการ',
        'รายการยา': m.name,
        'ขนาดบรรจุ': m.size,
        'ราคาทุนต่อหน่วย (บาท)': m.unitCost,
      };

      for (const pcu of data.pcus) {
        const stats = pcuMap.get(pcu.pcu_code) || { count: 0, qty: 0, cost: 0 };
        totalItemCases += stats.count;
        totalItemQty += stats.qty;
        totalItemCost += stats.cost;

        row[`${pcu.pcu_code} (${pcu.pcu_name}) - จำนวน Case`] = stats.count;
        row[`${pcu.pcu_code} (${pcu.pcu_name}) - ปริมาณ (หน่วย)`] = stats.qty;
        row[`${pcu.pcu_code} (${pcu.pcu_name}) - รวมราคาทุน (บาท)`] = Math.round(stats.cost * 100) / 100;
      }

      row['รวมทั้งสิ้น - จำนวน Case'] = totalItemCases;
      row['รวมทั้งสิ้น - ปริมาณ (หน่วย)'] = totalItemQty;
      row['รวมทั้งสิ้น - ราคาทุน (บาท)'] = Math.round(totalItemCost * 100) / 100;

      return row;
    });

    // Sheet 2: สรุปภาพรวม รพ.สต. ในเครือข่าย
    const pcuSummaryRows = data.pcus.map((p) => ({
      'รหัส รพ.สต.': p.pcu_code,
      'ชื่อหน่วยบริการ': p.pcu_name,
      'IP Host': p.host_ip,
      'สถานะการเชื่อมต่อ': p.is_online ? 'ออนไลน์' : 'ออฟไลน์',
      'จำนวน Case ที่จ่ายยา (ครั้ง)': p.total_dispense_count,
      'ปริมาณยาที่จ่ายรวม (หน่วย)': p.total_dispensed_qty,
      'รวมราคาทุนค่ายา (บาท)': p.total_drug_cost,
      'เฉลี่ยราคาทุนต่อ Case (บาท/ครั้ง)': p.total_dispense_count > 0 ? (Math.round((p.total_drug_cost / p.total_dispense_count) * 100) / 100) : 0,
      'สัดส่วน % ของทุนรวม': grandTotals.cost > 0 ? `${(Math.round((p.total_drug_cost / grandTotals.cost) * 1000) / 10)}%` : '0%',
    }));

    const wb = XLSX.utils.book_new();
    const ws1 = XLSX.utils.json_to_sheet(matrixRows);
    const ws2 = XLSX.utils.json_to_sheet(pcuSummaryRows);
    XLSX.utils.book_append_sheet(wb, ws1, 'ตารางเปรียบเทียบตัวยา รพสต');
    XLSX.utils.book_append_sheet(wb, ws2, 'สรุปจำนวนCaseและทุนรายรพสต');

    XLSX.writeFile(wb, `PCU_Case_and_Cost_Report_${selectedCategory}_${startDate}_to_${endDate}.xlsx`);
  };

  const shortName = (name: string) => name.replace('รพ.สต.บ้าน', '').replace('รพ.สต.', '');
  const unitOptions = [...new Map([
    ...network.units.map((unit) => [unit.code, unit.name] as const),
    ...(data?.pcus || []).map((pcu) => [pcu.pcu_code, pcu.pcu_name] as const),
  ])];
  const searching = Boolean(searchTerm.trim());
  // เมื่อค้นหาอยู่ แถวรวมต้องตรงกับยาที่แสดง ไม่ใช่ยอดทุกรายการของหน่วย
  const unitTotals = (pcu: PcuHerbalSummary) => {
    if (!searching) return { count: pcu.total_dispense_count, qty: pcu.total_dispensed_qty, cost: pcu.total_drug_cost };
    const visible = new Set(filteredMasterItems.map((item) => item.id));
    return pcu.item_breakdown.filter((item) => visible.has(item.herbal_id)).reduce(
      (sum, item) => ({ count: sum.count + item.dispense_count, qty: sum.qty + item.dispensed_qty, cost: sum.cost + item.total_cost }),
      { count: 0, qty: 0, cost: 0 },
    );
  };
  const shownTotals = (data?.pcus || []).map(unitTotals).reduce(
    (sum, item) => ({ count: sum.count + item.count, cost: sum.cost + item.cost }),
    { count: 0, cost: 0 },
  );

  return (
    <div className="wp ar-page">
      <WorkHead title="จำนวน Case และทุนยา รพ.สต." subtitle="ดูว่าแต่ละแห่งจ่ายยาอะไร กี่ครั้ง และใช้ทุนเท่าไร">
        <button type="button" className="wp-button" onClick={handleExportExcel} disabled={loading || !data}>ส่งออก Excel</button>
      </WorkHead>
      <NetworkNav current="pcuCaseCost" />

      <section className="wp-panel" aria-label="ตัวกรอง">
        <div className="ar-fields is-first">
          <Field label="หน่วยบริการ">
            <select value={selectedHcode} onChange={(e) => setSelectedHcode(e.target.value)}>
              <option value="all">ทุก รพ.สต.</option>
              {unitOptions.map(([code, name]) => <option key={code} value={code}>{code} {name}</option>)}
            </select>
          </Field>
          <Field label="หมวดยา">
            <select value={selectedCategory} onChange={(e) => setSelectedCategory(e.target.value as DrugCategory)}>
              {DRUG_CATEGORIES.map((item) => <option key={item.key} value={item.key}>{item.label}</option>)}
            </select>
          </Field>
          <Field label="ตั้งแต่วันที่"><input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} /></Field>
          <Field label="ถึงวันที่"><input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} /></Field>
        </div>
      </section>

      {error && <Notice tone="danger" title="โหลดจำนวน Case และทุนไม่สำเร็จ" detail={error} actions={<button type="button" className="wp-button is-small" onClick={loadData}>ลองใหม่</button>} />}
      {!loading && <OfflineNotice units={data?.pcus || []} effect="จำนวน Case และทุนของแห่งเหล่านี้เป็น 0 ยอดรวมจึงต่ำกว่าความจริง" />}
      {loading && <p className="wp-panel wp-empty" role="status">กำลังอ่านข้อมูลจ่ายยาจาก รพ.สต. ...</p>}

      {!loading && data && (
        <>
          <Metrics>
            <Metric label="จำนวน Case" value={count(grandTotals.count)} unit="ครั้ง" note="นับแยกตามรายการยา ผู้ป่วยที่ได้ยาหลายตัวถูกนับหลายครั้ง" />
            <Metric label="ปริมาณยา" value={count(grandTotals.qty)} unit="หน่วย" />
            <Metric label="ทุนยารวม" value={baht(grandTotals.cost)} unit="บาท" />
            <Metric label="ทุนเฉลี่ยต่อ Case" value={baht(grandTotals.avgCost)} unit="บาท" />
          </Metrics>

          <section className="wp-panel" aria-label="สรุปราย รพ.สต.">
            <div className="wp-listbar"><strong>สรุปราย รพ.สต.</strong><span>จำนวนเงินเป็นบาท</span></div>
            <div className="wp-table-wrap">
              <table className="wp-table">
                <thead><tr><th>หน่วยบริการ</th><th className="is-right">Case</th><th className="is-right">ปริมาณ (หน่วย)</th><th className="is-right">ทุนยา</th><th className="is-right">เฉลี่ยต่อ Case</th><th className="is-right">สัดส่วนทุน</th><th>ดูต่อ</th></tr></thead>
                <tbody>
                  {data.pcus.map((pcu) => {
                    const isSelected = selectedHcode === pcu.pcu_code;
                    return (
                      <tr key={pcu.pcu_code}>
                        <td data-label="หน่วยบริการ" className="is-name"><strong>{pcu.pcu_name}</strong><small>{pcu.pcu_code}</small>{!pcu.is_online && <small className="is-danger">ต่อฐานข้อมูลไม่ได้</small>}</td>
                        <td data-label="Case" className="is-right">{count(pcu.total_dispense_count)}</td>
                        <td data-label="ปริมาณ" className="is-right">{count(pcu.total_dispensed_qty)}</td>
                        <td data-label="ทุนยา" className="is-right"><strong>{baht(pcu.total_drug_cost)}</strong></td>
                        <td data-label="เฉลี่ยต่อ Case" className="is-right">{baht(pcu.total_dispense_count > 0 ? pcu.total_drug_cost / pcu.total_dispense_count : 0)}</td>
                        <td data-label="สัดส่วนทุน" className="is-right">{(grandTotals.cost > 0 ? (pcu.total_drug_cost / grandTotals.cost) * 100 : 0).toFixed(1)}%</td>
                        <td data-label="ดูต่อ">
                          <div className="wp-actions">
                            <button type="button" className="wp-button is-small" aria-label={`${isSelected ? 'เลิกกรอง' : 'ดูเฉพาะ'} ${pcu.pcu_name}`} onClick={() => setSelectedHcode(isSelected ? 'all' : pcu.pcu_code)}>{isSelected ? 'ดูทุกแห่ง' : 'ดูแห่งนี้'}</button>
                            <button type="button" className="wp-button is-small" aria-label={`ดูผู้ป่วยของ ${pcu.pcu_name}`} onClick={() => setDrill({ title: 'ผู้ป่วยที่ได้รับยา', units: [{ code: pcu.pcu_code, name: pcu.pcu_name }] })}>ดูรายคน</button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>

          <ArTabs
            label="มุมมองรายการยา"
            value={viewMode}
            onChange={setViewMode}
            items={[{ key: 'matrix', label: 'เทียบยาแต่ละตัวข้าม รพ.สต.' }, { key: 'pcu_detail', label: 'รายการยาของแต่ละแห่ง' }]}
          />
          <section className="wp-panel" aria-label="ค้นหายา">
            <div className="wp-toolbar">
              <input type="search" aria-label="ค้นหายา" placeholder="ชื่อยา เช่น ขมิ้นชัน, ไพล" value={searchTerm} onChange={(e) => setSearchTerm(e.target.value)} />
              <span className="wp-number">{count(filteredMasterItems.length)} รายการยา</span>
            </div>
          </section>
          {filteredMasterItems.length === 0 && <p className="wp-panel wp-empty">ไม่พบยาตามคำค้นนี้</p>}

          {viewMode === 'matrix' && filteredMasterItems.length > 0 && (
            <section className="wp-panel" aria-label="เทียบยาแต่ละตัวข้าม รพ.สต.">
              <div className="wp-listbar"><strong>จำนวน Case และทุน (บาท)</strong><span>กดจำนวน Case เพื่อดูรายชื่อผู้ป่วย</span></div>
              <div className="wp-table-wrap">
                <table className="wp-table nf-matrix">
                  <thead>
                    <tr>
                      <th>รายการยา</th>
                      <th className="is-right">ทุน/หน่วย</th>
                      {data.pcus.map((p) => <th key={p.pcu_code} className="is-right">{shortName(p.pcu_name)}<small>{p.pcu_code}</small></th>)}
                      <th className="is-right">รวม</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredMasterItems.map((item) => {
                      const stats = data.pcus.map((p) => ({ pcu: p, ...(matrixData.get(item.id)?.get(p.pcu_code) || { count: 0, qty: 0, cost: 0 }) }));
                      const used = stats.filter((stat) => stat.count > 0);
                      return (
                        <tr key={item.id}>
                          <td data-label="รายการยา" className="is-name"><strong>{item.name}</strong><small>ขนาด {item.size}{item.category === 'iron_folic' && ' · เหล็กและโฟลิก'}</small></td>
                          <td data-label="ทุน/หน่วย" className="is-right">{item.unitCost.toFixed(item.unitCost < 1 ? 4 : 2)}</td>
                          {stats.map((stat) => (
                            <td key={stat.pcu.pcu_code} data-label={shortName(stat.pcu.pcu_name)} className="is-right">
                              {stat.count > 0 ? (
                                <>
                                  <button type="button" className="wp-link" aria-label={`ดูผู้ป่วยที่ได้ ${item.name} ที่ ${stat.pcu.pcu_name} ${count(stat.count)} Case`} onClick={() => setDrill({ title: `${item.name} (ขนาด ${item.size})`, herbalId: item.id, units: [{ code: stat.pcu.pcu_code, name: stat.pcu.pcu_name }] })}>{count(stat.count)}</button>
                                  <small>{baht(stat.cost)}</small>
                                </>
                              ) : '-'}
                            </td>
                          ))}
                          <td data-label="รวม" className="is-right"><strong>{count(used.reduce((sum, stat) => sum + stat.count, 0))}</strong><small>{baht(used.reduce((sum, stat) => sum + stat.cost, 0))}</small></td>
                        </tr>
                      );
                    })}
                  </tbody>
                  <tfoot>
                    <tr>
                      <td>รวม {count(filteredMasterItems.length)} รายการ</td>
                      <td className="is-empty" />
                      {data.pcus.map((p) => {
                        const total = unitTotals(p);
                        return <td key={p.pcu_code} data-label={shortName(p.pcu_name)} className="is-right"><span>{count(total.count)}</span><small>{baht(total.cost)}</small></td>;
                      })}
                      <td data-label="รวม" className="is-right"><span>{count(shownTotals.count)}</span><small>{baht(shownTotals.cost)}</small></td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </section>
          )}

          {viewMode === 'pcu_detail' && filteredMasterItems.length > 0 && data.pcus.map((pcu) => {
            const visible = new Set(filteredMasterItems.map((item) => item.id));
            const items = pcu.item_breakdown.filter((item) => item.dispense_count > 0 && visible.has(item.herbal_id));
            const total = unitTotals(pcu);
            return (
              <section key={pcu.pcu_code} className="wp-panel" aria-label={pcu.pcu_name}>
                <div className="ar-panel-head"><div><h2>{pcu.pcu_name}</h2><p>{pcu.pcu_code} · จ่ายยา {count(items.length)} รายการ</p></div></div>
                {items.length === 0 ? <p className="wp-empty">ไม่มียาที่จ่ายตามเงื่อนไขนี้</p> : (
                  <div className="wp-table-wrap">
                    <table className="wp-table">
                      <thead><tr><th>รายการยา</th><th className="is-right">ทุน/ขนาดบรรจุ</th><th className="is-right">Case</th><th className="is-right">ปริมาณ (หน่วย)</th><th className="is-right">ทุนรวม (บาท)</th><th className="is-right">สัดส่วนทุน</th></tr></thead>
                      <tbody>
                        {items.map((item) => (
                          <tr key={item.herbal_id}>
                            <td data-label="รายการยา" className="is-name"><strong>{item.herbal_name}</strong><small>ขนาด {item.size}</small></td>
                            <td data-label="ทุน/บรรจุ" className="is-right">{baht(item.cost_price)}</td>
                            <td data-label="Case" className="is-right"><button type="button" className="wp-link" aria-label={`ดูผู้ป่วยที่ได้ ${item.herbal_name} ที่ ${pcu.pcu_name} ${count(item.dispense_count)} Case`} onClick={() => setDrill({ title: `${item.herbal_name} (ขนาด ${item.size})`, herbalId: item.herbal_id, units: [{ code: pcu.pcu_code, name: pcu.pcu_name }] })}>{count(item.dispense_count)}</button></td>
                            <td data-label="ปริมาณ" className="is-right">{count(item.dispensed_qty)}</td>
                            <td data-label="ทุนรวม" className="is-right">{baht(item.total_cost)}</td>
                            <td data-label="สัดส่วนทุน" className="is-right">{(pcu.total_drug_cost > 0 ? (item.total_cost / pcu.total_drug_cost) * 100 : 0).toFixed(1)}%</td>
                          </tr>
                        ))}
                      </tbody>
                      <tfoot>
                        <tr>
                          <td>รวม</td>
                          <td className="is-empty" />
                          <td data-label="Case" className="is-right">{count(total.count)}</td>
                          <td data-label="ปริมาณ" className="is-right">{count(total.qty)}</td>
                          <td data-label="ทุนรวม" className="is-right">{baht(total.cost)}</td>
                          <td className="is-empty" />
                        </tr>
                      </tfoot>
                    </table>
                  </div>
                )}
              </section>
            );
          })}
        </>
      )}

      {drill && <PcuDrillDialog target={drill} startDate={startDate} endDate={endDate} category={selectedCategory} onClose={() => setDrill(null)} />}
    </div>
  );
};
