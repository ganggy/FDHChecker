export const formatLocalDateInput = (date: Date = new Date()): string => {
  const offsetMs = date.getTimezoneOffset() * 60 * 1000;
  return new Date(date.getTime() - offsetMs).toISOString().slice(0, 10);
};

/** วันที่ตามปฏิทินไทย ไม่ขึ้นกับเขตเวลาของเครื่อง (toISOString ให้วันของ UTC จึงเป็นเมื่อวานก่อน 07:00 น.) */
export const bangkokDate = (now: Date = new Date()): string =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok' }).format(now);

/** วันเวลาไทยรูปแบบ YYYY-MM-DD HH:mm:ss */
export const bangkokDateTime = (now: Date = new Date()): string =>
  `${bangkokDate(now)} ${new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Bangkok', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }).format(now)}`;

/** วันแรกและวันสุดท้ายของเดือนตามปฏิทินไทย offset -1 คือเดือนก่อน */
export const bangkokMonthRange = (offset = 0, now: Date = new Date()): { start: string; end: string } => {
  const [year, month] = bangkokDate(now).split('-').map(Number);
  const day = (monthIndex: number, date: number) => new Date(Date.UTC(year, monthIndex, date)).toISOString().slice(0, 10);
  return { start: day(month - 1 + offset, 1), end: day(month + offset, 0) };
};

/** ค่า DATE ที่ driver MySQL แปลงเป็นเที่ยงคืนตามเวลาเครื่อง ต้องอ่านกลับด้วยเวลาเครื่องเช่นกัน */
export const sqlDateText = (value: unknown): string => {
  if (!(value instanceof Date)) return String(value ?? '').slice(0, 10);
  if (Number.isNaN(value.getTime())) return '';
  return formatLocalDateInput(value);
};

export const formatLocalDateStamp = (): string => formatLocalDateInput(new Date());

export const formatLocalDateDaysAgo = (days: number): string => {
  const date = new Date();
  date.setDate(date.getDate() - days);
  return formatLocalDateInput(date);
};
