import React from 'react';
import type { ReactNode } from 'react';

interface ErrorBoundaryProps {
  children: ReactNode;
  /** เปลี่ยนค่าเมื่อเปลี่ยนหน้า เพื่อให้หน้าถัดไปเปิดได้หลังหน้าก่อนพัง */
  resetKey?: string;
}

interface ErrorBoundaryState {
  error: Error | null;
}

/** ไฟล์ของหน้าหายไปเพราะเซิร์ฟเวอร์อัปเดตรุ่นใหม่ระหว่างที่แท็บนี้เปิดค้างอยู่ */
const isMissingPageFile = (error: Error) =>
  /dynamically imported module|module script failed|preload CSS/i.test(error.message);

class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error, errorInfo: React.ErrorInfo) {
    console.error('Error caught by boundary:', error, errorInfo);
  }

  componentDidUpdate(previous: ErrorBoundaryProps) {
    if (this.state.error && previous.resetKey !== this.props.resetKey) this.setState({ error: null });
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;

    const missingFile = isMissingPageFile(error);
    return (
      <div className="page-error" role="alert">
        <h1>{missingFile ? 'โปรแกรมมีรุ่นใหม่ ต้องโหลดใหม่ก่อน' : 'หน้านี้แสดงผลไม่ได้'}</h1>
        <p>
          {missingFile
            ? 'หน้านี้ยังเป็นรุ่นเก่า กดโหลดโปรแกรมใหม่แล้วเปิดเมนูเดิมอีกครั้ง'
            : `${this.props.resetKey ? 'เมนูอื่นยังใช้งานได้ตามปกติ ' : ''}ลองเปิดหน้านี้ใหม่ ถ้ายังไม่ได้ให้แจ้งผู้ดูแลระบบพร้อมข้อความด้านล่าง`}
        </p>
        <div className="page-error__actions">
          {!missingFile && <button type="button" className="btn btn-primary" onClick={() => this.setState({ error: null })}>เปิดหน้านี้ใหม่</button>}
          <button type="button" className={missingFile ? 'btn btn-primary' : 'btn btn-secondary'} onClick={() => window.location.reload()}>โหลดโปรแกรมใหม่</button>
        </div>
        {!missingFile && <details><summary>ข้อความจากระบบ</summary><pre>{error.message}</pre></details>}
      </div>
    );
  }
}

export default ErrorBoundary;
