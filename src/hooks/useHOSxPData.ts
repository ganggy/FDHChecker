import { useState, useEffect } from 'react';
import type { CheckRecord } from '../mockData';
import { fetchHOSxPData } from '../services/hosxpService';

interface UseHOSxPDataProps {
  fund?: string;
  startDate?: string;
  endDate?: string;
}

const NO_RECORDS: CheckRecord[] = [];

export const useHOSxPData = ({ fund, startDate, endDate }: UseHOSxPDataProps = {}) => {
  const requestKey = [fund, startDate, endDate].join('|');
  // เก็บคู่กับช่วงที่ขอ เพื่อไม่ให้แถวของช่วงเดิมแสดงใต้วันที่ใหม่
  const [result, setResult] = useState<{ key: string; data: CheckRecord[]; total: number } | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [refreshToken, setRefreshToken] = useState(0);

  useEffect(() => {
    const controller = new AbortController();

    const loadData = async () => {
      const isIncompleteDate = [startDate, endDate].some(
        (date) => date && date.length >= 4 && parseInt(date.substring(0, 4)) < 2000,
      );
      if (isIncompleteDate) {
        setLoading(false);
        setError(null);
        return;
      }

      setLoading(true);
      setError(null);

      try {
        const apiResponse = await fetchHOSxPData(fund, startDate, endDate, controller.signal);

        if (controller.signal.aborted) return;

        let records: CheckRecord[];
        let total: number;
        let dataSource = 'Unknown';

        if (apiResponse && typeof apiResponse === 'object') {
          if ('data' in apiResponse && Array.isArray(apiResponse.data)) {
            records = apiResponse.data;
            dataSource = (apiResponse as { dataSource?: string }).dataSource || 'Unknown';
            total = (apiResponse as { totalRecords?: number }).totalRecords ?? records.length;
            console.log(`Data received from: ${dataSource}`);
          } else if (Array.isArray(apiResponse)) {
            records = apiResponse;
            total = records.length;
            dataSource = 'Legacy-Format';
          } else {
            throw new Error('Invalid API response format');
          }
        } else {
          throw new Error('No data received from API');
        }

        const validatedResult = records.map((record): CheckRecord => {
          if (record.status) {
            return {
              ...record,
              status: record.status,
              issues: record.issues || [],
            };
          }

          const issues: string[] = [];
          if (!record.hn) issues.push('ขาดเลขประจำตัวผู้ป่วย (HN)');
          if (!record.patientName) issues.push('ขาดชื่อผู้ป่วย');
          if (!record.fund) issues.push('ขาดข้อมูลกองทุน');
          if (!record.price || Number(record.price) <= 0) issues.push('ขาดหรือราคาไม่ถูกต้อง');
          if (!record.serviceDate) issues.push('ขาดวันที่บริการ');
          if (!record.serviceType) issues.push('ขาดประเภทบริการ');

          return {
            ...record,
            status: (issues.length === 0 ? 'ready' : 'rejected'),
            issues,
          };
        });

        setResult({ key: requestKey, data: validatedResult, total });
      } catch (err) {
        if (controller.signal.aborted) return;
        setError(err instanceof Error ? err.message : 'Unknown error');
        console.error('Error loading HOSxP data:', err);
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    };

    loadData();
    return () => controller.abort();
  }, [fund, startDate, endDate, requestKey, refreshToken]);

  const refresh = () => setRefreshToken((value) => value + 1);

  const current = result?.key === requestKey ? result : null;

  return {
    data: current?.data ?? NO_RECORDS,
    totalFromDB: current?.total ?? 0,
    loaded: current !== null,
    loading,
    error,
    refresh,
  };
};
