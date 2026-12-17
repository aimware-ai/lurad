/**
 * What every lab backend provides. Docker implements it now (`docker/backend.ts`);
 * Firecracker and libvirt implement it in Phase 6. Nothing here names a runtime.
 */
import type { LabAccess, LabSummary } from '@lurad/protocol';

import type { Exercise } from './exercise.js';

export interface LabBackend {
  /** Build a new lab for `exercise`. On failure nothing of it is left behind. */
  create(exercise: Exercise): Promise<LabSummary>;
  list(): Promise<LabSummary[]>;
  get(labId: string): Promise<LabSummary | undefined>;
  /** Rebuild the lab from its exercise, under the same id, with fresh keys. */
  reset(labId: string): Promise<LabSummary>;
  /** Remove the lab. Resolves `false` when there was nothing to remove. */
  delete(labId: string): Promise<boolean>;
  /** SSH access to the attack box. Requires the box to be running. */
  access(labId: string): Promise<LabAccess>;
}
