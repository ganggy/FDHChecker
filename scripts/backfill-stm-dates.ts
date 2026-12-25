import 'dotenv/config';
import { backfillMissingStmServiceDates } from '../server/repositories/receivables.repository.js';

async function main() {
  const result = await backfillMissingStmServiceDates();
  console.log('[Backfill STM service_datetime]', result);
  process.exit(0);
}

main().catch((err) => {
  console.error('[Backfill STM service_datetime] failed:', err);
  process.exit(1);
});
