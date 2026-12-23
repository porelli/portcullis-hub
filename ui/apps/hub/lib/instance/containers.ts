/**
 * The Overview's containers (GET /api/templates/status/{id}, contract §11.9
 * "One-off jobs"): a row's tone and words (the old containerState), the
 * "<n> of <m> running" summary (the old statusSummary) and which instances
 * have containers to read at all (the old pollsStatus).
 */
import type { ContainerStatus, InstanceView } from '@portcullis/api';
import { JOB_WORDS, type StatusTone } from '../apps/model';

export interface ContainerState {
  tone: StatusTone;
  /** The row's words: "<service> · <state>". */
  words: string;
}

type JobState = keyof typeof JOB_WORDS;

const JOB_TONE: Record<JobState, StatusTone> = {
  done: 'success',
  failed: 'danger',
  missing: 'danger',
  running: 'warn',
  pending: 'muted',
};

/**
 * A row's tone and words: "app · running (healthy)", "office · restarting
 * (3 times)", "web · no container", "setup · job done". A job's words are
 * JOB_WORDS without their "setup " (the row names the service already: the
 * mockup draws "setup · job done").
 */
export function containerState(s: ContainerStatus): ContainerState {
  const say = (tone: StatusTone, text: string): ContainerState => ({ tone, words: (s.service || '') + ' · ' + text });
  if (s.job) {
    const k: JobState = s.job_state && s.job_state in JOB_WORDS ? (s.job_state as JobState) : 'pending';
    return say(JOB_TONE[k], JOB_WORDS[k].replace(/^setup /, ''));
  }
  if (s.state === 'missing') return say('danger', 'no container');
  return say(s.state === 'running' ? 'success' : s.state === 'restarting' ? 'warn' : 'danger', s.status);
}

/**
 * The rows' summary by service (§11.9 "Fine"): m = the services (a service
 * with no container has a "missing" row), n = those whose rows are all fine
 * (running, or a done job).
 */
export function containersSummary(rows: readonly ContainerStatus[]): { n: number; m: number } {
  const fine = (r: ContainerStatus) => (r.job ? r.job_state === 'done' : r.state === 'running');
  const services = new Map<string, ContainerStatus[]>();
  for (const r of rows) {
    const k = r.service || r.name;
    services.set(k, [...(services.get(k) ?? []), r]);
  }
  let n = 0;
  services.forEach((rs) => {
    if (rs.every(fine)) n++;
  });
  return { n, m: services.size };
}

/** An instance whose containers are read: enabled, or failed. */
export function pollsStatus(i: InstanceView): boolean {
  return i.state === 'enabled' || i.state === 'error';
}
