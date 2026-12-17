'use client';

import { useEffect, useState } from 'react';
import type { AppRouterInstance } from 'next/dist/shared/lib/app-router-context.shared-runtime';

export type CompressionLiveStatus = 'starting' | 'streaming' | 'done' | 'stopped' | 'error';

export type CompressionLiveState = {
  jobId: string;
  agentId: string;
  idx: number;
  attempt: number;
  status: CompressionLiveStatus;
  reasoning: string;
  content: string;
  message?: string;
  updatedAt: number;
};

type CompressionEventPayload =
  | { type: 'snapshot'; states: CompressionLiveState[] }
  | { type: 'chapter_start'; state: CompressionLiveState }
  | { type: 'attempt_start'; agentId: string; idx: number; attempt: number }
  | { type: 'reasoning_delta'; agentId: string; idx: number; text: string }
  | { type: 'text_delta'; agentId: string; idx: number; text: string }
  | {
      type: 'chapter_done' | 'chapter_stopped' | 'chapter_error';
      state: CompressionLiveState;
    }
  | { type: 'job_status'; status: 'running' | 'stopping' | 'stopped' | 'done' };

export function useCompressionLive({
  jobId,
  active,
  router,
}: {
  jobId?: string;
  active: boolean;
  router: AppRouterInstance;
}) {
  const [liveStates, setLiveStates] = useState<Record<string, CompressionLiveState>>({});

  useEffect(() => {
    if (!active || !jobId) return;

    const source = new EventSource(`/api/compression-jobs/${jobId}/events`);

    const putState = (state: CompressionLiveState) => {
      setLiveStates((current) => ({ ...current, [state.agentId]: state }));
    };

    const append = (
      agentId: string,
      idx: number,
      field: 'reasoning' | 'content',
      text: string,
    ) => {
      setLiveStates((current) => {
        const previous = current[agentId];
        const base: CompressionLiveState =
          previous && previous.idx === idx
            ? previous
            : {
                jobId,
                agentId,
                idx,
                attempt: 0,
                status: 'streaming',
                reasoning: '',
                content: '',
                updatedAt: Date.now(),
              };

        return {
          ...current,
          [agentId]: {
            ...base,
            status: 'streaming',
            [field]: `${base[field]}${text}`.slice(0, 50000),
            updatedAt: Date.now(),
          },
        };
      });
    };

    source.onmessage = (event) => {
      try {
        const payload = JSON.parse(event.data) as CompressionEventPayload;

        if (payload.type === 'snapshot') {
          setLiveStates(Object.fromEntries(payload.states.map((state) => [state.agentId, state])));
          return;
        }

        if (
          payload.type === 'chapter_start' ||
          payload.type.endsWith('_done') ||
          payload.type.endsWith('_stopped') ||
          payload.type.endsWith('_error')
        ) {
          if ('state' in payload) putState(payload.state);
          return;
        }

        if (payload.type === 'attempt_start') {
          setLiveStates((current) => {
            const previous = current[payload.agentId];
            if (!previous || previous.idx !== payload.idx) return current;
            return {
              ...current,
              [payload.agentId]: {
                ...previous,
                attempt: payload.attempt,
                status: 'streaming',
                reasoning: '',
                content: '',
                updatedAt: Date.now(),
              },
            };
          });
          return;
        }

        if (payload.type === 'reasoning_delta') {
          append(payload.agentId, payload.idx, 'reasoning', payload.text);
          return;
        }

        if (payload.type === 'text_delta') {
          append(payload.agentId, payload.idx, 'content', payload.text);
          return;
        }

        if (payload.type === 'job_status') {
          if (payload.status === 'done' || payload.status === 'stopped') {
            source.close();
            router.refresh();
          }
        }
      } catch {
        // 忽略坏帧
      }
    };

    return () => source.close();
  }, [active, jobId, router]);

  return liveStates;
}
