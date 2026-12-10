'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';

export type PanelMessage = {
  role: 'user' | 'assistant';
  content: string;
  /** 模型的思考过程，浅色折叠展示 */
  thinking?: string;
  pending?: boolean;
  failed?: boolean;
};

export function ChatPanel({
  sessionId,
  initialMessages,
  model,
}: {
  sessionId: string;
  initialMessages: PanelMessage[];
  model: string;
}) {
  const [messages, setMessages] = useState<PanelMessage[]>(initialMessages);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const router = useRouter();

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ block: 'end' });
  }, [messages]);

  useEffect(() => {
    return () => abortRef.current?.abort();
  }, []);

  const stop = () => abortRef.current?.abort();

  async function send() {
    const content = input.trim();
    if (!content || busy) return;

    setInput('');
    setBusy(true);
    setMessages((list) => [
      ...list,
      { role: 'user', content },
      { role: 'assistant', content: '', pending: true },
    ]);

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId, content }),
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
            const piece = payload.text;
            setMessages((list) => {
              const copy = [...list];
              const last = copy[copy.length - 1];
              if (last?.role !== 'assistant') return list;
              copy[copy.length - 1] = { ...last, thinking: (last.thinking ?? '') + piece };
              return copy;
            });
          } else if (payload.type === 'delta' && payload.text) {
            const piece = payload.text;
            setMessages((list) => {
              const copy = [...list];
              const last = copy[copy.length - 1];
              if (last?.role !== 'assistant') return list;
              copy[copy.length - 1] = { ...last, content: last.content + piece };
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
      setBusy(false);
      abortRef.current = null;
      setMessages((list) =>
        list.map((m) => (m.pending ? { ...m, pending: false } : m)),
      );
      router.refresh();
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex-1 overflow-y-auto px-4 py-6 sm:px-8">
        <div className="mx-auto flex max-w-3xl flex-col gap-5">
          {messages.length === 0 && (
            <p className="py-16 text-center text-sm text-zinc-400 dark:text-zinc-500">
              输入问题开始对话。当前模型：{model}
            </p>
          )}

          {messages.map((message, index) => (
            <div
              key={index}
              className={message.role === 'user' ? 'flex justify-end' : 'flex justify-start'}
            >
              <div
                className={
                  message.role === 'user'
                    ? 'max-w-[85%] whitespace-pre-wrap rounded-2xl rounded-br-sm bg-zinc-900 px-4 py-2.5 text-sm leading-7 text-white dark:bg-zinc-100 dark:text-zinc-900'
                    : `max-w-[85%] whitespace-pre-wrap rounded-2xl rounded-bl-sm border px-4 py-2.5 text-sm leading-7 ${
                        message.failed
                          ? 'border-red-200 text-red-600 dark:border-red-900 dark:text-red-400'
                          : 'border-zinc-200 text-zinc-800 dark:border-zinc-800 dark:text-zinc-200'
                      }`
                }
              >
                {message.role === 'assistant' && message.thinking && (
                  <div className="mb-2">
                    {message.pending ? (
                      <div className="max-h-52 overflow-y-auto rounded-md bg-zinc-50 px-2.5 py-2 dark:bg-zinc-900">
                        <span className="mb-1 block text-[11px] text-zinc-400 dark:text-zinc-500">
                          思考中…
                        </span>
                        <div className="whitespace-pre-wrap text-xs leading-6 text-zinc-500 dark:text-zinc-400">
                          {message.thinking}
                        </div>
                      </div>
                    ) : (
                      <details>
                        <summary className="cursor-pointer select-none text-xs text-zinc-400 transition-colors hover:text-zinc-600 dark:text-zinc-500 dark:hover:text-zinc-300">
                          思考过程
                        </summary>
                        <div className="mt-1.5 max-h-52 overflow-y-auto rounded-md bg-zinc-50 px-2.5 py-2 whitespace-pre-wrap text-xs leading-6 text-zinc-500 dark:bg-zinc-900 dark:text-zinc-400">
                          {message.thinking}
                        </div>
                      </details>
                    )}
                  </div>
                )}

                {message.content ||
                  (message.pending && !message.thinking ? '…' : '')}
                {message.pending && (message.content || message.thinking) && (
                  <span className="ml-0.5 inline-block h-4 w-[2px] animate-pulse bg-current align-middle" />
                )}
              </div>
            </div>
          ))}
          <div ref={bottomRef} />
        </div>
      </div>

      <div className="border-t border-zinc-200 px-4 py-4 sm:px-8 dark:border-zinc-800">
        <div className="mx-auto flex max-w-3xl items-end gap-2">
          <textarea
            value={input}
            onChange={(event) => setInput(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.shiftKey) {
                event.preventDefault();
                void send();
              }
            }}
            rows={2}
            placeholder="输入问题，Enter 发送，Shift+Enter 换行"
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
              disabled={!input.trim()}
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
