import 'dotenv/config';
import { backfillLedgerGateVerdicts } from '../server/lib/ticketLedger.ts';

/**
 * One-off/idempotent migration for ledger rows written before gate verdicts
 * (and before the qualified-leg field) were recorded. Only `gates` changes;
 * placed prices, closing quotes, settlement and strategy history are preserved.
 */
const result = await backfillLedgerGateVerdicts();
console.log(
  `Ledger gate backfill: ${result.updated} updated, ${result.total - result.updated} already current, ${result.total} total.`
);
