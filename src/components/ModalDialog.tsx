import React, { useLayoutEffect, useRef } from 'react';

const CONTROLS = 'a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled)';

interface ModalDialogProps {
  /** คลาสของฉากหลังเดิม เช่น modal-overlay กล่องเนื้อหาอยู่ใน children */
  className: string;
  onClose: () => void;
  label?: string;
  labelledBy?: string;
  style?: React.CSSProperties;
  /** ปิดค่านี้เมื่อการปิดกล่องจะหยุดงานที่กำลังทำ คลิกพลาดนอกกล่องจะได้ไม่หลุด */
  closeOnBackdrop?: boolean;
  children: React.ReactNode;
}

/**
 * กล่องที่เปิดซ้อนหน้า ใช้ <dialog> ของเบราว์เซอร์ จึงอยู่บนสุดเสมอ โฟกัสไม่หลุดออกไปหลังกล่อง
 * และปิดด้วย Esc ได้ เมื่อปิดแล้วโฟกัสกลับไปที่ปุ่มที่เปิด
 */
export const ModalDialog: React.FC<ModalDialogProps> = ({ className, onClose, label, labelledBy, style, closeOnBackdrop = true, children }) => {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const pressStartedOnBackdrop = useRef(false);

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const opener = document.activeElement as HTMLElement | null;
    dialog.showModal();
    // เบราว์เซอร์เลือกกล่องที่เลื่อนได้ก่อนปุ่ม แล้วโฟกัสหลุดเมื่อเนื้อหาโหลดเสร็จ จึงย้ายไปที่ปุ่มหรือช่องแรกเอง
    if (!document.activeElement?.matches(CONTROLS)) dialog.querySelector<HTMLElement>(CONTROLS)?.focus();
    return () => {
      dialog.close();
      if (opener?.isConnected && opener !== document.body) opener.focus();
    };
  }, []);

  return (
    <dialog
      ref={dialogRef}
      className={`app-dialog ${className}`}
      style={style}
      aria-label={label}
      aria-labelledby={labelledBy}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || event.defaultPrevented) return;
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }}
      onCancel={(event) => {
        // ช่องเลือกไฟล์ข้างในส่ง cancel ขึ้นมาด้วย จึงนับเฉพาะของกล่องเอง
        if (event.target !== event.currentTarget) return;
        event.preventDefault();
        onClose();
      }}
      onMouseDown={(event) => { pressStartedOnBackdrop.current = event.target === event.currentTarget; }}
      onClick={(event) => {
        event.stopPropagation();
        // ลากเลือกข้อความแล้วปล่อยนอกกล่องต้องไม่ปิดกล่อง
        if (closeOnBackdrop && pressStartedOnBackdrop.current && event.target === event.currentTarget) onClose();
      }}
    >
      {children}
    </dialog>
  );
};
