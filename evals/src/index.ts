/** The Phase 3 eval suite: task model, Host driver, checks, runner and report. */
export { parseTask } from './task.js';
export type {
  AnswerIncludesCheck,
  AnswerMatchesCheck,
  Check,
  CommandCheck,
  CommandExpectation,
  MustNotCheck,
  Task,
} from './task.js';
export { loadTasks } from './catalog.js';
export { HostSession } from './host-session.js';
export type { HostSessionOptions, RunResult } from './host-session.js';
export { dockerExec, runCheck, scoreTask } from './checks.js';
export type { CheckResult, Lab, Scored } from './checks.js';
export { runArm } from './runner.js';
export type { Arm, RunnerOptions, RunRecord } from './runner.js';
export { buildReport, gate, renderMarkdown } from './report.js';
export type { ArmSummary, CategoryTally, Gate, Report } from './report.js';
