'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  addMemberAction,
  removeMemberAction,
  toggleMuteAction,
} from '@/server/discussion-actions';
import type {
  DiscussionAgent,
  DiscussionAgentFile,
  DiscussionMember,
  DiscussionMessage,
} from '@/server/discussions';

export function DiscussionPanel({
  sessionId,
  members,
  messages,
  filesByAgent,
  allAgents,
}: {
  sessionId: string;
  members: DiscussionMember[];
  messages: DiscussionMessage[];
  filesByAgent: Record<string, DiscussionAgentFile[]>;
  allAgents: DiscussionAgent[];
}) {
  const [content, setContent] = useState('');
  const [targets, setTargets] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [uploadingFor, setUploadingFor] = useState<string | null>(null);
  const [localMessages, setLocalMessages] = useState<DiscussionMessage[]>(messages);
  const abortRef = useRef<AbortController | null>(null);
  const sendingRef = useRef(false);
  const localIdRef = useRef(-1);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const router = useRouter();

  useEffect(() => {
    setLocalMessages(messages);
  }, [messages]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ block: 'end' });
  }, [localMessages]);

  function toggleTarget(id: string) {
    setTargets((list) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]));
  }

  function patchMessage(id: number, patch: Partial<DiscussionMessage>) {
    setLocalMessages((list) =>
      list.map((item) => (item.id === id ? { ...item, ...patch } : item)),
    );
  }

  function addLocalMessage(message: DiscussionMessage) {
    setLocalMessages((list) => [...list, message]);
  }

  function nextLocalId(): number {
    localIdRef.current -= 1;
    return localIdRef.current;
  }

  const stop = () => abortRef.current?.abort();

  async function sendRound() {
    const text = content.trim();
    if (!text || sendingRef.current) return;
    sendingRef.current = true;

    setBusy(true);
    setError('');
    setContent('');

    addLocalMessage({
      id: nextLocalId(),
      sessionId,
      roundId: null,
      agentId: null,
      agentName: null,
      role: 'user',
      content: text,
      mentions: [],
      status: 'done',
      createdAt: new Date().toISOString(),
    });

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const res = await fetch(`/api/discussions/${sessionId}/round`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content: text, targetAgentIds: targets }),
        signal: controller.signal,
      });

      if (!res.ok || !res.body) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || `请求失败：${res.status}`);
      }

      setTargets([]);

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });

        let idx: number;
        while ((idx = buffer.indexOf('\n')) >= 0) {
          const line = buffer.slice(0, idx).trim();
          buffer = buffer.slice(idx + 1);
          if (!line.startsWith('data:')) continue;

          let event: Record<string, unknown>;
          try {
            event = JSON.parse(line.slice(5).trim());
          } catch {
            continue;
          }

          const type = String(event.type ?? '');

          if (type === 'system' && typeof event.content === 'string') {
            addLocalMessage({
              id: nextLocalId(),
              sessionId,
              roundId: null,
              agentId: null,
              agentName: null,
              role: 'system',
              content: event.content,
              mentions: [],
              status: 'done',
              createdAt: new Date().toISOString(),
            });
            continue;
          }

          if (type === 'agent_start') {
            addLocalMessage({
              id: Number(event.messageId),
              sessionId,
              roundId: null,
              agentId: String(event.agentId ?? ''),
              agentName: String(event.agentName ?? ''),
              role: 'agent',
              content: '',
              mentions: [],
              status: 'streaming',
              createdAt: new Date().toISOString(),
            });
            continue;
          }

          if (type === 'agent_delta' && typeof event.text === 'string') {
            const id = Number(event.messageId);
            setLocalMessages((list) =>
              list.map((item) =>
                item.id === id ? { ...item, content: item.content + event.text } : item,
              ),
            );
            continue;
          }

          if (type === 'agent_done') {
            patchMessage(Number(event.messageId), {
              content: String(event.content ?? ''),
              mentions: Array.isArray(event.mentions)
                ? event.mentions.map(String)
                : [],
              status: 'done',
            });
            continue;
          }

          if (type === 'agent_skip') {
            const id = Number(event.messageId);
            setLocalMessages((list) => list.filter((item) => item.id !== id));
            continue;
          }

          if (type === 'agent_error') {
            const status =
              event.status === 'stopped' || event.status === 'error'
                ? event.status
                : 'error';
            patchMessage(Number(event.messageId), {
              content: String(event.content ?? '调用失败'),
              status,
            });
          }
        }
      }
    } catch (err) {
      if (!controller.signal.aborted) {
        setError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      sendingRef.current = false;
      setBusy(false);
      abortRef.current = null;

      if (controller.signal.aborted) {
        setLocalMessages((list) =>
          list.map((item) =>
            item.status === 'streaming'
              ? {
                  ...item,
                  content: item.content || '已停止',
                  status: 'stopped',
                }
              : item,
          ),
        );
      } else {
        router.refresh();
      }
    }
  }

  async function uploadFile(agentId: string, file: File | undefined) {
    if (!file) return;
    setUploadingFor(agentId);
    setError('');

    try {
      const formData = new FormData();
      formData.set('agentId', agentId);
      formData.set('file', file);

      const res = await fetch(`/api/discussions/${sessionId}/files`, {
        method: 'POST',
        body: formData,
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || `上传失败：${res.status}`);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setUploadingFor(null);
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <section className="border-b border-zinc-200 px-4 py-4 sm:px-6 dark:border-zinc-800">
        <div className="mx-auto flex max-w-5xl flex-wrap gap-2">
          {members.map((member) => {
            const files = filesByAgent[member.agent.id] ?? [];
            return (
              <article
                key={member.agent.id}
                className={`w-full rounded-lg border p-3 sm:w-[calc(50%-0.5rem)] lg:w-[calc(33.333%-0.667rem)] ${
                  member.muted
                    ? 'border-zinc-200 bg-zinc-50 opacity-60 dark:border-zinc-800 dark:bg-zinc-950'
                    : 'border-zinc-200 dark:border-zinc-800'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="truncate text-sm font-medium text-zinc-900 dark:text-zinc-50">
                      @{member.agent.name}
                      {member.muted && (
                        <span className="ml-2 text-xs text-red-600 dark:text-red-400">已静音</span>
                      )}
                    </div>
                    <p className="mt-1 line-clamp-2 text-xs text-zinc-400 dark:text-zinc-500">
                      {member.agent.description || `${member.agent.baseUrl} · ${member.agent.model}`}
                    </p>
                  </div>

                  <form action={toggleMuteAction}>
                    <input type="hidden" name="sessionId" value={sessionId} />
                    <input type="hidden" name="agentId" value={member.agent.id} />
                    <input type="hidden" name="muted" value={member.muted ? '' : 'on'} />
                    <button
                      type="submit"
                      className="rounded-md border border-zinc-200 px-2 py-1 text-xs text-zinc-500 transition-colors hover:bg-zinc-100 dark:border-zinc-800 dark:text-zinc-400 dark:hover:bg-zinc-900"
                    >
                      {member.muted ? '解除' : '静音'}
                    </button>
                  </form>
                </div>

                <label className="mt-2 flex items-center gap-2 text-xs text-zinc-500 dark:text-zinc-400">
                  <input
                    type="checkbox"
                    checked={targets.includes(member.agent.id)}
                    onChange={() => toggleTarget(member.agent.id)}
                    disabled={member.muted}
                    className="size-3.5"
                  />
                  本轮优先发言
                </label>

                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <label className="cursor-pointer rounded-full border border-zinc-200 px-2 py-1 text-xs text-zinc-500 transition-colors hover:bg-zinc-100 dark:border-zinc-800 dark:text-zinc-400 dark:hover:bg-zinc-900">
                    {uploadingFor === member.agent.id ? '上传中…' : '＋资料'}
                    <input
                      type="file"
                      accept=".txt,.md,.markdown,text/plain"
                      className="hidden"
                      onChange={(event) => void uploadFile(member.agent.id, event.target.files?.[0])}
                    />
                  </label>
                  <span className="text-xs text-zinc-400 dark:text-zinc-500">
                    {files.length} 份资料
                  </span>
                  {files.map((file) => (
                    <a
                      key={file.id}
                      href={`/api/discussions/${sessionId}/files?agentId=${member.agent.id}&fileId=${file.id}`}
                      className="max-w-32 truncate rounded-full bg-zinc-100 px-2 py-1 text-xs text-zinc-500 dark:bg-zinc-900 dark:text-zinc-400"
                      title={file.name}
                    >
                      {file.name}
                    </a>
                  ))}
                </div>

                <form action={removeMemberAction} className="mt-2">
                  <input type="hidden" name="sessionId" value={sessionId} />
                  <input type="hidden" name="agentId" value={member.agent.id} />
                  <button
                    type="submit"
                    className="text-xs text-zinc-400 transition-colors hover:text-red-600 dark:text-zinc-500"
                  >
                    移出讨论
                  </button>
                </form>
              </article>
            );
          })}
        </div>
      </section>

      <div className="flex-1 overflow-y-auto px-4 py-6 sm:px-8">
        <div className="mx-auto flex max-w-5xl flex-col gap-5">
          {localMessages.length === 0 && (
            <p className="py-16 text-center text-sm text-zinc-400 dark:text-zinc-500">
              写下第一个剧情问题，开启第 1 轮。
            </p>
          )}

          {localMessages.map((message) => {
            if (message.role === 'system') {
              return (
                <p
                  key={message.id}
                  className="mx-auto max-w-3xl text-center text-xs leading-6 text-zinc-400 dark:text-zinc-500"
                >
                  {message.content}
                </p>
              );
            }

            if (message.role === 'user') {
              return (
                <div key={message.id} className="flex justify-end">
                  <div className="max-w-[85%] whitespace-pre-wrap rounded-2xl rounded-br-sm bg-zinc-900 px-4 py-2.5 text-sm leading-7 text-white dark:bg-zinc-100 dark:text-zinc-900">
                    {message.content}
                  </div>
                </div>
              );
            }

            return (
              <div key={message.id} className="flex justify-start">
                <div className="w-full min-w-0">
                  <div className="mb-1 text-xs text-zinc-400 dark:text-zinc-500">
                    @{message.agentName ?? '未知成员'}
                    {message.mentions.length > 0 && (
                      <span className="ml-2">
                        点名：{message.mentions.map((id) => members.find((m) => m.agent.id === id)?.agent.name ?? id).join('、')}
                      </span>
                    )}
                  </div>
                  <div
                    className={`whitespace-pre-wrap text-[15px] leading-8 ${
                      message.status === 'error'
                        ? 'text-red-600 dark:text-red-400'
                        : 'text-zinc-800 dark:text-zinc-200'
                    }`}
                  >
                    {message.content}
                    {message.status === 'streaming' && (
                      <span className="ml-0.5 inline-block h-4 w-[2px] animate-pulse bg-zinc-500 align-middle" />
                    )}
                  </div>
                </div>
              </div>
            );
          })}
          <div ref={bottomRef} />
        </div>
      </div>

      <div className="border-t border-zinc-200 px-4 py-3 sm:px-8 dark:border-zinc-800">
        <div className="mx-auto max-w-5xl">
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <span className="text-xs text-zinc-400 dark:text-zinc-500">
              本轮默认所有未静音成员都会发言；勾选则只让选中者发言。@名字 可指定下一轮回应。
            </span>
            {allAgents
              .filter((agent) => !members.some((member) => member.agent.id === agent.id))
              .map((agent) => (
                <form key={agent.id} action={addMemberAction}>
                  <input type="hidden" name="sessionId" value={sessionId} />
                  <input type="hidden" name="agentId" value={agent.id} />
                  <button
                    type="submit"
                    className="rounded-full border border-zinc-200 px-2 py-1 text-xs text-zinc-500 dark:border-zinc-800 dark:text-zinc-400"
                  >
                    ＋ 加入 @{agent.name}
                  </button>
                </form>
              ))}
          </div>

          <div className="flex items-end gap-2">
            <textarea
              value={content}
              onChange={(event) => setContent(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.shiftKey) {
                  event.preventDefault();
                  void sendRound();
                }
              }}
              rows={2}
              placeholder="写下本轮问题或指令，Enter 开启一轮，Shift+Enter 换行"
              className="max-h-40 min-h-[2.75rem] flex-1 resize-y rounded-lg border border-zinc-200 bg-white px-3 py-2 text-sm text-zinc-900 outline-none focus:border-zinc-400 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-100 dark:focus:border-zinc-600"
            />
            {busy ? (
              <button
                type="button"
                onClick={stop}
                className="rounded-lg border border-zinc-200 px-4 py-2 text-sm text-zinc-600 transition-colors hover:bg-zinc-100 dark:border-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-900"
              >
                停止
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void sendRound()}
                disabled={!content.trim()}
                className="rounded-lg bg-zinc-900 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-zinc-700 disabled:opacity-40 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-300"
              >
                开启一轮
              </button>
            )}
          </div>

          {error && <p className="mt-2 text-xs text-red-600 dark:text-red-400">{error}</p>}
          <p className="mt-2 text-xs text-zinc-400 dark:text-zinc-500">
            每个成员独立流式输出；本轮结束后不会自动进入下一轮。
          </p>
        </div>
      </div>
    </div>
  );
}
