import React from 'react';
import type { CheckRecord } from '../mockData';
import { Notice } from './WorkPage';

interface IssuesPanelProps {
  items: CheckRecord[];
}

export const IssuesPanel: React.FC<IssuesPanelProps> = ({ items }) => {
  const allIssues: { [key: string]: number } = {};

  items.forEach(item => {
    item.issues.forEach(issue => {
      allIssues[issue] = (allIssues[issue] || 0) + 1;
    });
  });

  const sortedIssues = Object.entries(allIssues)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5);

  if (sortedIssues.length === 0) {
    return <Notice tone="success" title="ข้อมูลทั้งหมดสมบูรณ์ ไม่พบปัญหา" />;
  }

  const totalIssues = Object.values(allIssues).reduce((a, b) => a + b, 0);

  return (
    <Notice
      tone="warning"
      title={`พบปัญหา ${totalIssues.toLocaleString()} รายการ ที่พบบ่อย:`}
      detail={sortedIssues.map(([issue, count]) => `${issue} × ${count.toLocaleString()}`).join(' · ')}
    />
  );
};
