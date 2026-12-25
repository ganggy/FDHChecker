import { fetchWithTimeout } from './httpClient.js';
import { parseFdhTrackResponse, type ParsedFdhTrackResult } from './fdhExport.js';

const RETRYABLE_STATUS = new Set([408, 429, 502, 503, 504]);
const MAX_ATTEMPTS = 3;
const MAX_WAIT_MS = 10_000;

export interface FdhTrackCallResult {
  parsed: ParsedFdhTrackResult;
  payload: unknown;
  httpStatus: number;
}

/**
 * เรียก track_trans ของ FDH หนึ่งชุดงาน โดย worker ทุกตัวใช้ token และช่วงพักร่วมกัน
 * - ถูกจำกัดความถี่หรือเครือข่ายขัดข้อง: พักทั้งชุดแล้วลองใหม่
 * - token หมดอายุ (401): ขอใหม่ครั้งเดียวแล้วลองรายการนั้นอีกครั้ง
 */
export const createFdhTrackClient = (options: {
  url: string;
  token: string;
  refreshToken?: () => Promise<string>;
  fetchImpl?: typeof fetchWithTimeout;
  sleep?: (ms: number) => Promise<void>;
}) => {
  const doFetch = options.fetchImpl ?? fetchWithTimeout;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  let token = options.token;
  let refreshing: Promise<string> | null = null;
  let pauseUntil = 0;

  const waitForPause = async () => {
    const remaining = pauseUntil - Date.now();
    if (remaining > 0) await sleep(remaining);
  };

  const backOff = async (attempt: number, retryAfter: string | null) => {
    const seconds = Number(retryAfter);
    const wait = retryAfter && Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : 700 * 2 ** attempt;
    pauseUntil = Math.max(pauseUntil, Date.now() + Math.min(wait, MAX_WAIT_MS));
    await waitForPause();
  };

  const renewToken = async (rejectedToken: string) => {
    if (token !== rejectedToken) return; // worker อื่นขอใหม่ให้แล้ว
    refreshing ??= options.refreshToken!().finally(() => { refreshing = null; });
    token = await refreshing;
  };

  return async (body: Record<string, string>): Promise<FdhTrackCallResult> => {
    let renewed = false;
    for (let attempt = 0; ; attempt += 1) {
      await waitForPause();
      const usedToken = token;
      const isLastAttempt = attempt >= MAX_ATTEMPTS - 1;
      let response: Response;
      try {
        response = await doFetch(options.url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${usedToken}` },
          body: JSON.stringify(body),
        }, 15_000);
      } catch (error) {
        if (isLastAttempt) throw error;
        await backOff(attempt, null);
        continue;
      }

      let payload: unknown = null;
      try { payload = await response.json(); } catch { /* parser จะถือว่าเป็นคำตอบที่อ่านไม่ได้ */ }

      const bodyStatus = Number((payload as Record<string, unknown> | null)?.status);
      const unauthorized = response.status === 401 || bodyStatus === 401;
      if (unauthorized && options.refreshToken && !renewed && !isLastAttempt) {
        renewed = true;
        await renewToken(usedToken);
        continue;
      }
      if (RETRYABLE_STATUS.has(response.status) && !isLastAttempt) {
        await backOff(attempt, response.headers.get('retry-after'));
        continue;
      }
      return { parsed: parseFdhTrackResponse(payload, response.status), payload, httpStatus: response.status };
    }
  };
};
