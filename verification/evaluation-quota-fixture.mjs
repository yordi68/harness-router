// Network-disabled fixture only. The lifecycle extension supplies the synthetic
// responses after Pi starts. The launcher keeps its normal locked fetch gate.
import { runGuardedPi } from '../eval/guarded-pi.mjs';
await runGuardedPi({transport: async request => {
  if (!globalThis.quotaFixture) throw new Error('Missing synthetic transport');
  return globalThis.quotaFixture(request);
}});
