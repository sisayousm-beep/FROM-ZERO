/**
 * Whole-suite fault runs: `FZ_FAULT=<id> npx vitest run` switches one fault
 * from src/core/faults.ts on before any test file loads, so every regular
 * test runs against the broken machine. scripts/mutation.mjs does this once
 * per fault and counts how many tests notice. Without FZ_FAULT nothing changes.
 */
import { FAULT_BY_ID } from '../src/core/faults';

const id = process.env.FZ_FAULT;
if (id) {
  const f = FAULT_BY_ID.get(id);
  if (!f) throw new Error(`FZ_FAULT=${id}: no such fault (known: ${[...FAULT_BY_ID.keys()].join(', ')})`);
  f.apply();
}
