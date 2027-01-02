// บริการเชื่อมต่อฐานข้อมูล HOSxP
import type { CheckRecord } from '../mockData';

// ฟังก์ชันเชื่อมต่อและดึงข้อมูล HOSxP
export const fetchHOSxPData = async (
  fundType?: string,
  startDate?: string,
  endDate?: string,
  signal?: AbortSignal
): Promise<CheckRecord[]> => {
  try {
    // ตั้งค่า API endpoint สำหรับเรียกข้อมูลจากฐานข้อมูล HOSxP
    const params = new URLSearchParams();
    if (fundType) params.append('fund', fundType);
    if (startDate) params.append('startDate', startDate);
    if (endDate) params.append('endDate', endDate);

    // เรียก API backend ที่เชื่อมต่อ HOSxP
    const response = await fetch(`/api/hosxp/checks?${params.toString()}`, {
      method: 'GET',
      headers: {
        'Content-Type': 'application/json',
      },
      signal,
    });

    if (!response.ok) {
      throw new Error(`API Error: ${response.statusText}`);
    }

    const data = await response.json();
    return data;
  } catch (error) {
    if (!signal?.aborted) console.error('Error fetching HOSxP data:', error);
    throw error;
  }
};

// ฟังก์ชันดึงข้อมูลรายการใบเสร็จจาก opitemrece
export const fetchReceiptData = async (vn: string, an?: string) => {
  try {
    console.log(`🧾 Fetching receipt data for VN: ${vn} from opitemrece table`);

    const response = await fetch(`/api/hosxp/receipt/${encodeURIComponent(vn)}${an ? '?an=' + encodeURIComponent(an) : ''}`, {
      method: 'GET',
      headers: {
        'Content-Type': 'application/json',
      },
    });

    if (!response.ok) {
      throw new Error(`Receipt API Error: ${response.statusText}`);
    }

    const data = await response.json();

    return data;
  } catch (error) {
    console.error('Error fetching receipt data:', error);
    throw error;
  }
};

// ฟังก์ชันดึงข้อมูลการวินิจฉัยและหัตถการ
export interface VisitClinicalData {
  warnings?: string[];
  clinical: { cc?: string; hpi?: string };
  diagnoses: Array<{ code?: string; name?: string; type?: string; category?: string }>;
  procedures: Array<{ code?: string; name?: string; type?: string; category?: string }>;
}

export const fetchDiagsAndProceduresData = async (vn: string, an?: string) => {
  try {
    const response = await fetch(`/api/hosxp/visit/${encodeURIComponent(vn)}/diags${an ? '?an=' + encodeURIComponent(an) : ''}`, {
      method: 'GET',
      headers: {
        'Content-Type': 'application/json',
      },
    });

    if (!response.ok) {
      throw new Error(`API Error: ${response.statusText}`);
    }

    const data = await response.json();
    return data as { success: boolean; data: VisitClinicalData };
  } catch (error) {
    console.error('Error fetching diags and procedures data:', error);
    throw error;
  }
};

// ฟังก์ชันดึงข้อมูลค่าบริการ ADP Code
export const fetchServiceADPData = async (vn: string, an?: string) => {
  try {
    const response = await fetch(`/api/hosxp/services/${encodeURIComponent(vn)}${an ? '?an=' + encodeURIComponent(an) : ''}`, {
      method: 'GET',
      headers: {
        'Content-Type': 'application/json',
      },
    });

    if (!response.ok) {
      throw new Error(`API Error: ${response.statusText}`);
    }

    const data = await response.json();
    return data;
  } catch (error) {
    console.error('Error fetching service ADP data:', error);
    throw error;
  }
};

// ฟังก์ชันดึงข้อมูลยาและการรักษา  
export const fetchPrescriptionData = async (vn: string, an?: string) => {
  try {
    const response = await fetch(`/api/hosxp/prescriptions/${encodeURIComponent(vn)}${an ? '?an=' + encodeURIComponent(an) : ''}`, {
      method: 'GET',
      headers: {
        'Content-Type': 'application/json',
      },
    });

    if (!response.ok) {
      throw new Error(`API Error: ${response.statusText}`);
    }

    const data = await response.json();
    return data;
  } catch (error) {
    console.error('Error fetching prescription data:', error);
    throw error;
  }
};

// ฟังก์ชันดึงข้อมูลผู้ป่วย
export const fetchPatientData = async (hn: string) => {
  try {
    const response = await fetch(`/api/hosxp/patients/${hn}`, {
      method: 'GET',
      headers: {
        'Content-Type': 'application/json',
      },
    });

    if (!response.ok) {
      throw new Error(`API Error: ${response.statusText}`);
    }

    return await response.json();
  } catch (error) {
    console.error(`Error fetching patient data for HN ${hn}:`, error);
    throw error;
  }
};

// ฟังก์ชันดึงข้อมูลรายการบริการ
export const fetchServiceData = async (serviceCode: string) => {
  try {
    const response = await fetch(`/api/hosxp/services/${serviceCode}`, {
      method: 'GET',
      headers: {
        'Content-Type': 'application/json',
      },
    });

    if (!response.ok) {
      throw new Error(`API Error: ${response.statusText}`);
    }

    return await response.json();
  } catch (error) {
    console.error(`Error fetching service data:`, error);
    throw error;
  }
};

// ฟังก์ชันดึงข้อมูลยา
export const fetchDrugData = async (drugCode: string) => {
  try {
    const response = await fetch(`/api/hosxp/drugs/${drugCode}`, {
      method: 'GET',
      headers: {
        'Content-Type': 'application/json',
      },
    });

    if (!response.ok) {
      throw new Error(`API Error: ${response.statusText}`);
    }

    return await response.json();
  } catch (error) {
    console.error(`Error fetching drug data:`, error);
    throw error;
  }
};

// ฟังก์ชันตรวจสอบความสมบูรณ์ของข้อมูล
export const validateCheckData = async (checkRecord: CheckRecord): Promise<{ valid: boolean; issues: string[] }> => {
  const issues: string[] = [];

  try {
    // ตรวจสอบข้อมูลพื้นฐาน
    if (!checkRecord.hn) {
      issues.push('ขาดเลขประจำตัวผู้ป่วย (HN)');
    }

    if (!checkRecord.patientName) {
      issues.push('ขาดชื่อผู้ป่วย');
    }

    if (!checkRecord.fund) {
      issues.push('ขาดข้อมูลกองทุน');
    }

    // ตรวจสอบราคา (ถ้ามี)
    if (checkRecord.price && checkRecord.price < 0) {
      issues.push('ราคาไม่ถูกต้อง');
    }

    return {
      valid: issues.length === 0,
      issues,
    };
  } catch (error) {
    console.error('Error validating check data:', error);
    return {
      valid: false,
      issues: ['เกิดข้อผิดพลาดในการตรวจสอบข้อมูล'],
    };
  }
};

// ฟังก์ชันเชื่อมต่อฐานข้อมูล rcmdb (สำหรับข้อมูล REP/STM/INV)
export const fetchRcmdbData = async (
  dataType: 'REP' | 'STM' | 'INV',
  limit = 200,
  visit: { vn?: string | null; an?: string | null; hn?: string | null } = {},
) => {
  try {
    const params = new URLSearchParams();
    params.set('limit', String(limit));
    if (visit.vn || visit.an || visit.hn) params.set('visitOnly', 'true');
    if (visit.vn) params.set('vn', visit.vn);
    if (visit.an) params.set('an', visit.an);

    const response = await fetch(`/api/repstm/${dataType}?${params.toString()}`, {
      method: 'GET',
      headers: {
        'Content-Type': 'application/json',
      },
    });

    if (!response.ok) {
      throw new Error(`API Error: ${response.statusText}`);
    }

    return await response.json();
  } catch (error) {
    console.error(`Error fetching rcmdb data (${dataType}):`, error);
    throw error;
  }
};

export const fetchAppSettings = async <T = Record<string, unknown>>() => {
  const response = await fetch('/api/config/app-settings', {
    method: 'GET',
    headers: {
      'Content-Type': 'application/json',
    },
  });

  const json = await response.json();
  if (!response.ok || !json.success) {
    throw new Error(json.error || 'ไม่สามารถอ่านการตั้งค่าระบบได้');
  }

  return {
    data: json.data as T | null,
    source: json.source as string | undefined,
  };
};

export const saveAppSettings = async (settings: Record<string, unknown>) => {
  const response = await fetch('/api/config/app-settings', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(settings),
  });

  const json = await response.json();
  if (!response.ok || !json.success) {
    throw new Error(json.error || 'ไม่สามารถบันทึกการตั้งค่าระบบได้');
  }

  return json;
};

export const importRepstmData = async (payload: {
  dataType: 'REP' | 'STM' | 'INV';
  sourceFilename: string;
  fileSize?: number;
  fileHash?: string;
  sheetName?: string;
  isSubfile?: boolean;
  importedBy?: string;
  notes?: string;
  rows: Record<string, unknown>[];
  forceReimport?: boolean;
}) => {
  const response = await fetch('/api/repstm/import', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });

  let json: any = null;
  let text = '';
  try {
    json = await response.json();
  } catch {
    text = await response.text().catch(() => '');
  }

  if (!response.ok || !json?.success) {
    if (json?.error) {
      throw new Error(json.error);
    }

    if (text.includes('<!DOCTYPE') || text.includes('<html')) {
      throw new Error('backend ส่งกลับเป็นหน้า HTML แทน JSON มักเกิดจาก request ใหญ่เกินไปหรือ server ยังไม่ได้รีสตาร์ต');
    }

    throw new Error('ไม่สามารถนำเข้า REP/STM/INV ได้');
  }
  return json;
};

export const fetchVisitChargeItems = async (vn: string, an?: string) => {
  const response = await fetch(`/api/hosxp/visit-items/${encodeURIComponent(vn)}${an ? '?an=' + encodeURIComponent(an) : ''}`);
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw new Error(data.error || 'ไม่สามารถอ่านรายการค่าใช้จ่ายของ visit ได้');
  }
  return response.json();
};

export interface RepstmPreflightResult {
  filename: string;
  status: 'new' | 'exact' | 'name_match' | 'changed' | 'content_match';
  batchId?: number | null;
  dataType?: 'REP' | 'STM' | 'INV' | null;
  importedFilename?: string | null;
  importedAt?: string | null;
  rowCount?: number;
}

export const preflightRepstmFiles = async (
  files: Array<{ filename: string; size: number; hash: string }>,
  timeoutMs = 10_000,
): Promise<RepstmPreflightResult[]> => {
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch('/api/repstm/preflight', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ files }),
      signal: controller.signal,
    });
    const json = await response.json();
    if (!response.ok || !json.success) {
      throw new Error(json.error || 'ตรวจสอบรายการไฟล์เดิมไม่สำเร็จ');
    }
    return Array.isArray(json.data) ? json.data : [];
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') {
      throw new Error(`ตรวจสอบประวัติไฟล์เกิน ${Math.round(timeoutMs / 1000)} วินาที`);
    }
    throw error;
  } finally {
    window.clearTimeout(timeout);
  }
};

export const fetchRepstmBatches = async (dataType?: 'REP' | 'STM' | 'INV', limit = 20) => {
  const params = new URLSearchParams();
  if (dataType) params.set('dataType', dataType);
  params.set('limit', String(limit));

  const response = await fetch(`/api/repstm/batches?${params.toString()}`, {
    method: 'GET',
    headers: {
      'Content-Type': 'application/json',
    },
  });

  const json = await response.json();
  if (!response.ok || !json.success) {
    throw new Error(json.error || 'ไม่สามารถอ่านประวัติการนำเข้า REP/STM/INV ได้');
  }
  return json.data || [];
};

export interface RepstmArchiveDataset {
  id: string;
  entryName: string;
  importerId: string;
  importerLabel: string;
  detectedType: 'REP' | 'STM' | 'INV';
  sheetName: string;
  headers: string[];
  rows: Record<string, unknown>[];
  summary: Record<string, unknown>;
}

export interface RepstmArchiveAnalysis {
  archiveName: string;
  entries: Array<{ name: string; size: number; kind: string }>;
  datasets: RepstmArchiveDataset[];
  summaries: Record<string, unknown>[];
  ignoredEntries: string[];
}

export const analyzeRepstmArchiveFile = async (file: File): Promise<RepstmArchiveAnalysis> => {
  const response = await fetch('/api/repstm/analyze-archive', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/zip',
      'X-Source-Filename': encodeURIComponent(file.name),
    },
    body: file,
  });
  const json = await response.json().catch(() => null) as { success?: boolean; data?: RepstmArchiveAnalysis; error?: string } | null;
  if (!response.ok || !json?.success || !json.data) {
    throw new Error(json?.error || 'ไม่สามารถวิเคราะห์ไฟล์ ZIP ได้');
  }
  return json.data;
};

export const fetchRepstmBatchDetail = async (batchId: number, limit = 2000) => {
  const response = await fetch(`/api/repstm/batches/${encodeURIComponent(String(batchId))}?limit=${encodeURIComponent(String(limit))}`);
  const json = await response.json().catch(() => null);
  if (!response.ok || !json?.success) {
    throw new Error(json?.error || 'ไม่สามารถอ่านรายละเอียด batch ได้');
  }
  return json.data as { batch: Record<string, unknown>; rows: ImportedRepstmBatchRow[] };
};

export interface ImportedRepstmBatchRow {
  id: number;
  row_no: number;
  ref_key?: string | null;
  hn?: string | null;
  vn?: string | null;
  an?: string | null;
  cid?: string | null;
  amount?: number | null;
  service_date?: string | null;
  raw_data: Record<string, unknown>;
}

export interface RepstmManagedBatch {
  id: number;
  data_type: 'REP' | 'STM' | 'INV';
  source_filename: string;
  file_size?: number | null;
  sheet_name?: string | null;
  is_subfile?: number | boolean;
  imported_by?: string | null;
  row_count: number;
  notes?: string | null;
  replaces_batch_id?: number | null;
  created_at: string;
  is_replaced: number | boolean;
}

export interface RepstmManagementSearchResult {
  batches: RepstmManagedBatch[];
  total: number;
  totalRows: number;
  page: number;
  pageSize: number;
}

export const searchRepstmManagement = async (filters: {
  dataType?: 'ALL' | 'REP' | 'STM' | 'INV';
  query?: string;
  page?: number;
  pageSize?: number;
  includeReplaced?: boolean;
}): Promise<RepstmManagementSearchResult> => {
  const params = new URLSearchParams({
    dataType: filters.dataType || 'ALL',
    q: filters.query || '',
    page: String(filters.page || 1),
    pageSize: String(filters.pageSize || 50),
    includeReplaced: String(Boolean(filters.includeReplaced)),
  });
  const response = await fetch(`/api/repstm/manage/search?${params.toString()}`);
  const json = await response.json().catch(() => null);
  if (!response.ok || !json?.success) throw new Error(json?.error || 'ค้นหาข้อมูล REP/STM/INV ไม่สำเร็จ');
  return json.data as RepstmManagementSearchResult;
};

export const deleteRepstmManagementBatch = async (payload: {
  batchId: number;
  reason: string;
  confirmation: string;
}) => {
  const response = await fetch(`/api/repstm/manage/batches/${encodeURIComponent(String(payload.batchId))}`, {
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ reason: payload.reason, confirmation: payload.confirmation }),
  });
  const json = await response.json().catch(() => null);
  if (!response.ok || !json?.success) throw new Error(json?.error || 'ลบ batch ไม่สำเร็จ');
  return json as { success: true; message: string; data: { batchId: number; deletedRows: number; restoredBatchId?: number | null } };
};

export interface ReceivableCandidate {
  patient_type: 'OPD' | 'IPD' | string;
  vn?: string | null;
  an?: string | null;
  hn?: string | null;
  cid?: string | null;
  patient_name?: string | null;
  pttype?: string | null;
  pttype_name?: string | null;
  hipdata_code?: string | null;
  service_date?: string | null;
  total_income?: number | string | null;
  claimable_amount?: number | string | null;
  item_count?: number | string | null;
  claim_summary?: string | null;
  hosxp_right_code?: string | null;
  hosxp_right_name?: string | null;
  finance_right_code?: string | null;
  finance_right_name?: string | null;
  debtor_code?: string | null;
  revenue_code?: string | null;
  account_group?: string | null;
  payment_source?: string | null;
  pricing_method?: string | null;
  receipt_no?: string | null;
  receipt_amount?: number | string | null;
  receipt_date?: string | null;
  payment_type_code?: string | null;
  payment_type_name?: string | null;
  rep_amount?: number | string | null;
  diff_amount?: number | string | null;
  rep_no?: string | null;
  compare_status?: string | null;
}

export interface ReceivableFilterOption {
  code: string;
  name: string;
  hipdata_code?: string | null;
}

export interface ReceivableFilterOptions {
  hosxpRights: ReceivableFilterOption[];
  financeRights: ReceivableFilterOption[];
}

export const fetchReceivableCandidates = async (params: {
  startDate: string;
  endDate: string;
  patientType?: string;
  patientRight?: string;
  hosxpRight?: string;
  financeRight?: string;
}): Promise<ReceivableCandidate[]> => {
  const query = new URLSearchParams();
  query.set('startDate', params.startDate);
  query.set('endDate', params.endDate);
  if (params.patientType) query.set('patientType', params.patientType);
  if (params.patientRight) query.set('patientRight', params.patientRight);
  if (params.hosxpRight) query.set('hosxpRight', params.hosxpRight);
  if (params.financeRight) query.set('financeRight', params.financeRight);

  const response = await fetch(`/api/receivables/candidates?${query.toString()}`, {
    method: 'GET',
    headers: { 'Content-Type': 'application/json' },
  });

  const json = await response.json();
  if (!response.ok || !json.success) {
    throw new Error(json.error || 'ไม่สามารถอ่านข้อมูลตั้งลูกหนี้สิทธิ์ได้');
  }
  return json.data || [];
};

export const fetchReceivableFilterOptions = async (): Promise<ReceivableFilterOptions> => {
  const response = await fetch('/api/receivables/filter-options', {
    method: 'GET',
    headers: { 'Content-Type': 'application/json' },
  });

  const json = await response.json();
  if (!response.ok || !json.success) {
    throw new Error(json.error || 'ไม่สามารถอ่านตัวเลือกสิทธิ์บัญชีลูกหนี้ได้');
  }
  return json.data || { hosxpRights: [], financeRights: [] };
};

export interface ReceivableRightSummary {
  hosxp_code: string;
  hosxp_name: string;
  hipdata_code: string;
  finance_code: string;
  finance_name: string;
  debtor_opd: string;
  debtor_ipd: string;
  account_group: string;
  opd_count: number;
  ipd_count: number;
  total_count: number;
  opd_income: number;
  ipd_income: number;
  total_income: number;
  is_mapped: boolean;
}

export const fetchReceivableRightsSummary = async (params: {
  startDate: string;
  endDate: string;
  patientType?: string;
}): Promise<ReceivableRightSummary[]> => {
  const query = new URLSearchParams();
  query.set('startDate', params.startDate);
  query.set('endDate', params.endDate);
  if (params.patientType) query.set('patientType', params.patientType);
  const response = await fetch(`/api/receivables/rights-summary?${query.toString()}`, {
    method: 'GET',
    headers: { 'Content-Type': 'application/json' },
  });
  const json = await response.json();
  if (!response.ok || !json.success) {
    throw new Error(json.error || 'ไม่สามารถสรุปสิทธิที่มีข้อมูลในช่วงวันที่เลือกได้');
  }
  return json.data || [];
};

export interface ReceivableAccountAuditResult {
  total_checked: number;
  mismatch_count: number;
  total_mismatch_amount: number;
  by_pair: Array<{
    pttype: string;
    patient_type: string;
    saved_debtor_code: string;
    expected_debtor_code: string;
    expected_account_group: string;
    count: number;
    total_amount: number;
  }>;
}

export const auditReceivableBatchAccounts = async (limit = 5000): Promise<ReceivableAccountAuditResult> => {
  const response = await fetch(`/api/receivables/batches/account-audit?limit=${limit}`, {
    method: 'GET',
    headers: { 'Content-Type': 'application/json' },
  });
  const json = await response.json();
  if (!response.ok || !json.success) {
    throw new Error(json.error || 'ไม่สามารถตรวจความถูกต้องรหัสบัญชีย้อนหลังได้');
  }
  return json.data;
};

export const fixReceivableBatchAccounts = async (): Promise<{
  fixed_receivable_items: number;
  fixed_subledger_items: number;
}> => {
  const response = await fetch('/api/receivables/batches/account-audit/fix', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
  });
  const json = await response.json();
  if (!response.ok || !json.success) {
    throw new Error(json.error || 'ไม่สามารถปรับแก้รหัสบัญชีย้อนหลังได้');
  }
  return json.data;
};

export interface ReceivableBatch {
  id: number;
  batch_no?: string | null;
  patient_type?: string | null;
  start_date?: string | null;
  end_date?: string | null;
  item_count?: number | string | null;
  total_receivable?: number | string | null;
  opening_balance?: number | string | null;
  collected_amount?: number | string | null;
  closing_balance?: number | string | null;
  created_at?: string | null;
}

export const fetchReceivableBatches = async (limit = 50): Promise<ReceivableBatch[]> => {
  const response = await fetch(`/api/receivables/batches?limit=${limit}`, {
    method: 'GET',
    headers: { 'Content-Type': 'application/json' },
  });

  const json = await response.json();
  if (!response.ok || !json.success) {
    throw new Error(json.error || 'ไม่สามารถอ่านประวัติบัญชีลูกหนี้ได้');
  }
  return json.data || [];
};

export const fetchReceivableLatestBalance = async (params: {
  beforeDate?: string;
  patientType?: string;
}): Promise<{ previousBatchNo?: string; previousEndDate?: string; suggestedOpeningBalance: number }> => {
  const query = new URLSearchParams();
  if (params.beforeDate) query.set('beforeDate', params.beforeDate);
  if (params.patientType) query.set('patientType', params.patientType);

  try {
    const response = await fetch(`/api/receivables/balance-overview?${query.toString()}`, {
      method: 'GET',
      headers: { 'Content-Type': 'application/json' },
    });
    const json = await response.json();
    return json?.data || { suggestedOpeningBalance: 0 };
  } catch {
    return { suggestedOpeningBalance: 0 };
  }
};

export const saveReceivableBatch = async (payload: {
  startDate: string;
  endDate: string;
  patientType: string;
  patientRight?: string;
  hosxpRight?: string;
  financeRight?: string;
  createdBy?: string;
  notes?: string;
  openingBalance?: number;
  collectedAmount?: number;
  closingBalance?: number;
  items: ReceivableCandidate[];
}) => {
  const response = await fetch('/api/receivables/batches', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });

  const json = await response.json();
  if (!response.ok || !json.success) {
    throw new Error(json.error || 'ไม่สามารถบันทึกชุดบัญชีลูกหนี้ได้');
  }
  return json;
};

export interface MophDmhtCandidate {
  vn: string;
  diag: 'DM' | 'HT' | string;
  cid?: string | null;
  hn?: string | null;
  patient_name?: string | null;
  dob?: string | null;
  age?: number | string | null;
  sex?: string | null;
  marrystatus?: string | null;
  nation?: string | null;
  occupation?: string | null;
  visit_datetime?: string | null;
  service_date?: string | null;
  authencode?: string | null;
  maininscl?: string | null;
  pttypename?: string | null;
  department?: string | null;
  clinic?: string | null;
  hospmain?: string | null;
  hospsub?: string | null;
  check_hba1c?: string | null;
  result_hba1c?: string | null;
  check_potassium?: string | null;
  result_potassium?: string | null;
  check_creatinine?: string | null;
  result_creatinine?: string | null;
  moph?: string | null;
  transaction_uid?: string | null;
  note?: string | null;
  senddate?: string | null;
  ready?: boolean;
  missing_reason?: string | null;
}

export interface MophDmhtActionResult {
  vn: string;
  diag: 'DM' | 'HT' | string;
  statusNo?: number;
  message?: string;
  transaction_uid?: string;
  flag?: string;
  /** saved, rejected, skipped, not_sent, unknown, resendable, failed */
  outcome?: string;
}

export const fetchMophDmhtCandidates = async (params: {
  startDate: string;
  endDate: string;
  diag?: string;
  ucOnly?: boolean;
  authenOnly?: boolean;
  search?: string;
  limit?: number;
}): Promise<MophDmhtCandidate[]> => {
  const query = new URLSearchParams();
  query.set('startDate', params.startDate);
  query.set('endDate', params.endDate);
  if (params.diag && params.diag !== 'ALL') query.set('diag', params.diag);
  if (params.ucOnly) query.set('ucOnly', '1');
  if (params.authenOnly) query.set('authenOnly', '1');
  if (params.search?.trim()) query.set('search', params.search.trim());
  if (params.limit) query.set('limit', String(params.limit));

  const response = await fetch(`/api/moph-claim/dmht/candidates?${query.toString()}`, {
    method: 'GET',
    headers: { 'Content-Type': 'application/json' },
  });
  const json = await response.json();
  if (!response.ok || !json.success) {
    throw new Error(json.error || 'ไม่สามารถโหลดข้อมูล DMHT MOPH Claim ได้');
  }
  return json.data || [];
};

const postMophDmhtAction = async (
  action: 'check' | 'send',
  rows: MophDmhtCandidate[],
  testZone?: boolean
): Promise<MophDmhtActionResult[]> => {
  const response = await fetch(`/api/moph-claim/dmht/${action}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ rows, testZone }),
  });
  const json = await response.json();
  if (!response.ok || !json.success) {
    throw new Error(json.error || `ทำรายการ MOPH DMHT ไม่สำเร็จ`);
  }
  return json.results || [];
};

export const checkMophDmhtRows = async (
  rows: MophDmhtCandidate[],
  testZone?: boolean
) => postMophDmhtAction('check', rows, testZone);

export const sendMophDmhtRows = async (
  rows: MophDmhtCandidate[],
  testZone?: boolean
) => postMophDmhtAction('send', rows, testZone);

export interface MophVaccineCandidate {
  vn: string;
  vaccine_code: string;
  type: 'EPI' | 'dT' | 'HPV' | 'aP' | string;
  cid?: string | null;
  hn?: string | null;
  patient_name?: string | null;
  pname?: string | null;
  fname?: string | null;
  lname?: string | null;
  dob?: string | null;
  age_y?: number | string | null;
  sex?: string | null;
  marrystatus?: string | null;
  nation?: string | null;
  occupation?: string | null;
  visit_datetime?: string | null;
  service_date?: string | null;
  diag?: string | null;
  authencode?: string | null;
  maininscl?: string | null;
  pttypename?: string | null;
  hospmain?: string | null;
  hospsub?: string | null;
  epi?: string | null;
  preg_no?: number | string | null;
  ga?: number | string | null;
  ap_rule_label?: string | null;
  ap_rule_effective_date?: string | null;
  vaccine_name?: string | null;
  vaccine_note?: string | null;
  dose?: number | string | null;
  lot?: string | null;
  dateexp?: string | null;
  company?: string | null;
  site?: string | null;
  drugusage?: string | null;
  doctorlicense?: string | null;
  doctorname?: string | null;
  moph?: string | null;
  transaction_uid?: string | null;
  note?: string | null;
  senddate?: string | null;
  errorname?: string | null;
  ready?: boolean;
  missing_reason?: string | null;
}

export interface MophVaccineActionResult {
  vn: string;
  vaccine_code: string;
  type?: string;
  statusNo?: number;
  message?: string;
  transaction_uid?: string;
  flag?: string;
  /** saved, rejected, skipped, not_sent, unknown, resendable, failed */
  outcome?: string;
}

export const fetchMophVaccineCandidates = async (params: {
  startDate: string;
  endDate: string;
  types?: string[];
  ucOnly?: boolean;
  authenOnly?: boolean;
  errorFilter?: string;
  sendFilter?: string;
  search?: string;
  limit?: number;
}): Promise<MophVaccineCandidate[]> => {
  const query = new URLSearchParams();
  query.set('startDate', params.startDate);
  query.set('endDate', params.endDate);
  if (params.types?.length) query.set('types', params.types.join(','));
  if (params.ucOnly) query.set('ucOnly', '1');
  if (params.authenOnly) query.set('authenOnly', '1');
  if (params.errorFilter && params.errorFilter !== 'ALL') query.set('errorFilter', params.errorFilter);
  if (params.sendFilter && params.sendFilter !== 'ALL') query.set('sendFilter', params.sendFilter);
  if (params.search?.trim()) query.set('search', params.search.trim());
  if (params.limit) query.set('limit', String(params.limit));

  const response = await fetch(`/api/moph-claim/vaccine/candidates?${query.toString()}`, {
    method: 'GET',
    headers: { 'Content-Type': 'application/json' },
  });
  const json = await response.json();
  if (!response.ok || !json.success) {
    throw new Error(json.error || 'ไม่สามารถโหลดข้อมูลวัคซีน MOPH Claim ได้');
  }
  return json.data || [];
};

const postMophVaccineAction = async (
  action: 'check' | 'send',
  rows: MophVaccineCandidate[],
  testZone?: boolean
): Promise<MophVaccineActionResult[]> => {
  const response = await fetch(`/api/moph-claim/vaccine/${action}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ rows, testZone }),
  });
  const json = await response.json();
  if (!response.ok || !json.success) {
    throw new Error(json.error || 'ทำรายการวัคซีน MOPH Claim ไม่สำเร็จ');
  }
  return json.results || [];
};

export const checkMophVaccineRows = async (
  rows: MophVaccineCandidate[],
  testZone?: boolean
) => postMophVaccineAction('check', rows, testZone);

export const sendMophVaccineRows = async (
  rows: MophVaccineCandidate[],
  testZone?: boolean
) => postMophVaccineAction('send', rows, testZone);

export interface MophClaimDashboardSummary {
  startDate: string;
  endDate: string;
  dmht: {
    total: number;
    dm: number;
    ht: number;
    sent: number;
    closed: number;
  };
  vaccine: {
    total: number;
    sent: number;
    closed: number;
  };
  total: {
    recorded: number;
    sent: number;
    closed: number;
  };
  latestSendDate?: string | null;
  byType: Array<{
    type: string;
    total: number;
    sent: number;
    closed: number;
    latest_senddate?: string | null;
  }>;
}

export const fetchMophClaimDashboardSummary = async (params: {
  startDate: string;
  endDate: string;
}): Promise<MophClaimDashboardSummary> => {
  const query = new URLSearchParams();
  query.set('startDate', params.startDate);
  query.set('endDate', params.endDate);

  const response = await fetch(`/api/dashboard/moph-claim-summary?${query.toString()}`, {
    method: 'GET',
    headers: { 'Content-Type': 'application/json' },
  });
  const json = await response.json();
  if (!response.ok || !json.success) {
    throw new Error(json.error || 'ไม่สามารถโหลดสรุป MOPH Claim ได้');
  }
  return json.data;
};

// ---- Reconciliation types and service ----

export interface ReconciliationRow {
  patient_type: string;
  visit_key: string;
  vn: string;
  an: string;
  hn: string;
  cid: string | null;
  patient_name: string;
  pttype: string;
  pttype_name: string;
  hipdata_code: string;
  hospmain: string;
  hmain_name?: string;
  service_datetime: string | null;
  account_group?: string;
  payment_source?: string;
  claim_summary?: string;
  service_date: string;
  claimable_amount: number;
  rep_amount: number | null;
  rep_no: string | null;
  rep_tran_id: string | null;
  rep_senddate: string | null;
  rep_imported_at: string | null;
  rep_errorcode: string | null;
  rep_verifycode: string | null;
  has_rep: boolean;
  stm_amount: number | null;
  stm_paid_amount: number | null;
  stm_statement_no: string | null;
  stm_imported_at: string | null;
  stm_errorcode: string | null;
  stm_verifycode: string | null;
  has_stm: boolean;
  inv_amount: number | null;
  inv_invoice_amount: number | null;
  inv_statement_no: string | null;
  inv_imported_at: string | null;
  has_inv: boolean;
  fdh_status: string | null;
  fdh_claim_code: string | null;
  fdh_sent_at: string | null;
  diff_rep: number | null;
  diff_stm: number | null;
  diff_stm_paid: number | null;
  diff_inv: number | null;
  compare_status: string;
  issue_status: string;
  days_to_rep: number | null;
  days_to_stm: number | null;
}

export interface ReconciliationSummary {
  total_visits: number;
  matched: number;
  completed_inv: number;
  mismatched: number;
  pending_rep: number;
  pending_stm: number;
  no_data: number;
  total_claimable: number;
  total_rep: number;
  total_stm: number;
  total_stm_paid: number;
  total_inv: number;
  rep_issue: number;
  stm_zero: number;
  stm_unknown?: number;
  overpaid: number;
  underpaid: number;
}

export interface ReconciliationResponse {
  success: boolean;
  data: ReconciliationRow[];
  total: number;
  page: number;
  pageSize: number;
  summary: ReconciliationSummary;
}

export const fetchReceivableReconciliation = async (params: {
  startDate: string;
  endDate: string;
  patientType?: string;
  patientRight?: string;
  hosxpRight?: string;
  financeRight?: string;
  compareStatus?: string;
  page?: number;
  pageSize?: number | string;
}): Promise<ReconciliationResponse> => {
  const query = new URLSearchParams();
  query.set('startDate', params.startDate);
  query.set('endDate', params.endDate);
  if (params.patientType) query.set('patientType', params.patientType);
  if (params.patientRight) query.set('patientRight', params.patientRight);
  if (params.hosxpRight) query.set('hosxpRight', params.hosxpRight);
  if (params.financeRight) query.set('financeRight', params.financeRight);
  if (params.compareStatus) query.set('compareStatus', params.compareStatus);
  if (params.page) query.set('page', String(params.page));
  if (params.pageSize !== undefined) query.set('pageSize', String(params.pageSize));

  const response = await fetch(`/api/receivables/reconciliation?${query.toString()}`, {
    method: 'GET',
    headers: { 'Content-Type': 'application/json' },
  });

  const json = await response.json();
  if (!response.ok || !json.success) {
    throw new Error(json.error || 'ไม่สามารถโหลดข้อมูลกระทบยอด REP/STM ได้');
  }
  return json as ReconciliationResponse;
};

export const fetchPpfsVisitMatch = async (params: {
  startDate: string;
  endDate: string;
  patientType?: string;
  hosxpRight?: string;
  compareStatus?: string;
  page?: number;
  pageSize?: number;
}): Promise<ReconciliationResponse> => {
  const query = new URLSearchParams();
  query.set('startDate', params.startDate);
  query.set('endDate', params.endDate);
  if (params.patientType) query.set('patientType', params.patientType);
  if (params.hosxpRight) query.set('hosxpRight', params.hosxpRight);
  if (params.compareStatus) query.set('compareStatus', params.compareStatus);
  if (params.page) query.set('page', String(params.page));
  if (params.pageSize) query.set('pageSize', String(params.pageSize));

  const response = await fetch(`/api/ppfs/visit-match?${query.toString()}`, {
    method: 'GET',
    headers: { 'Content-Type': 'application/json' },
  });

  const json = await response.json();
  if (!response.ok || !json.success) {
    throw new Error(json.error || 'ไม่สามารถโหลดข้อมูล match PPFS ได้');
  }
  return json as ReconciliationResponse;
};

export interface Uuc1TrackingRow {
  patient_type: string;
  visit_key: string;
  vn: string;
  an: string;
  hn: string;
  cid: string | null;
  patient_name: string;
  pttype: string;
  pttype_name: string;
  hipdata_code: string;
  account_group?: string;
  payment_source?: string;
  claim_summary?: string;
  service_date: string;
  sent_amount: number;
  rep_amount: number | null;
  rep_no: string | null;
  rep_imported_at: string | null;
  rep_senddate: string | null;
  rep_filename: string | null;
  rep_errorcode: string | null;
  rep_verifycode: string | null;
  rep_projectcode: string | null;
  stm_amount: number | null;
  stm_paid_amount: number | null;
  stm_imported_at: string | null;
  stm_statement_no: string | null;
  stm_filename: string | null;
  inv_amount: number | null;
  inv_imported_at: string | null;
  diff_rep: number | null;
  diff_stm: number | null;
  days_to_rep: number | null;
  days_to_stm: number | null;
  followup_status: string;
  followup_status_key: string;
  followup_note: string;
}

export interface UcOutsideCupGroup {
  hmain: string;
  hmain_name?: string;
  visits: number;
  claimable_amount: number;
  rep_amount: number;
  stm_paid_amount: number;
  inv_amount: number;
  outstanding_amount: number;
}

export interface UcOutsideCupResponse extends ReconciliationResponse {
  group_summary: UcOutsideCupGroup[];
}

export interface UcOutsideCupWalkinAudit {
  configurationKey: string;
  item: { icode: string; name: string };
  period: { startDate: string; endDate: string };
  pttypes: string[];
  summary: {
    total_visits: number;
    has_walkin: number;
    missing_walkin: number;
    duplicate_visits: number;
    missing_without_template: number;
  };
  data: Array<{
    vn: string; hn: string; service_date: string; service_time: string; pttype: string;
    hospmain: string; has_walkin: boolean; walkin_rows: number; has_prescription_template: boolean;
  }>;
  total: number;
  page: number;
  pageSize: number;
}

export const fetchUcOutsideCupDashboard = async (params: {
  startDate: string;
  endDate: string;
  patientType?: string;
  compareStatus?: string;
  hmain?: string;
  search?: string;
  page?: number;
  pageSize?: number;
}): Promise<UcOutsideCupResponse> => {
  const query = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => {
    if (value != null && value !== '') query.set(key, String(value));
  });
  const response = await fetch(`/api/uc-outside-cup/dashboard?${query.toString()}`);
  const json = await response.json();
  if (!response.ok || !json.success) {
    throw new Error(json.error || 'ไม่สามารถโหลดข้อมูล UC นอก CUP ในจังหวัดได้');
  }
  return json as UcOutsideCupResponse;
};

export const fetchUcOutsideCupWalkinAudit = async (params: { startDate: string; endDate: string; page?: number; pageSize?: number }) => {
  const query = new URLSearchParams({
    startDate: params.startDate, endDate: params.endDate,
    page: String(params.page || 1), pageSize: String(params.pageSize || 100), missingOnly: 'true',
  });
  const response = await fetch(`/api/uc-outside-cup/walkin-audit?${query.toString()}`);
  const json = await response.json();
  if (!response.ok || !json.success) throw new Error(json.error || 'ตรวจสอบ WALKIN ไม่สำเร็จ');
  return json.data as UcOutsideCupWalkinAudit;
};

export const insertUcOutsideCupWalkin = async (payload: {
  startDate: string;
  endDate: string;
  expectedCount?: number;
  confirmation?: string;
  configurationKey?: string;
  auto?: boolean;
}) => {
  const response = await fetch('/api/uc-outside-cup/walkin-insert', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
  });
  const json = await response.json();
  if (!response.ok || !json.success) throw new Error(json.error || 'เพิ่มรายการ WALKIN ไม่สำเร็จ');
  return json.data as { insertedCount: number; startDate: string; endDate: string };
};

export interface WalkinAuditIssue {
  code: string;
  level: 'critical' | 'warning' | 'info';
  title: string;
  detail: string;
  recommendation: string;
  category: 'dental' | 'clinical' | 'billing';
}

export interface UcWalkinClinicalAuditRow {
  vn: string;
  hn: string;
  patient_name: string;
  sex: string;
  age_y: number;
  service_date: string;
  service_time: string;
  pttype: string;
  hospmain: string;
  department: string;
  is_dental: boolean;
  diagnoses: Array<{
    code: string;
    name?: string;
    diagtype: string;
  }>;
  procedures: Array<{
    code: string;
    name?: string;
    type?: string;
    tooth?: string;
  }>;
  has_walkin: boolean;
  walkin_rows: number;
  total_charge: number;
  issues: WalkinAuditIssue[];
  audit_status: 'critical' | 'warning' | 'valid';
  can_auto_fix?: boolean;
  auto_fix_actions?: string[];
}

export interface UcWalkinClinicalAuditSummary {
  total_visits: number;
  valid_count: number;
  critical_count: number;
  warning_count: number;
  dental_total: number;
  dental_issue_count: number;
  missing_walkin_count: number;
  auto_fixable_count?: number;
}

export interface UcWalkinClinicalAuditResponse {
  summary: UcWalkinClinicalAuditSummary;
  data: UcWalkinClinicalAuditRow[];
  total: number;
  page: number;
  pageSize: number;
}

export const fetchUcOutsideCupClinicalAudit = async (params: {
  startDate?: string;
  endDate?: string;
  serviceCategory?: 'ALL' | 'DENTAL' | 'GENERAL';
  auditStatus?: 'ALL' | 'CRITICAL' | 'WARNING' | 'VALID';
  search?: string;
  page?: number;
  pageSize?: number;
}): Promise<UcWalkinClinicalAuditResponse> => {
  const query = new URLSearchParams();
  if (params.startDate) query.set('startDate', params.startDate);
  if (params.endDate) query.set('endDate', params.endDate);
  if (params.serviceCategory && params.serviceCategory !== 'ALL') query.set('serviceCategory', params.serviceCategory);
  if (params.auditStatus && params.auditStatus !== 'ALL') query.set('auditStatus', params.auditStatus);
  if (params.search?.trim()) query.set('search', params.search.trim());
  if (params.page) query.set('page', String(params.page));
  if (params.pageSize) query.set('pageSize', String(params.pageSize));

  const response = await fetch(`/api/uc-outside-cup/walkin-clinical-audit?${query.toString()}`);
  const json = await response.json();
  if (!response.ok || !json.success) throw new Error(json.error || 'ตรวจสอบเวชระเบียน WALKIN ไม่สำเร็จ');
  return json.data as UcWalkinClinicalAuditResponse;
};

export const fixUcOutsideCupClinicalIssueSingle = async (vn: string): Promise<{
  success: boolean;
  vn: string;
  hn: string;
  actions: string[];
  message: string;
}> => {
  const response = await fetch('/api/uc-outside-cup/walkin-clinical-fix-single', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ vn }),
  });
  const json = await response.json();
  if (!response.ok || !json.success) throw new Error(json.error || 'แก้ไขข้อมูลทางคลินิกไม่สำเร็จ');
  return json.data;
};

export const batchFixUcOutsideCupClinicalIssues = async (vns: string[]): Promise<{
  total: number;
  success_count: number;
  failed_count: number;
  details: Array<{ vn: string; success: boolean; actions: string[]; message: string }>;
}> => {
  const response = await fetch('/api/uc-outside-cup/walkin-clinical-fix-batch', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ vns }),
  });
  const json = await response.json();
  if (!response.ok || !json.success) throw new Error(json.error || 'แก้ไขข้อมูลทางคลินิกแบบกลุ่มไม่สำเร็จ');
  return json.data;
};

export interface UcWalkinBatchConfig {
  enabled: boolean;
  intervalMinutes: number;
  scanDays: number;
  autoFixClinical: boolean;
  autoInsertWalkin: boolean;
}

export interface UcWalkinBatchSummary {
  timestamp: string;
  startDate: string;
  endDate: string;
  walkinChecked: number;
  walkinInserted: number;
  clinicalChecked: number;
  clinicalFixed: number;
  errors: string[];
  durationMs: number;
  triggeredBy: 'scheduler' | 'manual' | 'startup';
}

export interface UcWalkinBatchStatus extends UcWalkinBatchConfig {
  isRunning: boolean;
  isSchedulerActive: boolean;
  lastRunAt: string | null;
  lastSummary: UcWalkinBatchSummary | null;
  lastError: string | null;
}

export const fetchUcWalkinBatchStatus = async (): Promise<UcWalkinBatchStatus> => {
  const response = await fetch('/api/uc-outside-cup/batch-status');
  const json = await response.json();
  if (!response.ok || !json.success) throw new Error(json.error || 'ไม่สามารถอ่านสถานะ Batch ได้');
  return json.data;
};

export const saveUcWalkinBatchConfig = async (config: Partial<UcWalkinBatchConfig>): Promise<UcWalkinBatchConfig> => {
  const response = await fetch('/api/uc-outside-cup/batch-config', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(config),
  });
  const json = await response.json();
  if (!response.ok || !json.success) throw new Error(json.error || 'บันทึกการตั้งค่า Batch ไม่สำเร็จ');
  return json.data;
};

export const triggerUcWalkinBatchRunNow = async (): Promise<UcWalkinBatchSummary> => {
  const response = await fetch('/api/uc-outside-cup/batch-run-now', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
  });
  const json = await response.json();
  if (!response.ok || !json.success) throw new Error(json.error || 'สั่งรัน Batch ไม่สำเร็จ');
  return json.data;
};

export interface Uuc1TrackingSummary {
  total_visits: number;
  rep_received: number;
  pending_rep: number;
  pending_stm: number;
  stm_received: number;
  stm_zero: number;
  rep_issue: number;
  mismatch: number;
  total_sent: number;
  total_rep: number;
  total_stm_paid: number;
  last_rep_import_at: string | null;
  last_stm_import_at: string | null;
}

export interface Uuc1TrackingResponse {
  success: boolean;
  data: Uuc1TrackingRow[];
  total: number;
  page: number;
  pageSize: number;
  summary: Uuc1TrackingSummary;
}

export const fetchUuc1Tracking = async (params: {
  startDate: string;
  endDate: string;
  patientType?: string;
  patientRight?: string;
  hosxpRight?: string;
  financeRight?: string;
  status?: string;
  search?: string;
  page?: number;
  pageSize?: number;
}): Promise<Uuc1TrackingResponse> => {
  const query = new URLSearchParams();
  query.set('startDate', params.startDate);
  query.set('endDate', params.endDate);
  if (params.patientType) query.set('patientType', params.patientType);
  if (params.patientRight) query.set('patientRight', params.patientRight);
  if (params.hosxpRight) query.set('hosxpRight', params.hosxpRight);
  if (params.financeRight) query.set('financeRight', params.financeRight);
  if (params.status) query.set('status', params.status);
  if (params.search) query.set('search', params.search);
  if (params.page) query.set('page', String(params.page));
  if (params.pageSize) query.set('pageSize', String(params.pageSize));

  const response = await fetch(`/api/uuc1-tracking?${query.toString()}`, {
    method: 'GET',
    headers: { 'Content-Type': 'application/json' },
  });

  const json = await response.json();
  if (!response.ok || !json.success) {
    throw new Error(json.error || 'ไม่สามารถโหลดข้อมูลติดตาม UUC1 ได้');
  }
  return json as Uuc1TrackingResponse;
};

export interface RepDailySummaryRow {
  claim_date: string;
  total_visits: number;
  opd_visits: number;
  ipd_visits: number;
  uuc1_visits: number;
  uuc2_visits: number;
  opd_uuc1: number;
  opd_uuc2: number;
  ipd_uuc1: number;
  ipd_uuc2: number;
  rep_records: number;
  rep_clean_cases: number;
  rep_error_cases: number;
  rep_amount: number;
  stm_visits: number;
  pending_stm_visits: number;
  stm_zero_cases: number;
  stm_records: number;
  stm_amount: number;
  stm_paid_amount: number;
  latest_stm_import_at: string | null;
  latest_stm_statement_no: string | null;
  latest_rep_import_at: string | null;
  latest_rep_senddate: string | null;
}

export interface RepDailySummary extends Omit<RepDailySummaryRow, 'claim_date'> {
  days: number;
  total_rep_amount: number;
}

export interface RepDailyRecommendedReport {
  key: string;
  title: string;
  description: string;
}

export interface RepDailySummaryResponse {
  success: boolean;
  data: RepDailySummaryRow[];
  summary: RepDailySummary;
  recommended_reports: RepDailyRecommendedReport[];
}

export interface RepDailyVisitRow {
  patient_type: 'OPD' | 'IPD';
  visit_code: string;
  vn: string | null;
  an: string | null;
  hn: string | null;
  cid: string | null;
  patient_name: string | null;
  age: string | null;
  pttype: string | null;
  pttype_name: string | null;
  department: string | null;
  clinic: string | null;
  service_date: string;
  claimable_amount: number;
  has_rep: boolean;
  has_stm: boolean;
  rep_amount: number | null;
  stm_amount: number | null;
  stm_paid_amount: number | null;
  rep_records: number;
  stm_records: number;
  rep_issue: boolean;
  stm_zero: boolean;
  latest_rep_import_at: string | null;
  latest_stm_import_at: string | null;
  latest_stm_statement_no: string | null;
}

export interface RepDailyVisitDetail {
  patient_type: 'OPD' | 'IPD';
  visit_code: string;
  patient: Record<string, unknown> | null;
  diagnoses: Record<string, unknown>[];
  procedures: Record<string, unknown>[];
  receipts: Record<string, unknown>[];
  labs: Record<string, unknown>[];
  rep: Record<string, unknown>[];
  stm: Record<string, unknown>[];
}

export const fetchRepDailySummary = async (params: {
  startDate: string;
  endDate: string;
  patientType?: string;
  claimStatus?: string;
}): Promise<RepDailySummaryResponse> => {
  const query = new URLSearchParams();
  query.set('startDate', params.startDate);
  query.set('endDate', params.endDate);
  if (params.patientType) query.set('patientType', params.patientType);
  if (params.claimStatus) query.set('claimStatus', params.claimStatus);

  const response = await fetch(`/api/rep-daily-summary?${query.toString()}`, {
    method: 'GET',
    headers: { 'Content-Type': 'application/json' },
  });

  const json = await response.json();
  if (!response.ok || !json.success) {
    throw new Error(json.error || 'ไม่สามารถโหลดสรุป REP รายวันได้');
  }
  return json as RepDailySummaryResponse;
};

export const fetchRepDailyVisits = async (params: {
  claimDate: string;
  patientType?: string;
  claimStatus?: string;
}): Promise<{ success: boolean; data: RepDailyVisitRow[]; summary: Record<string, number> }> => {
  const query = new URLSearchParams();
  query.set('claimDate', params.claimDate);
  if (params.patientType) query.set('patientType', params.patientType);
  if (params.claimStatus) query.set('claimStatus', params.claimStatus);

  const response = await fetch(`/api/rep-daily-summary/visits?${query.toString()}`, {
    method: 'GET',
    headers: { 'Content-Type': 'application/json' },
  });
  const json = await response.json();
  if (!response.ok || !json.success) {
    throw new Error(json.error || 'ไม่สามารถโหลดรายการ visit ของวันได้');
  }
  return json;
};

export const fetchRepDailyVisitDetail = async (params: {
  patientType: string;
  visitCode: string;
}): Promise<RepDailyVisitDetail> => {
  const query = new URLSearchParams();
  query.set('patientType', params.patientType);
  query.set('visitCode', params.visitCode);

  const response = await fetch(`/api/rep-daily-summary/visit-detail?${query.toString()}`, {
    method: 'GET',
    headers: { 'Content-Type': 'application/json' },
  });
  const json = await response.json();
  if (!response.ok || !json.success) {
    throw new Error(json.error || 'ไม่สามารถโหลดรายละเอียด visit ได้');
  }
  return json.data as RepDailyVisitDetail;
};

export type PpfsMetric = 'SUM_PAID' | 'CNT_VISIT' | 'CNT_PID';

export interface PpfsYearSummary {
  fiscal_year: string;
  nhso_metric_value: number;
  nhso_paid: number;
  nhso_visits: number;
  nhso_people: number;
  local_stm_cases: number;
  local_stm_paid_amount: number;
  local_stm_amount: number;
  latest_local_import_at: string | null;
  paid_gap_vs_local_stm: number | null;
}

export interface PpfsPgroupYearRow {
  pgroup: string;
  paid_2567: number;
  paid_2568: number;
  paid_2569: number;
}

export interface PpfsPivotRow {
  group_name: string;
  item_name: string;
  pid_2567: number;
  visit_2567: number;
  paid_2567: number;
  pid_2568: number;
  visit_2568: number;
  paid_2568: number;
  pid_2569: number;
  visit_2569: number;
  paid_2569: number;
}

export interface PpfsAccessShareRow {
  access_group: string;
  value: number;
}

export interface PpfsMonthlyAccessSeries {
  access_group: string;
  values: number[];
  total: number;
  latest_value: number;
}

export interface PpfsNhsoReport {
  fetched_at: string;
  source_url: string;
  hcode: string;
  metric: PpfsMetric;
  metric_label: string;
  hospital: {
    title: string;
    hospital_name: string;
    hcode: string;
    region: string;
    province: string;
  };
  kpi_cards: Array<{
    fiscal_year: string;
    display_value: string;
    metric_label: string;
    numeric_value: number | null;
  }>;
  year_summary: PpfsYearSummary[];
  pgroup_yearly: PpfsPgroupYearRow[];
  monthly_access: {
    months: string[];
    series: PpfsMonthlyAccessSeries[];
  };
  access_share: PpfsAccessShareRow[];
  pivot_rows: PpfsPivotRow[];
  top_items_2569: PpfsPivotRow[];
  local_note: string;
}

export const fetchPpfsNhsoReport = async (params: {
  hcode?: string;
  metric?: PpfsMetric;
}): Promise<PpfsNhsoReport> => {
  const query = new URLSearchParams();
  if (params.hcode) query.set('hcode', params.hcode);
  if (params.metric) query.set('metric', params.metric);

  const response = await fetch(`/api/ppfs/nhso-report?${query.toString()}`, {
    method: 'GET',
    headers: { 'Content-Type': 'application/json' },
  });
  const json = await response.json();
  if (!response.ok || !json.success) {
    throw new Error(json.error || 'ไม่สามารถโหลดรายงาน PPFS จาก สปสช. ได้');
  }
  return json.data as PpfsNhsoReport;
};

// ฟังก์ชันส่งข้อมูลไปที่ระบบ FDH
export const submitToFDH = async (records: CheckRecord[]) => {
  try {
    const response = await fetch('/api/fdh/submit', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        records,
        submittedAt: new Date().toISOString(),
        count: records.length,
      }),
    });

    if (!response.ok) {
      throw new Error(`API Error: ${response.statusText}`);
    }

    return await response.json();
  } catch (error) {
    console.error('Error submitting to FDH:', error);
    throw error;
  }
};

export interface SettlementStatementSummary {
  statement_no: string;
  data_type: string;
  filefrom: string;
  record_count: number;
  total_paid_amount: number;
  total_invoice_amount: number;
  min_service_date: string | null;
  max_service_date: string | null;
  filename: string;
  imported_at: string;
}

export interface SettlementCandidateItem {
  id: number;
  statement_no: string;
  tran_id: string | null;
  hn: string | null;
  vn: string | null;
  an: string | null;
  cid: string | null;
  patient_name: string | null;
  patient_type: string;
  service_date: string | null;
  maininscl: string | null;
  subinscl: string | null;
  errorcode: string | null;
  verifycode: string | null;
  debtor_code: string;
  revenue_code: string;
  claimable_amount: number;
  paid_amount: number;
  diff_amount: number;
  settle_action: 'full' | 'partial' | 'writeoff_diff' | 'hold_appeal';
  match_level?: 'exact' | 'strong' | 'weak' | 'none';
  already_settled?: boolean;
  settled_no?: string | null;
  notes?: string;
  /** ยอดเรียกเก็บตามไฟล์ Statement ใช้อ้างอิงเท่านั้น */
  billed_amount?: number;
  /** เหตุผลที่ยังตัดไม่ได้ ว่าง = ผูกกับหนี้ในทะเบียนแล้ว */
  ledger_note?: string | null;
}

export interface SettlementJournalEntry {
  type: 'DEBIT' | 'CREDIT';
  account_code: string;
  account_name: string;
  amount: number;
}

export interface SettlementCandidateResult {
  statement_no: string;
  payer_type: string;
  total_cases: number;
  total_claimable: number;
  total_received: number;
  total_diff: number;
  total_disallowance: number;
  total_overpay: number;
  linked_cases?: number;
  items: SettlementCandidateItem[];
  journal_entries: SettlementJournalEntry[];
  is_balanced: boolean;
}

export interface SettlementBatchHistory {
  id: number;
  settlement_no: string;
  payer_type: string;
  statement_no: string;
  transfer_date: string;
  bank_account: string;
  total_claimable: number;
  total_received: number;
  total_diff: number;
  total_disallowance: number;
  total_overpay: number;
  item_count: number;
  created_by: string;
  notes: string;
  status?: 'ACTIVE' | 'VOIDED' | string;
  voided_by?: string | null;
  voided_at?: string | null;
  void_reason?: string | null;
  attachment_count?: number;
  created_at: string;
}

export interface ClaimDocRequirement {
  code: string;
  label: string;
  required: boolean;
  hint?: string;
}

export interface SettlementAttachmentRecord {
  id: number;
  scope: 'BATCH' | 'VISIT';
  settlement_batch_id: number | null;
  fund_key: string | null;
  patient_type: 'OPD' | 'IPD' | null;
  vn: string | null;
  an: string | null;
  hn: string | null;
  doc_type: string;
  doc_label: string | null;
  original_filename: string;
  stored_filename: string;
  storage_rel_path: string;
  mime_type: string;
  file_size: number;
  sha256: string;
  notes: string | null;
  uploaded_by: string | null;
  created_at: string;
}

export interface SettlementVoucherDetail {
  batch: SettlementBatchHistory & { journal_entries: SettlementJournalEntry[] };
  items: Array<{
    id: number;
    patient_type: string;
    vn: string | null;
    an: string | null;
    hn: string | null;
    cid: string | null;
    patient_name: string | null;
    service_date: string | null;
    pttype: string | null;
    pttype_name: string | null;
    hipdata_code: string | null;
    debtor_code: string | null;
    revenue_code: string | null;
    claimable_amount: number;
    paid_amount: number;
    diff_amount: number;
    settle_action: string;
    error_code: string | null;
    notes: string | null;
  }>;
  attachments?: SettlementAttachmentRecord[];
  hospital: {
    hospital_code: string;
    hospital_name: string;
  };
}

export const fetchSettlementStatements = async (payerType?: string): Promise<SettlementStatementSummary[]> => {
  const query = new URLSearchParams();
  if (payerType) query.set('payerType', payerType);
  const response = await fetch(`/api/receivables/settlement/statements?${query.toString()}`);
  const json = await response.json();
  if (!response.ok || !json.success) {
    throw new Error(json.error || 'ไม่สามารถดึงข้อมูล Statement ได้');
  }
  return json.data || [];
};

export const fetchSettlementCandidates = async (statementNo: string): Promise<SettlementCandidateResult> => {
  const query = new URLSearchParams({ statementNo });
  const response = await fetch(`/api/receivables/settlement/candidates?${query.toString()}`);
  const json = await response.json();
  if (!response.ok || !json.success) {
    throw new Error(json.error || 'ไม่สามารถคำนวณข้อมูลตัดลูกหนี้ได้');
  }
  return json.data;
};

export const executeSettlement = async (payload: {
  payer_type: string;
  statement_no: string;
  transfer_date: string;
  bank_account?: string;
  notes?: string;
  created_by?: string;
  items: any[];
}) => {
  const response = await fetch('/api/receivables/settlement/execute', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const json = await response.json();
  if (!response.ok || !json.success) {
    throw new Error(json.error || 'บันทึกตัดลูกหนี้ไม่สำเร็จ');
  }
  return json.data;
};

export const fetchSettlementHistory = async (limit = 50): Promise<SettlementBatchHistory[]> => {
  const response = await fetch(`/api/receivables/settlement/history?limit=${limit}`);
  const json = await response.json();
  if (!response.ok || !json.success) {
    throw new Error(json.error || 'ไม่สามารถดึงประวัติการตัดลูกหนี้ได้');
  }
  return json.data || [];
};

export const fetchSettlementVoucher = async (id: number): Promise<SettlementVoucherDetail> => {
  const response = await fetch(`/api/receivables/settlement/voucher/${id}`);
  const json = await response.json();
  if (!response.ok || !json.success) {
    throw new Error(json.error || 'ไม่สามารถดึงข้อมูลใบสำคัญได้');
  }
  return json.data;
};

export interface NonNhsoMappedPttype {
  hosxp_code: string;
  hosxp_name: string;
  hipdata_code: string;
  debtor_opd: string;
  debtor_ipd: string;
}

export interface NonNhsoFundCatalogItem {
  key: string;
  name: string;
  shortName: string;
  icon: string;
  category: 'ACT' | 'SSS' | 'GOV' | 'INSURANCE' | 'FOREIGN' | 'INTER_HOSP' | 'OTHER';
  description: string;
  claimChannel: string;
  debtorCodes: string[];
  hipdataCodes?: string[];
  maxPerCaseAmount?: number;
  defaultReferencePrefix: string;
  mapped_pttypes: NonNhsoMappedPttype[];
  doc_checklist?: ClaimDocRequirement[];
}

export interface NonNhsoCandidateItem {
  visit_key: string;
  patient_type: 'OPD' | 'IPD';
  vn: string | null;
  an: string | null;
  hn: string;
  cid: string | null;
  patient_name: string;
  service_date: string;
  pttype: string;
  pttype_name: string;
  hipdata_code: string;
  debtor_code: string;
  debtor_name: string;
  revenue_code: string;
  total_income: number;
  patient_paid_amount: number;
  discount_amount?: number;
  claimable_amount: number;
  mapping_known: boolean;
  already_settled: boolean;
  partial_settled: boolean;
  remaining_amount: number;
  settled_no: string | null;
  already_settled_amount: number;
  advisory_note: string | null;
  doc_count?: number;
  doc_types?: string[];
  rvp_claim?: RvpClaimSummary | null;
}

export type RvpBenefitType = 'INITIAL_30K' | 'EXCESS_FAULT' | 'DEAD_OR_DISABILITY' | 'OTHER';
export type RvpClaimStatus = 'DRAFT' | 'SUBMITTED' | 'PARTIAL_SETTLED' | 'SETTLED' | 'CANCELLED';

export interface RvpClaimSummary {
  id: number;
  claim_doc_no: string;
  status: RvpClaimStatus;
  claim_benefit_type: RvpBenefitType;
  requested_amount: number;
  approved_amount: number | null;
  settled_amount: number;
  accident_date: string | null;
  vehicle_plate: string | null;
  policy_no: string | null;
  insurance_company: string | null;
  rvp_claim_ref: string | null;
  settlement_no: string | null;
}

export interface RvpClaimRequestRecord extends RvpClaimSummary {
  patient_type: 'OPD' | 'IPD';
  vn: string | null;
  an: string | null;
  hn: string;
  cid: string | null;
  patient_name: string;
  vstdate: string | null;
  dchdate: string | null;
  pttype: string | null;
  pttype_name: string | null;
  debtor_account_code: string | null;
  debtor_account_name: string | null;
  accident_place: string | null;
  total_hospital_charge: number;
  paid_by_patient: number;
  settlement_batch_id: number | null;
  pdx: string | null;
  pdx_name: string | null;
  clinical_summary: string | null;
  note: string | null;
  created_by: string;
  updated_by: string | null;
  submitted_at: string | null;
  created_at: string;
  updated_at: string;
  doc_count?: number;
  doc_types?: string[];
}

export interface RvpClaimVisitContext {
  hospital: {
    hospital_code: string;
    hospital_name: string;
  };
  visit: {
    patient_type: 'OPD' | 'IPD';
    vn: string | null;
    an: string | null;
    hn: string;
    cid: string | null;
    patient_name: string;
    sex: string | null;
    age_y: number | null;
    birthday: string | null;
    address_text: string | null;
    phone: string | null;
    vstdate: string | null;
    vsttime: string | null;
    dchdate: string | null;
    pttype: string | null;
    pttype_name: string | null;
    debtor_account_code: string | null;
    debtor_account_name: string | null;
    pdx: string | null;
    pdx_name: string | null;
    total_hospital_charge: number;
    paid_by_patient: number;
    net_debt: number;
  };
  clinical: {
    cc: string | null;
    hpi: string | null;
    diagnoses: Array<{ code: string; name: string; type: string; category: string }>;
    procedures: Array<{ code: string; name: string; category: string }>;
    warnings: string[];
  };
  income_groups: Array<{
    income_name: string;
    item_count: number;
    amount: number;
    discount: number;
    net_amount: number;
  }>;
  items: Array<{
    item_name: string;
    income_name: string;
    qty: number;
    unit_price: number;
    sum_price: number;
    discount: number;
    item_type: string;
  }>;
  existing_claim: RvpClaimRequestRecord | null;
  attachments: SettlementAttachmentRecord[];
  doc_checklist?: ClaimDocRequirement[];
  settlement_summary: {
    settled_amount: number;
    settlement_batch_id: number | null;
    settlement_no: string | null;
  };
}

export interface RvpClaimSavePayload {
  patient_type: 'OPD' | 'IPD';
  vn?: string | null;
  an?: string | null;
  hn: string;
  cid?: string | null;
  patient_name: string;
  vstdate?: string | null;
  dchdate?: string | null;
  pttype?: string | null;
  pttype_name?: string | null;
  debtor_account_code?: string | null;
  debtor_account_name?: string | null;
  accident_date?: string | null;
  accident_place?: string | null;
  vehicle_plate?: string | null;
  policy_no?: string | null;
  insurance_company?: string | null;
  rvp_claim_ref?: string | null;
  claim_benefit_type?: RvpBenefitType;
  total_hospital_charge?: number;
  paid_by_patient?: number;
  requested_amount: number;
  approved_amount?: number | null;
  pdx?: string | null;
  pdx_name?: string | null;
  clinical_summary?: string | null;
  note?: string | null;
  status?: 'DRAFT' | 'SUBMITTED' | 'CANCELLED';
}

export interface NonNhsoCandidateResult {
  fund: Omit<NonNhsoFundCatalogItem, 'mapped_pttypes'>;
  matched_pttypes: NonNhsoMappedPttype[];
  unmapped_notice: string | null;
  total_cases: number;
  unsettled_cases: number;
  total_claimable: number;
  items: NonNhsoCandidateItem[];
  journal_entries: SettlementJournalEntry[];
  is_balanced: boolean;
}

export const fetchNonNhsoFunds = async (): Promise<NonNhsoFundCatalogItem[]> => {
  const response = await fetch('/api/receivables/settlement/non-nhso/funds');
  const json = await response.json();
  if (!response.ok || !json.success) {
    throw new Error(json.error || 'ไม่สามารถดึงรายการกองทุนอื่นได้');
  }
  return json.data || [];
};

export const fetchNonNhsoCandidates = async (params: {
  fundKey: string;
  startDate: string;
  endDate: string;
  patientType?: 'ALL' | 'OPD' | 'IPD';
  pttypeFilter?: string;
  search?: string;
  limit?: number;
}): Promise<NonNhsoCandidateResult> => {
  const query = new URLSearchParams({
    fundKey: params.fundKey,
    startDate: params.startDate,
    endDate: params.endDate,
  });
  if (params.patientType) query.set('patientType', params.patientType);
  if (params.pttypeFilter) query.set('pttypeFilter', params.pttypeFilter);
  if (params.search) query.set('search', params.search);
  if (params.limit) query.set('limit', String(params.limit));

  const response = await fetch(`/api/receivables/settlement/non-nhso/candidates?${query.toString()}`);
  const json = await response.json();
  if (!response.ok || !json.success) {
    throw new Error(json.error || 'ไม่สามารถดึงลูกหนี้ค้างรับจาก HOSxP ได้');
  }
  return json.data;
};

export const executeNonNhsoSettlement = async (payload: {
  fund_key: string;
  reference_doc_no: string;
  transfer_date: string;
  bank_account?: string;
  notes?: string;
  items: Array<{
    patient_type: 'OPD' | 'IPD';
    vn?: string | null;
    an?: string | null;
    claimable_amount: number;
    paid_amount: number;
    settle_action: 'full' | 'partial' | 'writeoff_diff' | 'bad_debt';
    external_ref?: string | null;
    notes?: string | null;
  }>;
}) => {
  const response = await fetch('/api/receivables/settlement/non-nhso/execute', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const json = await response.json();
  if (!response.ok || !json.success) {
    throw new Error(json.error || 'บันทึกตัดลูกหนี้กองทุนอื่นไม่สำเร็จ');
  }
  return json.data;
};

export const voidSettlementBatch = async (id: number, reason: string) => {
  const response = await fetch(`/api/receivables/settlement/void/${id}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ reason }),
  });
  const json = await response.json();
  if (!response.ok || !json.success) {
    throw new Error(json.error || 'ยกเลิกใบสำคัญตัดลูกหนี้ไม่สำเร็จ');
  }
  return json.data;
};

export interface NonNhsoAgingRow {
  key: string;
  label: string;
  icon?: string;
  debtor_codes: string[];
  total_cases: number;
  open_cases: number;
  settled_cases: number;
  total_billed: number;
  total_settled: number;
  total_remaining: number;
  bucket_0_30: number;
  bucket_31_60: number;
  bucket_61_90: number;
  bucket_91_180: number;
  bucket_over_180: number;
}

export interface NonNhsoAgingSummaryResult {
  start_date: string;
  end_date: string;
  as_of_date: string;
  totals: {
    total_cases: number;
    open_cases: number;
    settled_cases: number;
    total_billed: number;
    total_settled: number;
    total_remaining: number;
    bucket_0_30: number;
    bucket_31_60: number;
    bucket_61_90: number;
    bucket_91_180: number;
    bucket_over_180: number;
  };
  by_fund: NonNhsoAgingRow[];
  by_account: NonNhsoAgingRow[];
}

export const fetchNonNhsoAgingSummary = async (params?: {
  startDate?: string;
  endDate?: string;
  asOfDate?: string;
}): Promise<NonNhsoAgingSummaryResult> => {
  const query = new URLSearchParams();
  if (params?.startDate) query.set('startDate', params.startDate);
  if (params?.endDate) query.set('endDate', params.endDate);
  if (params?.asOfDate) query.set('asOfDate', params.asOfDate);
  const response = await fetch(`/api/receivables/settlement/non-nhso/aging?${query.toString()}`);
  const json = await response.json();
  if (!response.ok || !json.success) {
    throw new Error(json.error || 'ไม่สามารถดึงรายงานอายุหนี้กองทุนอื่นได้');
  }
  return json.data;
};

export const TRANSFER_PROOF_DOC_TYPES: ClaimDocRequirement[] = [
  { code: 'TRANSFER_SLIP', label: 'สลิปโอนเงิน / หลักฐานเงินเข้าบัญชี', required: true },
  { code: 'REMITTANCE_ADVICE', label: 'หนังสือแจ้งโอนเงิน / Transfer Advice / Statement กองทุน', required: false },
  { code: 'CHEQUE_COPY', label: 'สำเนาเช็ค / ใบนำฝาก', required: false },
  { code: 'RECEIPT_COPY', label: 'สำเนาใบเสร็จรับเงินโรงพยาบาล', required: false },
  { code: 'OTHER', label: 'เอกสารประกอบการโอนอื่นๆ', required: false },
];

export const fileToBase64Content = (file: File): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const idx = result.indexOf('base64,');
      resolve(idx >= 0 ? result.slice(idx + 7) : result);
    };
    reader.onerror = () => reject(new Error(`ไม่สามารถอ่านไฟล์ ${file.name} ได้`));
    reader.readAsDataURL(file);
  });

export const fetchSettlementAttachments = async (
  params:
    | { scope: 'BATCH'; batchId: number }
    | { scope: 'VISIT'; patientType: 'OPD' | 'IPD'; vn?: string | null; an?: string | null }
): Promise<SettlementAttachmentRecord[]> => {
  const query = new URLSearchParams({ scope: params.scope });
  if (params.scope === 'BATCH') {
    query.set('batchId', String(params.batchId));
  } else {
    query.set('patientType', params.patientType);
    if (params.vn) query.set('vn', params.vn);
    if (params.an) query.set('an', params.an);
  }
  const response = await fetch(`/api/receivables/settlement/attachments?${query.toString()}`);
  const json = await response.json();
  if (!response.ok || !json.success) {
    throw new Error(json.error || 'ไม่สามารถดึงรายการเอกสารแนบได้');
  }
  return json.data || [];
};

export const uploadSettlementAttachment = async (payload: {
  scope: 'BATCH' | 'VISIT';
  settlement_batch_id?: number | null;
  fund_key?: string | null;
  patient_type?: 'OPD' | 'IPD' | null;
  vn?: string | null;
  an?: string | null;
  hn?: string | null;
  doc_type: string;
  doc_label?: string | null;
  original_filename: string;
  mime_type: string;
  content_base64: string;
  notes?: string | null;
}): Promise<SettlementAttachmentRecord> => {
  const response = await fetch('/api/receivables/settlement/attachments', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const json = await response.json();
  if (!response.ok || !json.success) {
    throw new Error(json.error || 'อัปโหลดเอกสารแนบไม่สำเร็จ');
  }
  return json.data;
};

export const deleteSettlementAttachment = async (id: number): Promise<void> => {
  const response = await fetch(`/api/receivables/settlement/attachments/${id}`, {
    method: 'DELETE',
  });
  const json = await response.json();
  if (!response.ok || !json.success) {
    throw new Error(json.error || 'ลบเอกสารแนบไม่สำเร็จ');
  }
};

export const getAttachmentFileUrl = (id: number, download = false) =>
  `/api/receivables/settlement/attachments/${id}/file${download ? '?download=1' : ''}`;

export const openAttachmentWithAuth = async (
  id: number,
  filename: string,
  download = false
): Promise<void> => {
  const response = await fetch(getAttachmentFileUrl(id, download));
  if (!response.ok) {
    throw new Error('ไม่สามารถเปิดไฟล์เอกสารแนบได้');
  }
  const blob = await response.blob();
  const blobUrl = URL.createObjectURL(blob);
  if (download) {
    const a = document.createElement('a');
    a.href = blobUrl;
    a.download = filename || `attachment-${id}`;
    document.body.appendChild(a);
    a.click();
    a.remove();
  } else {
    window.open(blobUrl, '_blank', 'noopener,noreferrer');
  }
  window.setTimeout(() => URL.revokeObjectURL(blobUrl), 60_000);
};

export const fetchRvpClaimVisitContext = async (params: {
  patient_type: 'OPD' | 'IPD';
  vn?: string | null;
  an?: string | null;
}): Promise<RvpClaimVisitContext> => {
  const query = new URLSearchParams({ patient_type: params.patient_type });
  if (params.vn) query.set('vn', params.vn);
  if (params.an) query.set('an', params.an);
  const response = await fetch(`/api/receivables/settlement/rvp-claims/visit?${query.toString()}`);
  const json = await response.json();
  if (!response.ok || !json.success) {
    throw new Error(json.error || 'ไม่สามารถดึงข้อมูลคำขอเบิก พ.ร.บ. ของผู้ป่วยได้');
  }
  return json.data;
};

export const saveRvpClaimRequest = async (
  payload: RvpClaimSavePayload
): Promise<RvpClaimRequestRecord> => {
  const response = await fetch('/api/receivables/settlement/rvp-claims', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const json = await response.json();
  if (!response.ok || !json.success) {
    throw new Error(json.error || 'บันทึกแบบฟอร์มคำขอเบิก พ.ร.บ. ไม่สำเร็จ');
  }
  return json.data;
};

export const fetchRvpClaimList = async (filters?: {
  status?: string;
  start_date?: string;
  end_date?: string;
  keyword?: string;
  limit?: number;
}): Promise<RvpClaimRequestRecord[]> => {
  const query = new URLSearchParams();
  if (filters?.status) query.set('status', filters.status);
  if (filters?.start_date) query.set('start_date', filters.start_date);
  if (filters?.end_date) query.set('end_date', filters.end_date);
  if (filters?.keyword) query.set('keyword', filters.keyword);
  if (filters?.limit) query.set('limit', String(filters.limit));
  const response = await fetch(`/api/receivables/settlement/rvp-claims?${query.toString()}`);
  const json = await response.json();
  if (!response.ok || !json.success) {
    throw new Error(json.error || 'ไม่สามารถดึงรายการคำขอเบิก พ.ร.บ. ได้');
  }
  return json.data || [];
};

