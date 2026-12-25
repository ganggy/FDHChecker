import { useEffect, useState } from 'react';
import { EMPTY_PPFS, type PpfsFigures } from '../utils/ppfsCost';

export type NetworkUnit = { code: string; name: string; ppfs: PpfsFigures };
export type HospitalProfile = {
  hospital: { code: string; name: string };
  network: { ppfs_url_template: string; main_ppfs: PpfsFigures; units: NetworkUnit[] };
  networkSource: 'database' | 'legacy' | 'empty';
};

const EMPTY_PROFILE: HospitalProfile = {
  hospital: { code: '', name: '' },
  network: { ppfs_url_template: '', main_ppfs: EMPTY_PPFS, units: [] },
  networkSource: 'empty',
};

let pending: Promise<HospitalProfile> | null = null;

export const refreshHospitalProfile = () => { pending = null; };

export const loadHospitalProfile = () => {
  pending ??= fetch('/api/config/hospital-profile')
    .then((response) => response.json())
    .then((json) => {
      if (!json.success) throw new Error(json.error || 'อ่านข้อมูลหน่วยบริการไม่สำเร็จ');
      return json.data as HospitalProfile;
    })
    .catch((error) => {
      pending = null;
      throw error;
    });
  return pending;
};

/** ชื่อ/รหัสโรงพยาบาลและหน่วยในเครือข่าย ตามหน้าตั้งค่าระบบ */
export function useHospitalProfile(): HospitalProfile {
  const [profile, setProfile] = useState<HospitalProfile>(EMPTY_PROFILE);
  useEffect(() => {
    let active = true;
    loadHospitalProfile()
      .then((data) => { if (active) setProfile(data); })
      .catch((error) => console.warn('โหลดข้อมูลหน่วยบริการไม่สำเร็จ:', error));
    return () => { active = false; };
  }, []);
  return profile;
}
