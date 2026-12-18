/**
 * Build-time stand-in for `overdose-risk-rows.ts` (see vite.config.ts). Same export, no rows,
 * so an unsigned build contains no risk statements.
 */
import type { OverdoseRiskRow } from "./types.ts";

export const OVERDOSE_RISK_ROWS: OverdoseRiskRow[] = [];
