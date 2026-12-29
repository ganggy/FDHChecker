/**
 * ตรวจว่าหน้าเว็บ e-Claim ยังล็อกอินอยู่ และพยายามต่อการล็อกอินก่อนขอให้ผู้ใช้สแกน ThaID ใหม่
 *
 * หน้าเว็บเดิมของ e-Claim ตอบ HTTP 200 พร้อมข้อความ "ไม่มีสิทธิ์" ทั้งเมื่อการล็อกอินหลุดและเมื่อบัญชีไม่มีสิทธิ์เมนูนั้นจริง
 * จึงต้องต่อการล็อกอินแล้วเปิดซ้ำ และเทียบกับหน้าที่เคยเปิดได้ เพื่อไม่ให้ขอสแกน ThaID วนไม่จบ
 */
import type { Page } from 'playwright';
import { isEclaimLoginPage, type EclaimPageSnapshot } from './eclaimWorkerOutcome.js';

export type EclaimPageState = 'ok' | 'login' | 'blocked';
export type EclaimOpenResult = 'ok' | 'page_blocked' | 'expired';

export interface EclaimPageHistory {
  /** หน้าที่เคยเปิดได้ในการเชื่อมต่อนี้ */
  opened: Set<string>;
  /** หน้าที่ต่อการล็อกอินแล้วก็ยังเปิดไม่ได้ ขณะที่หน้าอื่นเปิดได้ */
  blocked: Set<string>;
}

export const createEclaimPageHistory = (): EclaimPageHistory => ({ opened: new Set(), blocked: new Set() });

export const classifyEclaimPage = (snapshot: EclaimPageSnapshot): EclaimPageState => {
  if (isEclaimLoginPage(snapshot)) return 'login';
  if (
    snapshot.bodyText.includes('คุณไม่มีสิทธิ์เข้าใช้งาน')
    || snapshot.bodyText.includes('has no explicit mapping for /error')
    || snapshot.title.toLowerCase().includes('error')
  ) return 'blocked';
  return 'ok';
};

export const readEclaimPageState = async (page: Page): Promise<EclaimPageState> => {
  const content = await page.evaluate(() => ({
    title: document.title || '',
    bodyText: document.body?.innerText || document.body?.textContent || '',
    hasLoginForm: Boolean(document.querySelector('form[action*="LoginSSOAction"], button.btn-sso, #social-thaid'))
      || Array.from(document.querySelectorAll<HTMLElement>('input[type="password"]')).some((el) => el.offsetParent !== null),
  })).catch(() => ({ title: '', bodyText: '', hasLoginForm: false }));
  return classifyEclaimPage({ url: page.url(), ...content });
};

const pageKey = (url: string) => url.split('#')[0];

/**
 * เปิดหน้า e-Claim และคืนผลว่าใช้งานได้หรือไม่ ถ้าหลุดจะเรียก renew หนึ่งครั้งแล้วเปิดซ้ำ
 * ถ้าเปิดหน้าไม่สำเร็จ (เช่น หมดเวลา) จะโยน error จาก page.goto ออกไป
 */
export const openEclaimPage = async (
  page: Page,
  history: EclaimPageHistory,
  url: string,
  renew: () => Promise<void>,
  options: { timeout?: number; settleMs?: number } = {},
): Promise<EclaimOpenResult> => {
  const { timeout = 30000, settleMs = 450 } = options;
  const key = pageKey(url);
  const visit = async (target: string): Promise<EclaimPageState> => {
    await page.goto(target, { waitUntil: 'domcontentloaded', timeout });
    await page.waitForTimeout(settleMs);
    return readEclaimPageState(page);
  };
  const markOpened = (): EclaimOpenResult => {
    history.opened.add(key);
    history.blocked.delete(key);
    return 'ok';
  };

  const firstState = await visit(url);
  if (firstState === 'ok') return markOpened();
  if (firstState === 'blocked' && history.blocked.has(key)) return 'page_blocked';

  await renew().catch(() => undefined);
  const renewedState = await visit(url);
  if (renewedState === 'ok') return markOpened();
  if (renewedState === 'login') return 'expired';

  const otherOpenedPage = Array.from(history.opened).reverse().find((opened) => opened !== key);
  const otherState = otherOpenedPage ? await visit(otherOpenedPage).catch(() => 'blocked' as const) : null;
  if (otherState === 'ok' || (otherState === null && !history.opened.has(key))) {
    history.blocked.add(key);
    return 'page_blocked';
  }
  return 'expired';
};
