/**
 * Runs stage A on the LIVE database: fills REP, restores overwritten STM rows and adds Deny
 * codes. It never changes a file's category and has no stage B. Without --run it only checks.
 *
 *   npx tsx scripts/maintenance/apply_repstm_stage_a_live.ts --schema=hos --backup=hos_backup_YYYYMMDD [--run --confirm=APPLY-A-hos]
 *
 * Writing needs a backup on another server that still matches the live tables exactly, so an
 * import after the backup stops it. The importers commit as they go; to go back, use
 * undo_repstm_reclass.ts with the same backup.
 */
import { log } from './repstmCopyTools.js';
import { reportFailure, runLiveStage } from './repstmLiveStage.js';
import { runStageA } from './repstmReclassStages.js';

runLiveStage({
  stage: 'A',
  checkPlan: (plan) => log(`แผน: REP ${plan.repMissing + plan.repOutdated} / กู้ STM ${plan.restoreCount}`),
  runStage: runStageA,
  untouched: ['repstm_import_batch', 'repstm_import_row'],
}).catch(reportFailure);
