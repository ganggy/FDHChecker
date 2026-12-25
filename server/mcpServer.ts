import crypto from 'crypto';
import path from 'path';
import type { Request, Response, Router } from 'express';
import express from 'express';
import { getAiAccessKey, isAccessKeyMatch } from './aiAuth.js';
import { answerErrorAnalysisQuestion, loadErrorCatalog, parseErrorAnalysisIntent } from './aiErrorTools.js';
import { answerOperationalQuestion, parseOperationalIntent } from './aiOperationalTools.js';
import { executeReadOnlyQuery } from './aiReadOnlyQuery.js';
import { searchVaultAndWiki } from './aiVaultAgent.js';
import { getDailyClaimMonitor } from './dailyClaimMonitorService.js';
import { listRepstmArchiveFiles } from './repstmServerArchiveService.js';

export const MCP_PROTOCOL_VERSION = '2025-03-26';
export const MCP_SERVER_INFO = {
  name: 'fdh-checker-mcp',
  version: '1.0.90',
};

export interface McpToolDefinition {
  name: string;
  description: string;
  inputSchema: {
    type: 'object';
    properties: Record<string, Record<string, unknown>>;
    required?: string[];
  };
  annotations?: {
    readOnlyHint: true;
    destructiveHint: false;
    idempotentHint: true;
  };
}

export interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

export interface JsonRpcResponse {
  jsonrpc: '2.0';
  id: string | number | null;
  result?: unknown;
  error?: {
    code: number;
    message: string;
    data?: unknown;
  };
}

export const MCP_TOOLS: McpToolDefinition[] = [
  {
    name: 'fdh_daily_claim_summary',
    description:
      'สรุปภาพรวมงานเคลมรายวันหรือช่วงวันที่ของโรงพยาบาล (จำนวนเคส OPD/IPD, เปอร์เซ็นต์ปิดสิทธิ EP, ค้างส่ง FDH, ติด C/Reject, ผ่าน REP, ยอดเงิน และสรุปแยกตามกองทุนสิทธิ — ไม่คืนข้อมูลส่วนบุคคลผู้ป่วย)',
    inputSchema: {
      type: 'object',
      properties: {
        startDate: { type: 'string', description: 'วันที่เริ่มต้น รูปแบบ YYYY-MM-DD (ค.ศ.) เช่น 2026-12-01' },
        endDate: { type: 'string', description: 'วันที่สิ้นสุด รูปแบบ YYYY-MM-DD (ถ้าไม่ระบุจะใช้เท่ากับ startDate)' },
        patientType: { type: 'string', enum: ['ALL', 'OPD', 'IPD'], description: 'ประเภทผู้ป่วย (ค่าเริ่มต้น ALL)' },
        fundGroup: {
          type: 'string',
          enum: ['ALL', 'UCS', 'OFC', 'LGO', 'SSS', 'OTHER'],
          description: 'กลุ่มกองทุนสิทธิ (ค่าเริ่มต้น ALL)',
        },
      },
      required: ['startDate'],
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
  },
  {
    name: 'fdh_explain_error_code',
    description:
      'ค้นหาคำอธิบายรหัส Error / รหัสติด C ของ สปสช. และแนวทางแก้ไข (เช่น 305, 231, 239, 514, C01)',
    inputSchema: {
      type: 'object',
      properties: {
        code: { type: 'string', description: 'รหัส Error หรือคำค้น เช่น 305, C-231, 514' },
      },
      required: ['code'],
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
  },
  {
    name: 'fdh_error_analysis',
    description:
      'วิเคราะห์สถิติการติด C / Reject / Error จากฐานข้อมูล REP จริงของโรงพยาบาลตามคำถามภาษาไทย',
    inputSchema: {
      type: 'object',
      properties: {
        question: { type: 'string', description: 'คำถามเกี่ยวกับ Error/ติด C เช่น เดือนนี้ติด C อะไรเยอะสุด' },
      },
      required: ['question'],
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
  },
  {
    name: 'fdh_operational_query',
    description:
      'ตอบคำถามปฏิบัติการเคลมของโรงพยาบาล เช่น ภาพรวมงานเคลมวันนี้ แผนกที่ติด Error สูงสุด เคสค้างส่ง FDH',
    inputSchema: {
      type: 'object',
      properties: {
        question: { type: 'string', description: 'คำถามปฏิบัติการงานเคลมภาษาไทย' },
      },
      required: ['question'],
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
  },
  {
    name: 'fdh_search_wiki',
    description:
      'ค้นหาคู่มือ เงื่อนไขการเบิกจ่าย สิทธิประโยชน์ PPFS กองทุนเฉพาะ และแนวทางปฏิบัติจาก LLM Wiki ของโรงพยาบาล',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'คำค้นหา เช่น คัดกรองโลหิตจาง, LGO, OFC Approve Code, UUC1' },
        limit: { type: 'number', description: 'จำนวนผลลัพธ์สูงสุด (1-10, ค่าเริ่มต้น 5)' },
      },
      required: ['query'],
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
  },
  {
    name: 'fdh_repstm_archive_summary',
    description:
      'ดูสรุปคลังไฟล์ REP / STM / INV ที่จัดเก็บบนเซิร์ฟเวอร์ แยกตามเดือนและประเภทไฟล์',
    inputSchema: {
      type: 'object',
      properties: {
        yearMonth: { type: 'string', description: 'รหัสเดือน YYYYMM เช่น 202612 (ไม่ระบุ = ทุกเดือน)' },
        fileType: { type: 'string', enum: ['ALL', 'REP', 'STM', 'INV'], description: 'ประเภทไฟล์' },
      },
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
  },
  {
    name: 'fdh_readonly_sql',
    description:
      'รันคำสั่ง SQL แบบ Read-Only (SELECT เท่านั้น) ผ่านตัวตรวจสอบความปลอดภัย SQL Validator สำหรับวิเคราะห์ข้อมูลสถิติ',
    inputSchema: {
      type: 'object',
      properties: {
        sql: { type: 'string', description: 'คำสั่ง SELECT SQL (ห้าม INSERT/UPDATE/DELETE/DDL)' },
      },
      required: ['sql'],
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
  },
];

export const getMcpAccessKey = (): string | null => {
  const mcpKey = process.env.FDH_MCP_API_KEY?.trim();
  if (mcpKey) return mcpKey;
  return getAiAccessKey();
};

export const extractMcpRequestKey = (req: Request): string => {
  const authHeader = String(req.header('authorization') || '').trim();
  if (/^Bearer\s+/i.test(authHeader)) {
    return authHeader.replace(/^Bearer\s+/i, '').trim();
  }
  const mcpHeader = String(req.header('x-mcp-api-key') || '').trim();
  if (mcpHeader) return mcpHeader;
  return String(req.header('x-fdh-ai-key') || '').trim();
};

export type McpToolExecutor = (name: string, args: Record<string, unknown>) => Promise<unknown>;

export const executeDefaultMcpTool: McpToolExecutor = async (name, args) => {
  if (name === 'fdh_daily_claim_summary') {
    const startDate = String(args.startDate || '').trim();
    const endDate = String(args.endDate || startDate).trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate) || !/^\d{4}-\d{2}-\d{2}$/.test(endDate)) {
      throw new Error('startDate และ endDate ต้องอยู่ในรูปแบบ YYYY-MM-DD');
    }
    const patientType = (['ALL', 'OPD', 'IPD'].includes(String(args.patientType || 'ALL').toUpperCase())
      ? String(args.patientType || 'ALL').toUpperCase()
      : 'ALL') as 'ALL' | 'OPD' | 'IPD';
    const fund = String(args.fundGroup || 'ALL').toUpperCase();
    const report = await getDailyClaimMonitor({ startDate, endDate, patientType, fund });
    // Return aggregate summary only — never expose raw patient PII rows via MCP summary tool
    return {
      period: { startDate, endDate, patientType, fundGroup: fund },
      summary: report.summary,
      fundBreakdown: report.fundBreakdown,
      departmentBreakdown: report.departmentBreakdown.slice(0, 20),
      dailyTrend: report.dailyTrend,
      note: 'ส่งคืนเฉพาะข้อมูลสรุปเชิงสถิติ (ไม่รวมข้อมูลส่วนบุคคลผู้ป่วย)',
    };
  }

  if (name === 'fdh_explain_error_code') {
    const rawCode = String(args.code || '').trim().toUpperCase().replace(/^C-?/, '');
    if (!rawCode) throw new Error('กรุณาระบุรหัส Error (code)');
    const catalog = loadErrorCatalog();
    const matches = Object.entries(catalog.codes || {})
      .filter(([code, desc]) => {
        const hay = `${code} ${String(desc || '')}`.toUpperCase();
        return code.toUpperCase() === rawCode || hay.includes(rawCode);
      })
      .slice(0, 10)
      .map(([code, description]) => ({ code, description: String(description || '') }));
    return { query: rawCode, count: matches.length, matches };
  }

  if (name === 'fdh_error_analysis') {
    const question = String(args.question || '').trim();
    if (!question) throw new Error('กรุณาระบุคำถาม (question)');
    const intent = parseErrorAnalysisIntent(question);
    if (!intent) {
      return {
        matched: false,
        message: 'ไม่พบรูปแบบคำถามวิเคราะห์ Error ที่รองรับ ลองถามเช่น "เดือนนี้ติด C อะไรเยอะสุด" หรือ "วิเคราะห์ error 305"',
      };
    }
    return await answerErrorAnalysisQuestion(intent);
  }

  if (name === 'fdh_operational_query') {
    const question = String(args.question || '').trim();
    if (!question) throw new Error('กรุณาระบุคำถาม (question)');
    const intent = parseOperationalIntent(question);
    if (!intent) {
      return {
        matched: false,
        message: 'ไม่พบรูปแบบคำถามปฏิบัติการที่รองรับ ลองถามเช่น "สรุปงานเคลมวันนี้" หรือ "แผนกไหนติด error เยอะสุด"',
      };
    }
    return await answerOperationalQuestion(intent);
  }

  if (name === 'fdh_search_wiki') {
    const query = String(args.query || '').trim();
    if (!query) throw new Error('กรุณาระบุคำค้นหา (query)');
    const limit = Math.min(10, Math.max(1, Number(args.limit) || 5));
    const matches = await searchVaultAndWiki(query);
    return { query, count: Math.min(matches.length, limit), matches: matches.slice(0, limit) };
  }

  if (name === 'fdh_repstm_archive_summary') {
    const yearMonth = String(args.yearMonth || '').trim() || undefined;
    const fileType = String(args.fileType || '').trim().toUpperCase() || undefined;
    const rootDir = path.resolve(process.cwd(), 'downloads/nhso-repstm');
    const result = await listRepstmArchiveFiles(rootDir, {
      yearMonth,
      fileType: fileType && fileType !== 'ALL' ? fileType : undefined,
    });
    return {
      summary: result.summary,
      months: result.months.slice(0, 24),
      sampleFiles: result.files.slice(0, 20).map((f) => ({
        filename: f.filename,
        fileType: f.fileType,
        monthLabel: f.monthLabel,
        schemeLabel: f.schemeLabel,
        patientType: f.patientType,
        sizeBytes: f.sizeBytes,
      })),
    };
  }

  if (name === 'fdh_readonly_sql') {
    const sql = String(args.sql || '').trim();
    if (!sql) throw new Error('กรุณาระบุคำสั่ง SQL (sql)');
    return await executeReadOnlyQuery(sql);
  }

  throw new Error(`ไม่พบ MCP Tool ชื่อ "${name}"`);
};

export const handleMcpJsonRpc = async (
  body: JsonRpcRequest,
  executor: McpToolExecutor = executeDefaultMcpTool,
): Promise<JsonRpcResponse | null> => {
  const id = body?.id ?? null;
  const method = String(body?.method || '').trim();

  if (body?.jsonrpc !== '2.0' || !method) {
    return {
      jsonrpc: '2.0',
      id,
      error: { code: -32600, message: 'Invalid JSON-RPC 2.0 request' },
    };
  }

  // Notifications (no id) require no response payload
  if (method.startsWith('notifications/')) {
    return null;
  }

  if (method === 'ping') {
    return { jsonrpc: '2.0', id, result: {} };
  }

  if (method === 'initialize') {
    return {
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: MCP_PROTOCOL_VERSION,
        capabilities: {
          tools: { listChanged: false },
        },
        serverInfo: MCP_SERVER_INFO,
        instructions:
          'FDH Checker Read-Only MCP Server สำหรับโรงพยาบาล ใช้เรียกข้อมูลสรุปงานเคลม วิเคราะห์ Error ติด C ค้นหา LLM Wiki และ Read-Only SQL เท่านั้น',
      },
    };
  }

  if (method === 'tools/list') {
    return {
      jsonrpc: '2.0',
      id,
      result: {
        tools: MCP_TOOLS,
      },
    };
  }

  if (method === 'tools/call') {
    const params = body.params || {};
    const toolName = String(params.name || '').trim();
    const toolArgs = (params.arguments && typeof params.arguments === 'object' && !Array.isArray(params.arguments))
      ? (params.arguments as Record<string, unknown>)
      : {};
    const exists = MCP_TOOLS.some((t) => t.name === toolName);
    if (!exists) {
      return {
        jsonrpc: '2.0',
        id,
        error: { code: -32602, message: `Unknown tool: ${toolName}` },
      };
    }
    try {
      const output = await executor(toolName, toolArgs);
      return {
        jsonrpc: '2.0',
        id,
        result: {
          content: [
            {
              type: 'text',
              text: typeof output === 'string' ? output : JSON.stringify(output, null, 2),
            },
          ],
          structuredContent: typeof output === 'object' && output !== null ? output : { value: output },
          isError: false,
        },
      };
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Tool execution failed';
      return {
        jsonrpc: '2.0',
        id,
        result: {
          content: [{ type: 'text', text: `Error: ${msg}` }],
          isError: true,
        },
      };
    }
  }

  return {
    jsonrpc: '2.0',
    id,
    error: { code: -32601, message: `Method not found: ${method}` },
  };
};

export const createMcpRouter = (executor: McpToolExecutor = executeDefaultMcpTool): Router => {
  const router = express.Router();

  const requireMcpAuth = (req: Request, res: Response, next: () => void) => {
    const configuredKey = getMcpAccessKey();
    if (!configuredKey) {
      return res.status(503).json({
        jsonrpc: '2.0',
        id: null,
        error: {
          code: -32001,
          message: 'MCP Server ยังไม่ได้ตั้งค่า API Key (กรุณาตั้งค่า FDH_MCP_API_KEY หรือ FDH_AI_ACCESS_KEY บนเซิร์ฟเวอร์)',
        },
      });
    }
    const candidate = extractMcpRequestKey(req);
    if (!candidate || !isAccessKeyMatch(candidate, configuredKey)) {
      return res.status(401).json({
        jsonrpc: '2.0',
        id: null,
        error: { code: -32002, message: 'Unauthorized: invalid or missing MCP Bearer token' },
      });
    }
    next();
  };

  router.get('/', requireMcpAuth, (_req, res) => {
    res.json({
      ok: true,
      transport: 'streamable-http',
      protocolVersion: MCP_PROTOCOL_VERSION,
      serverInfo: MCP_SERVER_INFO,
      readOnly: true,
      toolCount: MCP_TOOLS.length,
      tools: MCP_TOOLS.map((t) => ({ name: t.name, description: t.description })),
    });
  });

  router.post('/', requireMcpAuth, async (req, res) => {
    const sessionId = String(req.header('mcp-session-id') || '').trim() || crypto.randomUUID();
    res.setHeader('Mcp-Session-Id', sessionId);

    const payload = req.body;
    if (Array.isArray(payload)) {
      const responses = (
        await Promise.all(payload.map((item) => handleMcpJsonRpc(item as JsonRpcRequest, executor)))
      ).filter((r): r is JsonRpcResponse => r !== null);
      if (responses.length === 0) return res.status(202).end();
      return res.json(responses);
    }

    const response = await handleMcpJsonRpc(payload as JsonRpcRequest, executor);
    if (response === null) {
      return res.status(202).end();
    }
    return res.json(response);
  });

  router.delete('/', requireMcpAuth, (_req, res) => {
    res.status(204).end();
  });

  return router;
};
