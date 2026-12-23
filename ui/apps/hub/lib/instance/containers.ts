/**
 * Container state helpers (the old containerState with JOB_WORDS): a
 * ContainerStatus row's tone and display words.
 */
import type { ContainerStatus } from '@portcullis/api';
import { JOB_WORDS } from '../apps/model';
import type { StatusTone } from '../apps/model';

export interface ContainerState {
  tone: StatusTone;
  words: string;
}

/**
 * containerState: a container row's tone and words, e.g. "restarting (3
 * times)", "running (healthy)", "setup · job done". The old UI's
 * containerState with tone names.
 */
export function containerState(s: ContainerStatus): ContainerState {
  if (s.job) {
    const states = {
      done: { tone: 'success' as const, words: s.service + ' · ' + JOB_WORDS.done },
      failed: { tone: 'danger' as const, words: s.service + ' · ' + JOB_WORDS.failed },
      missing: { tone: 'danger' as const, words: s.service + ' · ' + JOB_WORDS.missing },
      running: { tone: 'warn' as const, words: s.service + ' · ' + JOB_WORDS.running },
    };
    return states[s.job_state as keyof typeof states] ?? { tone: 'muted', words: s.service + ' · ' + JOB_WORDS.pending };
  }
  if (s.state === 'missing') return { tone: 'danger', words: 'no container' };
  const tone: StatusTone = s.state === 'running' ? 'success' : s.state === 'restarting' ? 'warn' : 'muted';
  return { tone, words: s.service + ' · ' + s.status };
}
