import { Router, type Request } from 'express';
import {
  getAvailableStatements,
  getStatementSettlementCandidates,
  executeSettlement,
  getSettlementHistory,
  getSettlementVoucher,
  getNonNhsoFundsCatalog,
  getNonNhsoHosxpCandidates,
  executeNonNhsoSettlement,
  voidSettlementBatch,
  getNonNhsoAgingSummary,
} from '../receivableSettlementService.js';
import {
  NON_NHSO_FUND_CATALOG,
  TRANSFER_PROOF_DOC_TYPES,
  getClaimDocChecklistForFund,
} from '../nonNhsoFundCatalog.js';
import {
  saveSettlementAttachment,
  listBatchAttachments,
  listVisitAttachments,
  getSettlementAttachmentFile,
  deleteSettlementAttachment,
} from '../settlementAttachmentService.js';
import {
  getRvpClaimVisitContext,
  saveRvpClaimRequest,
  listRvpClaimRequests,
} from '../rvpClaimRequestService.js';

export const receivableSettlementRouter = Router();

// GET /api/receivables/settlement/statements
receivableSettlementRouter.get('/statements', async (req, res) => {
  try {
    const payerType = req.query.payerType ? String(req.query.payerType) : undefined;
    const statements = await getAvailableStatements(payerType);
    return res.json({ success: true, data: statements });
  } catch (error) {
    console.error('Error fetching settlement statements:', error);
    return res.status(500).json({
      success: false,
      error: error instanceof Error ? error.message : 'ไม่สามารถดึงข้อมูล Statement ได้',
    });
  }
});

// GET /api/receivables/settlement/candidates
receivableSettlementRouter.get('/candidates', async (req, res) => {
  try {
    const statementNo = String(req.query.statementNo || '').trim();
    if (!statementNo) {
      return res.status(400).json({ success: false, error: 'กรุณาระบุ Statement No.' });
    }
    const result = await getStatementSettlementCandidates(statementNo);
    return res.json({ success: true, data: result });
  } catch (error) {
    console.error('Error fetching settlement candidates:', error);
    return res.status(500).json({
      success: false,
      error: error instanceof Error ? error.message : 'ไม่สามารถคำนวณข้อมูลตัดลูกหนี้ได้',
    });
  }
});

// POST /api/receivables/settlement/execute
receivableSettlementRouter.post('/execute', async (req, res) => {
  try {
    const actor = (req as Request & { authUser?: { id: number; username: string } }).authUser;
    if (!actor) return res.status(401).json({ success: false, error: 'กรุณาเข้าสู่ระบบ' });
    const result = await executeSettlement(req.body || {}, actor.username);
    return res.json({ success: true, data: result });
  } catch (error) {
    return res.status(400).json({
      success: false,
      error: error instanceof Error ? error.message : 'บันทึกตัดลูกหนี้ไม่สำเร็จ',
    });
  }
});

// GET /api/receivables/settlement/history
receivableSettlementRouter.get('/history', async (req, res) => {
  try {
    const limit = Number(req.query.limit) || 50;
    const history = await getSettlementHistory(limit);
    return res.json({ success: true, data: history });
  } catch (error) {
    console.error('Error fetching settlement history:', error);
    return res.status(500).json({
      success: false,
      error: error instanceof Error ? error.message : 'ไม่สามารถดึงประวัติการตัดลูกหนี้ได้',
    });
  }
});

// GET /api/receivables/settlement/voucher/:id
receivableSettlementRouter.get('/voucher/:id', async (req, res) => {
  try {
    const id = Number(req.params.id);
    if (!id || Number.isNaN(id)) {
      return res.status(400).json({ success: false, error: 'รหัสใบสำคัญไม่ถูกต้อง' });
    }
    const voucher = await getSettlementVoucher(id);
    return res.json({ success: true, data: voucher });
  } catch (error) {
    console.error('Error fetching settlement voucher:', error);
    return res.status(500).json({
      success: false,
      error: error instanceof Error ? error.message : 'ไม่สามารถดึงข้อมูลใบสำคัญได้',
    });
  }
});

// GET /api/receivables/settlement/non-nhso/funds
receivableSettlementRouter.get('/non-nhso/funds', (_req, res) => {
  try {
    const funds = getNonNhsoFundsCatalog();
    return res.json({ success: true, data: funds });
  } catch (error) {
    console.error('Error fetching non-NHSO funds catalog:', error);
    return res.status(500).json({
      success: false,
      error: error instanceof Error ? error.message : 'ไม่สามารถดึงรายการกองทุนอื่นได้',
    });
  }
});

// GET /api/receivables/settlement/non-nhso/candidates
receivableSettlementRouter.get('/non-nhso/candidates', async (req, res) => {
  try {
    const fundKey = String(req.query.fundKey || '').trim();
    const startDate = String(req.query.startDate || '').trim();
    const endDate = String(req.query.endDate || '').trim();
    const patientType = String(req.query.patientType || 'ALL').trim().toUpperCase() as 'ALL' | 'OPD' | 'IPD';
    const pttypeFilter = req.query.pttypeFilter ? String(req.query.pttypeFilter).trim() : undefined;
    const search = req.query.search ? String(req.query.search).trim() : undefined;
    const limit = req.query.limit ? Number(req.query.limit) : undefined;

    if (!fundKey || !startDate || !endDate) {
      return res.status(400).json({
        success: false,
        error: 'กรุณาระบุ fundKey, startDate และ endDate',
      });
    }

    const data = await getNonNhsoHosxpCandidates({
      fundKey,
      startDate,
      endDate,
      patientType,
      pttypeFilter,
      search,
      limit,
    });
    return res.json({ success: true, data });
  } catch (error) {
    console.error('Error fetching non-NHSO candidates:', error);
    const status = error instanceof Error && /ไม่พบกองทุน|ช่วงวันที่ไม่ถูกต้อง/.test(error.message) ? 400 : 500;
    return res.status(status).json({
      success: false,
      error: error instanceof Error ? error.message : 'ไม่สามารถดึงรายการลูกหนี้จาก HOSxP ได้',
    });
  }
});

// POST /api/receivables/settlement/non-nhso/execute
receivableSettlementRouter.post('/non-nhso/execute', async (req, res) => {
  try {
    const actor = (req as Request & { authUser?: { id: number; username: string } }).authUser;
    if (!actor) return res.status(401).json({ success: false, error: 'กรุณาเข้าสู่ระบบ' });
    const result = await executeNonNhsoSettlement(req.body || {}, actor.username);
    return res.json({ success: true, data: result });
  } catch (error) {
    return res.status(400).json({
      success: false,
      error: error instanceof Error ? error.message : 'บันทึกตัดลูกหนี้กองทุนอื่นไม่สำเร็จ',
    });
  }
});

// POST /api/receivables/settlement/void/:id
receivableSettlementRouter.post('/void/:id', async (req, res) => {
  try {
    const actor = (req as Request & { authUser?: { id: number; username: string } }).authUser;
    if (!actor) return res.status(401).json({ success: false, error: 'กรุณาเข้าสู่ระบบ' });
    const id = Number(req.params.id);
    const reason = String(req.body?.reason || '').trim();
    const result = await voidSettlementBatch(id, reason, actor.username);
    return res.json({ success: true, data: result });
  } catch (error) {
    return res.status(400).json({
      success: false,
      error: error instanceof Error ? error.message : 'ยกเลิกใบสำคัญตัดลูกหนี้ไม่สำเร็จ',
    });
  }
});

// GET /api/receivables/settlement/non-nhso/aging
receivableSettlementRouter.get('/non-nhso/aging', async (req, res) => {
  try {
    const startDate = req.query.startDate ? String(req.query.startDate).trim() : undefined;
    const endDate = req.query.endDate ? String(req.query.endDate).trim() : undefined;
    const asOfDate = req.query.asOfDate ? String(req.query.asOfDate).trim() : undefined;
    const data = await getNonNhsoAgingSummary({ startDate, endDate, asOfDate });
    return res.json({ success: true, data });
  } catch (error) {
    console.error('Error fetching non-NHSO aging summary:', error);
    const status = error instanceof Error && /ไม่ถูกต้อง/.test(error.message) ? 400 : 500;
    return res.status(status).json({
      success: false,
      error: error instanceof Error ? error.message : 'ไม่สามารถคำนวณอายุหนี้กองทุนอื่นได้',
    });
  }
});

// GET /api/receivables/settlement/attachments/doc-types
receivableSettlementRouter.get('/attachments/doc-types', (_req, res) => {
  const byFund = Object.fromEntries(
    NON_NHSO_FUND_CATALOG.map((f) => [f.key, getClaimDocChecklistForFund(f.key)])
  );
  return res.json({
    success: true,
    data: {
      transfer_proof: TRANSFER_PROOF_DOC_TYPES,
      by_fund: byFund,
    },
  });
});

// GET /api/receivables/settlement/attachments
receivableSettlementRouter.get('/attachments', async (req, res) => {
  try {
    const scope = String(req.query.scope || '').trim().toUpperCase();
    if (scope === 'BATCH') {
      const batchId = Number(req.query.batchId);
      const list = await listBatchAttachments(batchId);
      return res.json({ success: true, data: list });
    }
    if (scope === 'VISIT') {
      const patientType = String(req.query.patientType || '').trim().toUpperCase() as 'OPD' | 'IPD';
      const vn = req.query.vn ? String(req.query.vn).trim() : null;
      const an = req.query.an ? String(req.query.an).trim() : null;
      const list = await listVisitAttachments({ patientType, vn, an });
      return res.json({ success: true, data: list });
    }
    return res.status(400).json({ success: false, error: 'กรุณาระบุ scope=BATCH หรือ scope=VISIT' });
  } catch (error) {
    return res.status(400).json({
      success: false,
      error: error instanceof Error ? error.message : 'ไม่สามารถดึงรายการเอกสารแนบได้',
    });
  }
});

// POST /api/receivables/settlement/attachments
receivableSettlementRouter.post('/attachments', async (req, res) => {
  try {
    const actor = (req as Request & { authUser?: { id: number; username: string } }).authUser;
    if (!actor) return res.status(401).json({ success: false, error: 'กรุณาเข้าสู่ระบบ' });
    const saved = await saveSettlementAttachment(req.body || {}, actor.username);
    return res.json({ success: true, data: saved });
  } catch (error) {
    return res.status(400).json({
      success: false,
      error: error instanceof Error ? error.message : 'อัปโหลดเอกสารแนบไม่สำเร็จ',
    });
  }
});

// GET /api/receivables/settlement/attachments/:id/file
receivableSettlementRouter.get('/attachments/:id/file', async (req, res) => {
  try {
    const id = Number(req.params.id);
    const download = String(req.query.download || '') === '1';
    const { record, absolutePath } = await getSettlementAttachmentFile(id);
    const asciiFallback = record.original_filename.replace(/[^\x20-\x7E]/g, '_') || 'attachment';
    const disposition = download ? 'attachment' : 'inline';
    res.setHeader('Content-Type', record.mime_type);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader(
      'Content-Disposition',
      `${disposition}; filename="${asciiFallback}"; filename*=UTF-8''${encodeURIComponent(record.original_filename)}`
    );
    return res.sendFile(absolutePath);
  } catch (error) {
    return res.status(404).json({
      success: false,
      error: error instanceof Error ? error.message : 'ไม่พบไฟล์เอกสารแนบ',
    });
  }
});

// DELETE /api/receivables/settlement/attachments/:id
receivableSettlementRouter.delete('/attachments/:id', async (req, res) => {
  try {
    const actor = (req as Request & { authUser?: { id: number; username: string } }).authUser;
    if (!actor) return res.status(401).json({ success: false, error: 'กรุณาเข้าสู่ระบบ' });
    const id = Number(req.params.id);
    const result = await deleteSettlementAttachment(id, actor.username);
    return res.json({ success: true, data: result });
  } catch (error) {
    return res.status(400).json({
      success: false,
      error: error instanceof Error ? error.message : 'ลบเอกสารแนบไม่สำเร็จ',
    });
  }
});

// ==========================================
// RVP (พ.ร.บ.) Individual Claim Request Endpoints
// ==========================================

// GET /api/receivables/settlement/rvp-claims
receivableSettlementRouter.get('/rvp-claims', async (req, res) => {
  try {
    const status = req.query.status ? String(req.query.status) : null;
    const start_date = req.query.start_date ? String(req.query.start_date) : null;
    const end_date = req.query.end_date ? String(req.query.end_date) : null;
    const keyword = req.query.keyword ? String(req.query.keyword) : null;
    const limit = req.query.limit ? Number(req.query.limit) : 100;
    const items = await listRvpClaimRequests({ status, start_date, end_date, keyword, limit });
    return res.json({ success: true, data: items });
  } catch (error) {
    return res.status(400).json({
      success: false,
      error: error instanceof Error ? error.message : 'ไม่สามารถโหลดรายการคำขอเบิก พ.ร.บ. ได้',
    });
  }
});

// GET /api/receivables/settlement/rvp-claims/visit
receivableSettlementRouter.get('/rvp-claims/visit', async (req, res) => {
  try {
    const patient_type = String(req.query.patient_type || 'OPD').toUpperCase() === 'IPD' ? 'IPD' : 'OPD';
    const vn = req.query.vn ? String(req.query.vn) : null;
    const an = req.query.an ? String(req.query.an) : null;
    const context = await getRvpClaimVisitContext({ patient_type, vn, an });
    return res.json({ success: true, data: context });
  } catch (error) {
    return res.status(400).json({
      success: false,
      error: error instanceof Error ? error.message : 'ไม่สามารถดึงข้อมูลผู้ป่วยสำหรับคำขอเบิก พ.ร.บ. ได้',
    });
  }
});

// POST /api/receivables/settlement/rvp-claims
receivableSettlementRouter.post('/rvp-claims', async (req, res) => {
  try {
    const actor = (req as Request & { authUser?: { id: number; username: string } }).authUser;
    if (!actor) return res.status(401).json({ success: false, error: 'กรุณาเข้าสู่ระบบ' });
    const saved = await saveRvpClaimRequest(req.body, actor.username);
    return res.json({ success: true, data: saved });
  } catch (error) {
    return res.status(400).json({
      success: false,
      error: error instanceof Error ? error.message : 'บันทึกแบบฟอร์มขอเบิก พ.ร.บ. ไม่สำเร็จ',
    });
  }
});
