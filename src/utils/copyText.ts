/** navigator.clipboard ใช้ได้เฉพาะ https หรือ localhost เครื่องจริงเปิดผ่าน http จึงต้องมีทางสำรอง */
export const copyText = async (text: string): Promise<boolean> => {
  if (navigator.clipboard) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // ใช้ทางสำรองด้านล่าง
    }
  }
  const field = document.createElement('textarea');
  field.value = text;
  field.style.position = 'fixed';
  field.style.opacity = '0';
  document.body.appendChild(field);
  field.select();
  const copied = document.execCommand('copy');
  field.remove();
  return copied;
};
