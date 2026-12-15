'use client';

import { useActionState, useEffect, useRef, useState, useTransition } from 'react';
import { useFormStatus } from 'react-dom';
import { useRouter } from 'next/navigation';
import {
  createAgentAction,
  updateAgentAction,
  type AgentState,
} from '@/server/discussion-actions';
import type { DiscussionAgent, DiscussionAgentFile } from '@/server/discussions';
import type { BookSummary } from '@/server/books';
import { ModelContextBudget } from '@/components/ModelContextBudget';

const inputClass =
  'w-full rounded-md border border-zinc-200 bg-white px-3 py-2 text-sm text-zinc-900 outline-none transition-colors focus:border-zinc-400 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-100 dark:focus:border-zinc-600';

function SubmitButton({ label }: { label: string }) {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      disabled={pending}
      className="rounded-md bg-zinc-900 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-zinc-700 disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-300"
    >
      {pending ? '保存中…' : label}
    </button>
  );
}

export function AgentForm({
  agent,
  books,
  files = [],
  onCreated,
}: {
  agent?: DiscussionAgent;
  books: BookSummary[];
  files?: DiscussionAgentFile[];
  onCreated?: () => void;
}) {
  const action = agent ? updateAgentAction : createAgentAction;
  const [state, formAction] = useActionState<AgentState, FormData>(action, null);
  const router = useRouter();
  const [pinSource, setPinSource] = useState<'book' | 'upload'>('book');
  const [pinBookId, setPinBookId] = useState('');
  const [pinEdition, setPinEdition] = useState<'original' | 'compressed'>('original');
  const [pinChapters, setPinChapters] = useState('');
  const [pinFile, setPinFile] = useState<File | null>(null);
  const [pinError, setPinError] = useState('');
  const [pinning, startPinning] = useTransition();
  const [pinningFileId, setPinningFileId] = useState<string | null>(null);
  const [deletingFileId, setDeletingFileId] = useState<string | null>(null);
  const onCreatedRef = useRef(onCreated);

  useEffect(() => {
    onCreatedRef.current = onCreated;
  }, [onCreated]);

  useEffect(() => {
    if (state?.ok) onCreatedRef.current?.();
  }, [state?.ok]);

  async function addPinned() {
    if (!agent) return;
    setPinError('');

    const body = new FormData();
    body.set('source', pinSource);
    if (pinSource === 'book') {
      body.set('bookId', pinBookId);
      body.set('edition', pinEdition);
      body.set('chapters', pinChapters);
    } else if (pinFile) {
      body.set('file', pinFile);
    } else {
      setPinError('请选择文件');
      return;
    }

    startPinning(async () => {
      try {
        const res = await fetch(`/api/agents/${agent.id}/materials`, {
          method: 'POST',
          body,
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || '指定正本失败');
        setPinBookId('');
        setPinChapters('');
        setPinFile(null);
        router.refresh();
      } catch (err) {
        setPinError(err instanceof Error ? err.message : String(err));
      }
    });
  }

  async function pinExistingFile(fileId: string) {
    if (!agent) return;
    setPinError('');
    setPinningFileId(fileId);

    try {
      const body = new FormData();
      body.set('source', 'file');
      body.set('fileId', fileId);

      const res = await fetch(`/api/agents/${agent.id}/materials`, {
        method: 'POST',
        body,
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '设为正本失败');
      router.refresh();
    } catch (err) {
      setPinError(err instanceof Error ? err.message : String(err));
    } finally {
      setPinningFileId(null);
    }
  }

  async function unpinMaterial(materialId: string) {
    if (!agent) return;
    setPinError('');
    setPinningFileId(materialId);
    try {
      const res = await fetch(
        `/api/agents/${agent.id}/materials?materialId=${encodeURIComponent(materialId)}`,
        { method: 'DELETE' },
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '取消正本失败');
      router.refresh();
    } catch (err) {
      setPinError(err instanceof Error ? err.message : String(err));
    } finally {
      setPinningFileId(null);
    }
  }

  async function deletePrivateFile(fileId: string) {
    if (!agent) return;
    if (!window.confirm('删除这条私有资料？正本标记也会一起取消，资料文件不可恢复。')) return;

    setPinError('');
    setDeletingFileId(fileId);

    try {
      const res = await fetch(
        `/api/agents/${agent.id}/files?fileId=${encodeURIComponent(fileId)}`,
        { method: 'DELETE' },
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '删除资料失败');
      router.refresh();
    } catch (err) {
      setPinError(err instanceof Error ? err.message : String(err));
    } finally {
      setDeletingFileId(null);
    }
  }

  function isPinned(fileId: string): boolean {
    return agent?.pinnedMaterials.some((item) => item.fileId === fileId) ?? false;
  }

  function fileMeta(file: DiscussionAgentFile): string {
    if (file.sourceType === 'book') {
      const edition = file.edition === 'compressed' ? '浓缩版' : '原文版';
      return `${edition}${file.chapterSelection ? ` · 章节 ${file.chapterSelection}` : ''}`;
    }
    return '上传';
  }

  return (
    <form action={formAction} className="flex flex-col gap-3">
      {agent && <input type="hidden" name="id" value={agent.id} />}
      {agent && <input type="hidden" name="existingKey" value={agent.apiKey ?? ''} />}
      {agent && (
        <input type="hidden" name="existingSearchKey" value={agent.searchApiKey ?? ''} />
      )}

      <div className="grid gap-3 sm:grid-cols-2">
        <label className="flex flex-col gap-1.5">
          <span className="text-xs text-zinc-500 dark:text-zinc-400">名称（用于 @）</span>
          <input name="name" defaultValue={agent?.name} placeholder="青岚" className={inputClass} />
        </label>
        <label className="flex flex-col gap-1.5">
          <span className="text-xs text-zinc-500 dark:text-zinc-400">模型</span>
          <input
            name="model"
            defaultValue={agent?.model ?? 'deepseek-flash'}
            className={inputClass}
          />
        </label>
      </div>

      <label className="flex flex-col gap-1.5">
        <span className="text-xs text-zinc-500 dark:text-zinc-400">描述（性格 / 思维方式）</span>
        <textarea
          name="description"
          defaultValue={agent?.description}
          rows={3}
          placeholder="性格冷静克制；看问题先从人物动机入手；说话简短锋利。"
          className={`${inputClass} resize-y leading-6`}
        />
      </label>

      <label className="flex flex-col gap-1.5">
        <span className="text-xs text-zinc-500 dark:text-zinc-400">技能 / Skill</span>
        <textarea
          name="skills"
          defaultValue={agent?.skills}
          rows={3}
          placeholder="擅长人物动机分析、叙事结构诊断、章节浓缩；不替用户做最终决定。"
          className={`${inputClass} resize-y leading-6`}
        />
        <span className="text-[11px] leading-5 text-zinc-400 dark:text-zinc-500">
          这两段是智能体自己的提示词，每次任务都会加入。任务角色由主进程另行分配。
        </span>
      </label>

      <label className="flex flex-col gap-1.5">
        <span className="text-xs text-zinc-500 dark:text-zinc-400">接口地址</span>
        <input
          name="baseUrl"
          defaultValue={agent?.baseUrl ?? 'https://api.deepseek.com/v1'}
          className={inputClass}
        />
      </label>

      <label className="flex flex-col gap-1.5">
        <span className="text-xs text-zinc-500 dark:text-zinc-400">
          API 密钥（留空表示保持原值）
        </span>
        <input name="apiKey" type="password" placeholder="留空保持不变" className={inputClass} />
      </label>

      {agent?.apiKey && (
        <label className="flex items-center gap-2 text-xs text-zinc-500 dark:text-zinc-400">
          <input type="checkbox" name="clearKey" className="size-3.5" />
          清除已保存密钥
        </label>
      )}

      <div className="grid gap-3 sm:grid-cols-2">
        <ModelContextBudget
          inputName="contextBudget"
          baseUrl={agent?.baseUrl ?? 'https://api.deepseek.com/v1'}
          model={agent?.model ?? 'deepseek-flash'}
          initialBudget={agent?.contextBudget ?? 24000}
          initialLimit={agent?.modelContextLimit}
          initialSource={agent?.modelContextSource}
        />
        <label className="flex flex-col gap-1.5">
          <span className="text-xs text-zinc-500 dark:text-zinc-400">
            最大输出（-1 不限制）
          </span>
          <input
            name="maxOutputTokens"
            type="number"
            min={-1}
            max={65536}
            defaultValue={agent?.maxOutputTokens ?? -1}
            className={inputClass}
          />
        </label>
      </div>

      <label className="flex items-center gap-2 text-xs text-zinc-500 dark:text-zinc-400">
        <input
          type="checkbox"
          name="thinking"
          defaultChecked={agent?.thinking ?? false}
          className="size-3.5"
        />
        允许思考
      </label>

      <div className="rounded-lg border border-zinc-200 p-3 dark:border-zinc-800">
        <div className="mb-3 text-sm font-medium text-zinc-800 dark:text-zinc-100">
          联网搜索
        </div>

        <label className="flex items-center gap-2 text-xs text-zinc-500 dark:text-zinc-400">
          <input
            type="checkbox"
            name="searchEnabled"
            defaultChecked={agent?.searchEnabled ?? false}
            className="size-3.5"
          />
          允许该智能体调用 web_search
        </label>

        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <label className="flex flex-col gap-1.5">
            <span className="text-xs text-zinc-500 dark:text-zinc-400">搜索服务</span>
            <select
              name="searchProvider"
              defaultValue={agent?.searchProvider ?? 'none'}
              className={inputClass}
            >
              <option value="none">未配置</option>
              <option value="searxng">SearXNG（本地/自建）</option>
              <option value="tavily">Tavily（付费 API）</option>
              <option value="serper">Serper（付费 API）</option>
              <option value="serpapi">SerpAPI（付费 API）</option>
            </select>
          </label>

          <label className="flex flex-col gap-1.5">
            <span className="text-xs text-zinc-500 dark:text-zinc-400">结果条数</span>
            <input
              name="searchMaxResults"
              type="number"
              min={1}
              max={20}
              defaultValue={agent?.searchMaxResults ?? 5}
              className={inputClass}
            />
          </label>
        </div>

        <label className="mt-3 flex flex-col gap-1.5">
          <span className="text-xs text-zinc-500 dark:text-zinc-400">
            搜索 API 地址（SearXNG 可填 http://127.0.0.1:8081；其他服务可留空用默认地址）
          </span>
          <input
            name="searchEndpoint"
            defaultValue={agent?.searchEndpoint ?? ''}
            placeholder="http://127.0.0.1:8081"
            className={inputClass}
          />
        </label>

        <label className="mt-3 flex flex-col gap-1.5">
          <span className="text-xs text-zinc-500 dark:text-zinc-400">
            搜索 API Key（SearXNG 不需要；留空表示保持原值）
          </span>
          <input
            name="searchApiKey"
            type="password"
            placeholder="留空保持不变"
            className={inputClass}
          />
        </label>

        {agent?.searchApiKey && (
          <label className="mt-2 flex items-center gap-2 text-xs text-zinc-500 dark:text-zinc-400">
            <input type="checkbox" name="clearSearchKey" className="size-3.5" />
            清除已保存搜索密钥
          </label>
        )}

        <p className="mt-3 text-xs leading-6 text-zinc-400 dark:text-zinc-500">
          第一层是模型服务商原生搜索；当前模型没有内置搜索时，走第二层外部搜索 API。
          每个智能体可以单独配置，不想付费就用本地 SearXNG。
        </p>
      </div>

      <div className="rounded-lg border border-zinc-200 p-3 dark:border-zinc-800">
        <div className="mb-3 text-sm font-medium text-zinc-800 dark:text-zinc-100">
          工具策略
        </div>

        <label className="flex flex-col gap-1.5">
          <span className="text-xs text-zinc-500 dark:text-zinc-400">
            工具白名单（逗号分隔；留空表示全部只读工具）
          </span>
          <input
            name="toolAllowlist"
            defaultValue={(agent?.toolPolicy.allowlist ?? []).join(', ')}
            placeholder="list_worker_files, read_worker_file, search_worker_files, search_discussion_history, web_search, web_fetch"
            className={inputClass}
          />
        </label>

        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <label className="flex flex-col gap-1.5">
            <span className="text-xs text-zinc-500 dark:text-zinc-400">工具轮次上限</span>
            <input
              name="toolMaxRounds"
              type="number"
              min={2}
              max={50}
              defaultValue={agent?.toolPolicy.maxRounds ?? 8}
              className={inputClass}
            />
          </label>
          <label className="flex flex-col gap-1.5">
            <span className="text-xs text-zinc-500 dark:text-zinc-400">工具调用总上限</span>
            <input
              name="toolMaxCalls"
              type="number"
              min={4}
              max={200}
              defaultValue={agent?.toolPolicy.maxCalls ?? 20}
              className={inputClass}
            />
          </label>
          <label className="flex flex-col gap-1.5">
            <span className="text-xs text-zinc-500 dark:text-zinc-400">重复提醒次数</span>
            <input
              name="toolRepeatNoteAt"
              type="number"
              min={2}
              max={10}
              defaultValue={agent?.toolPolicy.repeatNoteAt ?? 3}
              className={inputClass}
            />
          </label>
          <label className="flex flex-col gap-1.5">
            <span className="text-xs text-zinc-500 dark:text-zinc-400">重复阻断次数</span>
            <input
              name="toolRepeatStopAt"
              type="number"
              min={3}
              max={50}
              defaultValue={agent?.toolPolicy.repeatStopAt ?? 5}
              className={inputClass}
            />
          </label>
          <label className="flex flex-col gap-1.5">
            <span className="text-xs text-zinc-500 dark:text-zinc-400">最终化尝试次数</span>
            <input
              name="toolFinalizationAttempts"
              type="number"
              min={1}
              max={4}
              defaultValue={agent?.toolPolicy.finalizationAttempts ?? 2}
              className={inputClass}
            />
          </label>
          <label className="flex flex-col gap-1.5">
            <span className="text-xs text-zinc-500 dark:text-zinc-400">联网工具超时（ms）</span>
            <input
              name="toolWebTimeoutMs"
              type="number"
              min={1000}
              max={120000}
              step={1000}
              defaultValue={agent?.toolPolicy.webTimeoutMs ?? 30000}
              className={inputClass}
            />
          </label>
        </div>

        <p className="mt-3 text-xs leading-6 text-zinc-400 dark:text-zinc-500">
          白名单为空表示允许全部只读工具。写文件、删除、数据库修改等工具永远不开放。
        </p>
      </div>

      {agent && (
        <div className="flex flex-col gap-3">
          <div className="rounded-lg border border-zinc-200 p-3 dark:border-zinc-800">
            <div className="mb-2 flex items-center justify-between gap-2">
              <div className="text-sm font-medium text-zinc-800 dark:text-zinc-100">
                私有资料（{files.length}）
              </div>
              <span className="text-[11px] text-zinc-400 dark:text-zinc-500">
                正本 {agent.pinnedMaterials.length} 份
              </span>
            </div>
            <p className="mb-3 text-xs leading-6 text-zinc-400 dark:text-zinc-500">
              正本是私有资料里的特殊位置。设为正本后，该资料会优先进入讨论的 50% 资料区；取消正本不会删除资料。
            </p>

            {files.length === 0 ? (
              <p className="rounded-md border border-dashed border-zinc-200 px-3 py-5 text-center text-xs text-zinc-400 dark:border-zinc-800 dark:text-zinc-500">
                还没有私有资料。可以从下方书库导入或上传。
              </p>
            ) : (
              <div className="flex flex-col gap-1">
                {files.map((file) => {
                  const pinned = isPinned(file.id);
                  const mat = agent.pinnedMaterials.find((item) => item.fileId === file.id);
                  const busy = pinningFileId === file.id;
                  const deleting = deletingFileId === file.id;

                  return (
                    <div
                      key={file.id}
                      className={`flex items-center justify-between gap-2 rounded-md px-2 py-1.5 text-xs ${
                        pinned
                          ? 'bg-sky-50 dark:bg-sky-950/30'
                          : 'bg-zinc-50 dark:bg-zinc-950'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate text-zinc-800 dark:text-zinc-100" title={file.name}>
                            {file.name}
                          </span>
                          {pinned && (
                            <span className="shrink-0 rounded bg-sky-600 px-1 py-0.5 text-[10px] text-white">
                              正本
                            </span>
                          )}
                        </div>
                        <div className="mt-0.5 truncate text-[11px] text-zinc-400 dark:text-zinc-500">
                          {mat ? fileMeta({ ...file, ...mat }) : fileMeta(file)} · {file.chars}字
                        </div>
                      </div>

                      <div className="flex shrink-0 items-center gap-1">
                        <button
                          type="button"
                          disabled={busy || deleting}
                          onClick={() =>
                            pinned
                              ? void unpinMaterial(mat!.id)
                              : void pinExistingFile(file.id)
                          }
                          className={`rounded border px-2 py-1 text-[11px] disabled:opacity-50 ${
                            pinned
                              ? 'border-sky-200 text-sky-700 hover:bg-sky-100 dark:border-sky-800 dark:text-sky-300 dark:hover:bg-sky-950'
                              : 'border-zinc-200 text-zinc-500 hover:bg-zinc-100 dark:border-zinc-800 dark:text-zinc-400 dark:hover:bg-zinc-900'
                          }`}
                        >
                          {busy ? '处理中…' : pinned ? '取消正本' : '成为正本'}
                        </button>
                        <button
                          type="button"
                          disabled={busy || deleting}
                          onClick={() => void deletePrivateFile(file.id)}
                          className="rounded border border-red-200 px-2 py-1 text-[11px] text-red-600 transition-colors hover:bg-red-50 disabled:opacity-50 dark:border-red-900 dark:text-red-400 dark:hover:bg-red-950"
                        >
                          {deleting ? '删除中…' : '删除资料'}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="rounded-lg border border-zinc-200 p-3 dark:border-zinc-800">
            <div className="mb-2 text-sm font-medium text-zinc-800 dark:text-zinc-100">
              导入新资料
            </div>
            <p className="mb-3 text-xs leading-6 text-zinc-400 dark:text-zinc-500">
              从书库按版本和章节导入，或上传文本文件。导入后会成为该智能体的私有资料。
            </p>

            <div className="flex flex-col gap-2 sm:flex-row">
              <button
                type="button"
                onClick={() => setPinSource('book')}
                className={`rounded border px-2 py-1 text-xs ${
                  pinSource === 'book'
                    ? 'border-sky-300 text-sky-700 dark:border-sky-800 dark:text-sky-300'
                    : 'border-zinc-200 text-zinc-500 dark:border-zinc-800 dark:text-zinc-400'
                }`}
              >
                书库
              </button>
              <button
                type="button"
                onClick={() => setPinSource('upload')}
                className={`rounded border px-2 py-1 text-xs ${
                  pinSource === 'upload'
                    ? 'border-sky-300 text-sky-700 dark:border-sky-800 dark:text-sky-300'
                    : 'border-zinc-200 text-zinc-500 dark:border-zinc-800 dark:text-zinc-400'
                }`}
              >
                上传
              </button>

              {pinSource === 'book' ? (
                <>
                  <select
                    value={pinBookId}
                    onChange={(event) => setPinBookId(event.target.value)}
                    className={inputClass}
                  >
                    <option value="">选择书籍…</option>
                    {books.map((book) => (
                      <option key={book.id} value={book.id}>
                        {book.name}（{book.totalChapters}章 / {book.totalChars}字）
                      </option>
                    ))}
                  </select>
                  <select
                    value={pinEdition}
                    onChange={(event) =>
                      setPinEdition(event.target.value === 'compressed' ? 'compressed' : 'original')
                    }
                    className={inputClass}
                  >
                    <option value="original">原文版</option>
                    <option value="compressed">浓缩版</option>
                  </select>
                  <input
                    value={pinChapters}
                    onChange={(event) => setPinChapters(event.target.value)}
                    placeholder="章节如 1,3,5-8；留空全部"
                    className={inputClass}
                  />
                </>
              ) : (
                <input
                  type="file"
                  accept=".txt,.md,.markdown,text/plain"
                  onChange={(event) => setPinFile(event.target.files?.[0] ?? null)}
                  className={inputClass}
                />
              )}

              <button
                type="button"
                onClick={() => void addPinned()}
                disabled={pinning || (pinSource === 'book' ? !pinBookId : !pinFile)}
                className="shrink-0 rounded bg-zinc-900 px-3 py-1 text-xs text-white disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-900"
              >
                {pinning ? '处理中…' : '导入资料'}
              </button>
            </div>

            {pinError && <p className="mt-2 text-xs text-red-600 dark:text-red-400">{pinError}</p>}
          </div>
        </div>
      )}

      <div className="flex items-center gap-3">
        <SubmitButton label={agent ? '保存修改' : '添加智能体'} />
        {state?.error && (
          <span className="text-sm text-red-600 dark:text-red-400">{state.error}</span>
        )}
        {state?.ok && (
          <span className="text-sm text-emerald-600 dark:text-emerald-500">已保存</span>
        )}
      </div>
    </form>
  );
}
