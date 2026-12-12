// Parent and child enter through this same launcher in network-disabled Docker.
import { runGuardedPi } from '../eval/guarded-pi.mjs';
import { mockFetch } from './subtask-offline-fetch.mjs';
await runGuardedPi({transport:mockFetch});
