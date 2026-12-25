/**
 * Runs stage B on the LIVE database: removes the remaining eclaim_* rows from STM and moves the
 * files to REP. It lowers reported STM amounts, so accounting must agree to the figures first.
 * Without --run it only checks and prints those figures.
 *
 *   npx tsx scripts/maintenance/apply_repstm_stage_b_live.ts --schema=hos --backup=hos_b_backup_YYYYMMDD
 *     [--run --confirm=APPLY-B-hos --approved-rows=N --approved-amount=N.NN]
 *
 * The approved figures must equal the live ones, so an import after the approval stops it.
 * To go back, use undo_repstm_reclass.ts with the same backup.
 */
import { assertStageBApproved } from '../../server/repstmReclassPlan.js';
import { argument, log } from './repstmCopyTools.js';
import { reportFailure, runLiveStage } from './repstmLiveStage.js';
import { runStageB } from './repstmReclassStages.js';

runLiveStage({
  stage: 'B',
  checkPlan: (plan, run) => {
    log(`แผน: เอา eclaim ออกจาก STM ${plan.removeCount} แถว ยอด ${plan.removePaid.toFixed(2)}`);
    if (run) assertStageBApproved(plan, argument('approved-rows'), argument('approved-amount'));
  },
  runStage: (live, _hos, query) => runStageB(live, query),
  untouched: ['rep_data'],
}).catch(reportFailure);
