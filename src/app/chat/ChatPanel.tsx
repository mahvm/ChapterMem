'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { setChatSessionAgentAction } from '@/server/chat-actions';

export type ChatFileView = {
  id: string;
  sessionId: string;
  name: string;
  chars: number;
  size: number;
  remoteId: string | null;
  createdAt: string;
};

export type ChatAgentOption = {
  id: string;
  name: string;
  model: string;
};

export type PanelMessage = {
  id?: number;
  role: 'user' | 'assistant';
  content: string;
  /** 模型的思考过程，浅色折叠展示 */
  thinking?: string;
  /** 思考耗时（毫秒） */
  thinkingMs?: number;
  /** 输出达到上限被截断 */
  truncated?: boolean;
  pending?: boolean;
  failed?: boolean;
};

function LongText({ text, previewChars = 1200 }: { text: string; previewChars?: number }) {
  const [expanded, setExpanded] = useState(false);
  if (text.length <= 3000) return <>{text}</>;

  return (
    <>
      <span>{expanded ? text : `${text.slice(0, previewChars)}…`}</span>
      <button
        type="button"
        onClick={() => setExpanded((value) => !value)}
        className="ml-2 rounded border border-zinc-200 px-2 py-0.5 text-[11px] text-zinc-500 transition-colors hover:bg-zinc-100 dark:border-zinc-800 dark:hover:bg-zinc-900"
      >
        {expanded ? '收起' : `展开全文（${text.length} 字）`}
      </button>
    </>
  );
}

/** 思考块：图标 + 标题 + 折叠箭头，展开后是竖线时间线样式 */
function ThinkingBlock({
  text,
  pending,
  durationMs,
}: {
  text: string;
  pending?: boolean;
  durationMs?: number;
}) {
  const [open, setOpen] = useState(text.length <= 3000);
  const seconds = durationMs && durationMs > 0 ? Math.max(1, Math.round(durationMs / 1000)) : null;
  const title = pending
    ? '正在思考'
    : seconds
      ? `已思考（用时 ${seconds} 秒）`
      : '已思考';

  return (
    <div className="mb-3">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        className="flex h-8 w-full items-center gap-1.5 text-left text-sm text-zinc-500 transition-colors hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100"
      >
        <svg
          viewBox="0 0 16 16"
          className="size-4 shrink-0"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.2"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M8 1.8a4.4 4.4 0 0 0-2.5 8v1.5h5V9.8A4.4 4.4 0 0 0 8 1.8Z" />
          <path d="M6.3 13.4h3.4" />
        </svg>
        <span className={pending ? 'thinking-shimmer' : undefined}>{title}</span>
        <svg
          viewBox="0 0 16 16"
          className={`size-3.5 shrink-0 transition-transform ${open ? '' : '-rotate-90'}`}
          fill="none"
          stroke="currentColor"
          strokeWidth="1.4"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M4 6.5 8 10.5l4-4" />
        </svg>
      </button>

      {open && (
        <div className="relative pl-6">
          <span className="absolute top-0 left-[7px] h-full w-px bg-zinc-200 dark:bg-zinc-800" />
          <span className="absolute top-1.5 left-0 flex size-4 items-center justify-center">
            <span
              className={`size-[5px] rounded-full ${
                pending ? 'animate-pulse bg-zinc-400' : 'bg-zinc-300 dark:bg-zinc-600'
              }`}
            />
          </span>
          <div className="max-h-80 overflow-y-auto py-1 text-[13px] leading-6 whitespace-pre-wrap text-zinc-500 dark:text-zinc-400">
            <LongText text={text} />
          </div>
        </div>
      )}
    </div>
  );
}

export function ChatPanel({
  sessionId,
  initialMessages,
  initialHasMore,
  initialFiles,
  agents,
  agentId,
  model,
}: {
  sessionId: string;
  initialMessages: PanelMessage[];
  initialHasMore: boolean;
  initialFiles: ChatFileView[];
  agents: ChatAgentOption[];
  agentId: string | null;
  model: string;
}) {
  const [messages, setMessages] = useState<PanelMessage[]>(initialMessages);
  const [hasMore, setHasMore] = useState(initialHasMore);
  const [loadingMore, setLoadingMore] = useState(false);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [thinkingOn, setThinkingOn] = useState(true);
  const [files, setFiles] = useState<ChatFileView[]>(initialFiles);
  const [selectedFileIds, setSelectedFileIds] = useState<string[]>(
    initialFiles.map((file) => file.id),
  );
  const [uploading, setUploading] = useState(false);
  const [fileError, setFileError] = useState('');
  const [fileMode, setFileMode] = useState<'client' | 'full'>('client');
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const router = useRouter();
  const selectedAgent = agents.find((agent) => agent.id === agentId) ?? null;

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ block: 'end' });
  }, [messages.length]);

  async function loadOlder() {
    if (loadingMore || !hasMore) return;
    const firstId = messages.find((message) => message.id !== undefined)?.id;
    if (!firstId) return;

    setLoadingMore(true);
    try {
      const res = await fetch(
        `/api/chat/messages?sessionId=${encodeURIComponent(sessionId)}&before=${firstId}&limit=30`,
      );
      if (!res.ok) return;
      const data = (await res.json()) as {
        messages: PanelMessage[];
        hasMore: boolean;
      };

      const box = scrollRef.current;
      const previousHeight = box?.scrollHeight ?? 0;
      const previousTop = box?.scrollTop ?? 0;

      setMessages((list) => [...data.messages, ...list]);
      setHasMore(data.hasMore);

      requestAnimationFrame(() => {
        if (!box) return;
        box.scrollTop = box.scrollHeight - previousHeight + previousTop;
      });
    } finally {
      setLoadingMore(false);
    }
  }

  useEffect(() => {
    return () => abortRef.current?.abort();
  }, []);

  // 思考开关记在本机，刷新后保持上次选择
  useEffect(() => {
    if (localStorage.getItem('chaptermem:thinking') === '0') setThinkingOn(false);
  }, []);

  const toggleThinking = () => {
    setThinkingOn((value) => {
      const next = !value;
      localStorage.setItem('chaptermem:thinking', next ? '1' : '0');
      return next;
    });
  };

  const stop = () => abortRef.current?.abort();

  async function uploadFiles(fileList: FileList | null) {
    if (!fileList || fileList.length === 0) return;

    setUploading(true);
    setFileError('');

    try {
      for (const file of Array.from(fileList)) {
        const formData = new FormData();
        formData.set('sessionId', sessionId);
        formData.set('file', file);

        const res = await fetch('/api/chat/files', { method: 'POST', body: formData });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || `上传失败：${res.status}`);

        const saved = data as ChatFileView;
        setFiles((list) => [saved, ...list]);
        setSelectedFileIds((ids) => [...ids, saved.id]);
      }
    } catch (err) {
      setFileError(err instanceof Error ? err.message : String(err));
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  }

  async function removeFile(id: string) {
    const res = await fetch(
      `/api/chat/files?sessionId=${encodeURIComponent(sessionId)}&id=${encodeURIComponent(id)}`,
      { method: 'DELETE' },
    );

    if (res.ok) {
      setFiles((list) => list.filter((file) => file.id !== id));
      setSelectedFileIds((ids) => ids.filter((fileId) => fileId !== id));
    }
  }

  function toggleFile(id: string) {
    setSelectedFileIds((ids) =>
      ids.includes(id) ? ids.filter((fileId) => fileId !== id) : [...ids, id],
    );
  }

  async function send() {
    const content = input.trim();
    if (!content || busy || !agentId) return;

    setInput('');
    setBusy(true);
    setMessages((list) => [
      ...list,
      { role: 'user', content },
      { role: 'assistant', content: '', pending: true },
    ]);

    const controller = new AbortController();
    abortRef.current = controller;

    let thinkStart = 0;
    let contentStart = 0;

    try {
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId,
          content,
          thinking: thinkingOn,
          fileIds: selectedFileIds,
          fileMode,
        }),
        signal: controller.signal,
      });

      if (!res.ok || !res.body) {
        throw new Error((await res.text()) || `HTTP ${res.status}`);
      }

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

          let payload: { type?: string; text?: string; message?: string };
          try {
            payload = JSON.parse(line.slice(5).trim());
          } catch {
            continue;
          }

          if (payload.type === 'reasoning' && payload.text) {
            if (!thinkStart) thinkStart = Date.now();
            const piece = payload.text;
            setMessages((list) => {
              const copy = [...list];
              const last = copy[copy.length - 1];
              if (last?.role !== 'assistant') return list;
              copy[copy.length - 1] = { ...last, thinking: (last.thinking ?? '') + piece };
              return copy;
            });
          } else if (payload.type === 'delta' && payload.text) {
            if (!contentStart) contentStart = Date.now();
            const piece = payload.text;
            setMessages((list) => {
              const copy = [...list];
              const last = copy[copy.length - 1];
              if (last?.role !== 'assistant') return list;
              copy[copy.length - 1] = { ...last, content: last.content + piece };
              return copy;
            });
          } else if (payload.type === 'truncated') {
            setMessages((list) => {
              const copy = [...list];
              const last = copy[copy.length - 1];
              if (last?.role !== 'assistant') return list;
              copy[copy.length - 1] = { ...last, truncated: true };
              return copy;
            });
          } else if (payload.type === 'error') {
            const message = payload.message ?? '请求失败';
            setMessages((list) => {
              const copy = [...list];
              const last = copy[copy.length - 1];
              if (last?.role === 'assistant') {
                copy[copy.length - 1] = {
                  ...last,
                  content: last.content || `（出错：${message}）`,
                  failed: true,
                };
              }
              return copy;
            });
          }
        }
      }
    } catch (err) {
      if (!controller.signal.aborted) {
        const message = err instanceof Error ? err.message : String(err);
        setMessages((list) => {
          const copy = [...list];
          const last = copy[copy.length - 1];
          if (last?.role === 'assistant') {
            copy[copy.length - 1] = {
              ...last,
              content: last.content || `（出错：${message}）`,
              failed: true,
            };
          }
          return copy;
        });
      }
    } finally {
      const thinkingMs =
        thinkStart > 0 ? Math.max(0, (contentStart || Date.now()) - thinkStart) : undefined;

      setBusy(false);
      abortRef.current = null;
      setMessages((list) =>
        list.map((m) =>
          m.pending ? { ...m, pending: false, thinkingMs: m.thinkingMs ?? thinkingMs } : m,
        ),
      );
      router.refresh();
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-wrap items-center gap-2 border-b border-zinc-200 px-4 py-2 sm:px-8 dark:border-zinc-800">
        <span className="text-xs text-zinc-400 dark:text-zinc-500">当前智能体</span>
        <form action={setChatSessionAgentAction} className="flex flex-wrap items-center gap-2">
          <input type="hidden" name="sessionId" value={sessionId} />
          <select
            name="agentId"
            defaultValue={agentId ?? ''}
            disabled={busy}
            className="rounded-md border border-zinc-200 bg-transparent px-2 py-1 text-xs outline-none focus:border-zinc-400 disabled:opacity-50 dark:border-zinc-800"
          >
            {!agentId && <option value="">请选择智能体</option>}
            {agents.map((agent) => (
              <option key={agent.id} value={agent.id}>
                {agent.name} · {agent.model}
              </option>
            ))}
          </select>
          <button
            type="submit"
            disabled={busy || agents.length === 0}
            className="rounded-md border border-zinc-200 px-2 py-1 text-xs text-zinc-600 hover:bg-zinc-50 disabled:opacity-50 dark:border-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-900"
          >
            切换
          </button>
        </form>
        {selectedAgent ? (
          <span className="ml-auto text-[11px] text-zinc-400 dark:text-zinc-500">
            {selectedAgent.name} · {selectedAgent.model}
          </span>
        ) : null}
      </div>

      <div ref={scrollRef} className="flex-1 overflow-y-auto px-4 py-6 sm:px-8">
        <div className="mx-auto flex max-w-3xl flex-col gap-5">
          {hasMore && (
            <button
              type="button"
              onClick={() => void loadOlder()}
              disabled={loadingMore}
              className="mx-auto rounded-full border border-zinc-200 px-4 py-1.5 text-xs text-zinc-500 transition-colors hover:bg-zinc-50 disabled:opacity-50 dark:border-zinc-800 dark:text-zinc-400 dark:hover:bg-zinc-900"
            >
              {loadingMore ? '加载中…' : '加载更早消息'}
            </button>
          )}

          {messages.length === 0 && (
            <p className="py-16 text-center text-sm text-zinc-400 dark:text-zinc-500">
              {selectedAgent
                ? `输入问题开始对话。当前智能体：${selectedAgent.name} · ${model}`
                : '请先选择一个智能体，然后开始对话。'}
            </p>
          )}

          {messages.map((message, index) =>
            message.role === 'user' ? (
              <div key={index} className="flex justify-end">
                <div className="max-w-[85%] whitespace-pre-wrap rounded-2xl rounded-br-sm bg-zinc-900 px-4 py-2.5 text-sm leading-7 text-white dark:bg-zinc-100 dark:text-zinc-900">
                  <LongText text={message.content} />
                </div>
              </div>
            ) : (
              <div key={index} className="flex justify-start">
                <div className="w-full min-w-0">
                  {message.thinking && (
                    <ThinkingBlock
                      text={message.thinking}
                      pending={message.pending}
                      durationMs={message.thinkingMs}
                    />
                  )}

                  {message.content ? (
                    <div
                      className={`whitespace-pre-wrap text-[15px] leading-8 ${
                        message.failed
                          ? 'text-red-600 dark:text-red-400'
                          : 'text-zinc-800 dark:text-zinc-200'
                      }`}
                    >
                      <LongText text={message.content} />
                    </div>
                  ) : message.pending ? (
                    <span className="text-sm text-zinc-400 dark:text-zinc-500">…</span>
                  ) : null}

                  {message.pending && message.content && (
                    <span className="ml-0.5 inline-block h-4 w-[2px] animate-pulse bg-zinc-500 align-middle" />
                  )}

                  {message.truncated && (
                    <p className="mt-2 text-xs text-amber-600 dark:text-amber-500">
                      输出达到长度上限，回答被截断
                    </p>
                  )}
                </div>
              </div>
            ),
          )}
          <div ref={bottomRef} />
        </div>
      </div>

      <div className="border-t border-zinc-200 px-4 py-3 sm:px-8 dark:border-zinc-800">
        <div className="mx-auto mb-2 flex max-w-3xl items-center gap-2">
          <button
            type="button"
            onClick={toggleThinking}
            aria-pressed={thinkingOn}
            title={thinkingOn ? '点击关闭，之后不再展示思考过程' : '点击开启，让模型先思考再回答'}
            className={`flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs transition-colors ${
              thinkingOn
                ? 'border-zinc-900 bg-zinc-900 text-white dark:border-zinc-100 dark:bg-zinc-100 dark:text-zinc-900'
                : 'border-zinc-200 text-zinc-500 hover:border-zinc-300 hover:text-zinc-700 dark:border-zinc-800 dark:text-zinc-400 dark:hover:border-zinc-700 dark:hover:text-zinc-200'
            }`}
          >
            <svg
              viewBox="0 0 16 16"
              className="size-3.5"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.3"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M8 1.8a4.4 4.4 0 0 0-2.5 8v1.5h5V9.8A4.4 4.4 0 0 0 8 1.8Z" />
              <path d="M6.3 13.4h3.4" />
            </svg>
            深度思考
          </button>
          <span className="text-xs text-zinc-400 dark:text-zinc-500">
            {thinkingOn ? '已开启，回答前会先思考' : '已关闭，直接作答'}
          </span>
        </div>

        <div className="mx-auto mb-2 flex max-w-3xl flex-wrap items-center gap-2">
          <input
            ref={fileInputRef}
            type="file"
            accept=".txt,.md,.markdown,text/plain"
            multiple
            className="hidden"
            onChange={(event) => void uploadFiles(event.target.files)}
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={uploading}
            className="rounded-full border border-zinc-200 px-3 py-1 text-xs text-zinc-600 transition-colors hover:bg-zinc-100 disabled:opacity-50 dark:border-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-900"
          >
            {uploading ? '上传中…' : '＋ 上传文件'}
          </button>
          <span className="flex rounded-full border border-zinc-200 p-0.5 dark:border-zinc-800">
            <button
              type="button"
              onClick={() => setFileMode('client')}
              className={`rounded-full px-2.5 py-0.5 text-xs transition-colors ${
                fileMode === 'client'
                  ? 'bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900'
                  : 'text-zinc-500 dark:text-zinc-400'
              }`}
            >
              普通客户端
            </button>
            <button
              type="button"
              onClick={() => setFileMode('full')}
              className={`rounded-full px-2.5 py-0.5 text-xs transition-colors ${
                fileMode === 'full'
                  ? 'bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900'
                  : 'text-zinc-500 dark:text-zinc-400'
              }`}
            >
              全文直塞
            </button>
          </span>
          <span className="text-xs text-zinc-400 dark:text-zinc-500">
            {fileMode === 'client'
              ? '上传给模型服务商，用文件编号引用；支持 TXT / Markdown，单个不超过 30 MB'
              : '整篇文本直接放进上下文，不切块检索'}
          </span>

          {files.map((file) => (
            <span
              key={file.id}
              className="flex items-center gap-1.5 rounded-full border border-zinc-200 px-2 py-1 text-xs text-zinc-500 dark:border-zinc-800 dark:text-zinc-400"
            >
              <label className="flex cursor-pointer items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={selectedFileIds.includes(file.id)}
                  onChange={() => toggleFile(file.id)}
                  className="size-3"
                />
                <span className="max-w-40 truncate" title={file.name}>
                  {file.name}
                </span>
              </label>
              <button
                type="button"
                onClick={() => void removeFile(file.id)}
                title="删除附件"
                className="text-zinc-400 transition-colors hover:text-red-600 dark:hover:text-red-400"
              >
                ×
              </button>
            </span>
          ))}

          {selectedFileIds.length > 0 && (
            <span className="text-xs text-zinc-400 dark:text-zinc-500">
              {fileMode === 'client' ? '将引用' : '将全文直塞'} {selectedFileIds.length} 个文件
            </span>
          )}
          {fileError && (
            <span className="text-xs text-red-600 dark:text-red-400">{fileError}</span>
          )}
        </div>

        <div className="mx-auto flex max-w-3xl items-end gap-2">
          <textarea
            value={input}
            disabled={!agentId}
            onChange={(event) => setInput(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.shiftKey) {
                event.preventDefault();
                void send();
              }
            }}
            rows={2}
            placeholder={agentId ? '输入问题，Enter 发送，Shift+Enter 换行' : '请先选择一个智能体'}
            className="max-h-40 min-h-[2.75rem] flex-1 resize-y rounded-lg border border-zinc-200 bg-white px-3 py-2 text-sm text-zinc-900 outline-none transition-colors focus:border-zinc-400 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-100 dark:focus:border-zinc-600"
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
              onClick={() => void send()}
              disabled={!input.trim() || !agentId}
              className="rounded-lg bg-zinc-900 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-zinc-700 disabled:opacity-40 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-300"
            >
              发送
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
