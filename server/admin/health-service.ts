import type {
  AdminHealthReadStore,
  AdminJobRunQuery,
} from './types.js';

/**
 * System health and tasks (System Design §5.2). Phase 1 is read-only:
 * health probes (API, database, email, storage) plus the job registry and
 * run history from `job_runs`. Manual runs are phase 2. The maintenance
 * endpoint records each cleanup run in `job_runs` so history is never empty.
 */
export class AdminHealthService {
  constructor(
    private readonly store: AdminHealthReadStore,
    private readonly now: () => Date = () => new Date(),
  ) {}

  getHealth() {
    return this.store.getAdminHealth(this.now());
  }

  listJobs() {
    return this.store.listJobs();
  }

  listJobRuns(jobName: string, query: AdminJobRunQuery) {
    return this.store.listJobRuns(jobName, query);
  }
}
