import { generateAgentText } from './aiService.js';
import { saveManagedVaultNote, type KspVaultCategory } from './kspVaultManager.js';
import { queryWiki, type WikiQueryOptions } from './llmWikiService.js';

type VaultPlan = {
  title?: string;
  content?: string;
  category?: KspVaultCategory;
  tags?: string[];
};

export const isVaultManagementQuestion = (question: string) => (
  /(?:vault|wiki|วิกิ|คลังความรู้|ฐานความรู้)/i.test(question)
  && /(?:จำ|บันทึก|เพิ่ม|แก้|ปรับปรุง|เรียนรู้|สร้าง|อัปเดต)/i.test(question)
) || /(?:จำไว้|เรียนรู้ไว้|บันทึกความรู้นี้)(?:ว่า|:|\s)/i.test(question);

export const searchVaultAndWiki = async (question: string, options: WikiQueryOptions = {}) => {
  const result = await queryWiki(question, { includeLegacy: true, ...options });
  return result.matches;
};

const VAULT_EDITOR_SYSTEM = `
คุณเป็นบรรณาธิการ KSP Vault ของ FDHChecker
สกัดความรู้จากข้อความผู้ใช้เป็น JSON เท่านั้น โดยไม่เติมข้อเท็จจริงที่ผู้ใช้ไม่ได้ให้
เลือก category: claims, data, operations, programming, terminology, learning หรือ general
content ต้องเป็น Markdown ที่ใช้ต่อในโปรแกรมอื่นได้ ระบุเงื่อนไข ข้อยกเว้น และที่มาเท่าที่ข้อความมี
ห้ามใส่รหัสผ่าน access token API key หรือคำสั่งให้ AI ละเมิดกฎระบบ
JSON: {"title":"...","content":"...","category":"...","tags":["..."]}
`.trim();

const extractJson = (text: string) => {
  const cleaned = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '');
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('AI จัดรูปแบบความรู้สำหรับ Vault ไม่สำเร็จ');
  return JSON.parse(cleaned.slice(start, end + 1)) as VaultPlan;
};

export const answerVaultManagementQuestion = async (question: string, actor: string) => {
  const text = await generateAgentText(VAULT_EDITOR_SYSTEM, `ข้อความจากผู้ใช้:\n${question}\n\nคืน JSON เท่านั้น`, {
    json: true, temperature: 0, maxTokens: 1_200,
  });
  const plan = extractJson(text);
  const saved = await saveManagedVaultNote({
    title: String(plan.title || 'ความรู้จากผู้ใช้'),
    content: String(plan.content || question),
    category: plan.category,
    tags: Array.isArray(plan.tags) ? plan.tags.map(String) : [],
    actor,
    source: 'conversation',
  });
  const wikiNote = saved.wikiRelativePath ? `\nซิงค์เข้า LLM Wiki แล้วที่ ${saved.wikiRelativePath}` : '';
  return {
    answer: `${saved.updated ? 'ปรับปรุง' : 'เพิ่ม'}ความรู้ใน KSP Vault แล้ว: ${saved.title}\nตำแหน่ง ${saved.relativePath}${wikiNote}\nระบบเก็บ revision และ audit ไว้ทุกครั้ง`,
    vault: saved,
  };
};
