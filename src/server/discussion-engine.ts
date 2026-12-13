import { completeChat, streamChat, type ChatTurn } from './ai/client.ts';
import { estimateTokens } from './ai/context.ts';
import {
  appendMessage,
  appendSystemNotice,
  agentSettings,
  createRound,
  deleteMessage,
  getDiscussion,
  insertMention,
  listAgentFileContents,
  listMembers,
  listMessages,
  listPendingMentions,
  parseAgentMentions,
  setMentionStatus,
  updateMessage,
  type DiscussionMember,
  type DiscussionMessage,
} from './discussions.ts';
import { runWorkerPool } from './worker-pool.ts';

const SKIP_PATTERN = /^[（(]?(本轮)?无补充[）)]?[。.!！]?$/;

export type DiscussionEvent =
  | { type: 'round'; roundNo: number }
  | { type: 'system'; content: string }
  | {
      type: 'agent_start';
      messageId: number;
      agentId: string;
      agentName: string;
    }
  | { type: 'agent_delta'; messageId: number; text: string }
  | {
      type: 'agent_done';
      messageId: number;
      content: string;
      mentions: string[];
    }
  | { type: 'agent_skip'; messageId: number }
  | {
      type: 'agent_error';
      messageId: number;
      content: string;
      status?: 'stopped' | 'error';
    }
  | { type: 'done'; roundNo: number };

function memberNameMap(members: DiscussionMember[]): Map<string, DiscussionMember> {
  return new Map(members.map((member) => [member.agent.name, member]));
}

function formatHistory(messages: DiscussionMessage[], members: DiscussionMember[]): string {
  return messages
    .map((message) => {
      if (message.role === 'user') return `用户：${message.content}`;
      if (message.role === 'system') return `【系统】${message.content}`;
      return `${message.agentName ?? '未知成员'}：${message.content}`;
    })
    .filter((line) => line.trim())
    .join('\n');
}

function truncateByBudget(text: string, budgetTokens: number): string {
  if (estimateTokens(text) <= budgetTokens) return text;
  return text.slice(-Math.max(1000, budgetTokens));
}

interface RoundContext {
  sessionId: string;
  roundId: string;
  roundNo: number;
  members: DiscussionMember[];
  byId: Map<string, DiscussionMember>;
  speakers: DiscussionMember[];
  history: string;
  userMentions: string[];
  pendingByTarget: Map<string, string[]>;
  mutedNames: string[];
}

async function prepareRound(
  sessionId: string,
  userContent: string,
  targetAgentIds: string[],
  emit: (event: DiscussionEvent) => void,
): Promise<RoundContext> {
  const session = await getDiscussion(sessionId);
  if (!session) throw new Error('讨论不存在');

  const members = await listMembers(sessionId);
  if (members.length === 0) throw new Error('讨论还没有成员');

  const byId = new Map(members.map((member) => [member.agent.id, member]));
  const roundNo = session.currentRound + 1;
  const roundId = await createRound({ sessionId, roundNo, userContent });

  emit({ type: 'round', roundNo });

  const notice = async (content: string) => {
    await appendSystemNotice(sessionId, content);
    emit({ type: 'system', content });
  };

  // 用户点名：本轮优先回复；被静音的点名直接取消
  const userMentions = parseAgentMentions(userContent, members);
  const mutedUserMentions: string[] = [];

  for (const agentId of userMentions) {
    const member = byId.get(agentId);
    if (!member) continue;

    if (member.muted) {
      mutedUserMentions.push(member.agent.name);
    } else {
      await insertMention({
        sessionId,
        roundId,
        fromMessageId: null,
        fromAgentId: null,
        toAgentId: agentId,
        source: 'user',
        priority: 100,
      });
    }
  }

  if (mutedUserMentions.length > 0) {
    await notice(
      `用户点名了「${mutedUserMentions.join('、')}」，但他们已被静音，本轮不会回复。请不要继续要求他们发言。`,
    );
  }

  await appendMessage({
    sessionId,
    roundId,
    agentId: null,
    role: 'user',
    content: userContent,
    mentions: userMentions,
  });

  // 上一轮成员之间的点名：本轮生效；被静音者取消
  const pending = await listPendingMentions(sessionId);
  const pendingByTarget = new Map<string, string[]>();

  for (const mention of pending) {
    const target = byId.get(mention.toAgentId);
    if (!target || target.muted) {
      await setMentionStatus(mention.id, 'canceled');
      continue;
    }

    await setMentionStatus(mention.id, 'delivered');
    const sourceName =
      mention.source === 'user'
        ? '用户'
        : members.find((member) => member.agent.id === mention.fromAgentId)?.agent.name ?? '某成员';
    const list = pendingByTarget.get(mention.toAgentId) ?? [];
    list.push(sourceName);
    pendingByTarget.set(mention.toAgentId, list);
  }

  const mutedNames = members.filter((member) => member.muted).map((member) => member.agent.name);
  const explicitTargets = Array.from(
    new Set([...targetAgentIds, ...userMentions]),
  ).filter((id) => byId.has(id) && !byId.get(id)?.muted);

  const speakers =
    explicitTargets.length > 0
      ? explicitTargets.map((id) => byId.get(id)!)
      : members.filter((member) => !member.muted);

  if (speakers.length === 0) {
    await notice('本轮没有可发言的成员。请解除静音或添加成员。');
  }

  const allMessages = await listMessages(sessionId);
  const history = formatHistory(allMessages, members);

  return {
    sessionId,
    roundId,
    roundNo,
    members,
    byId,
    speakers,
    history,
    userMentions,
    pendingByTarget,
    mutedNames,
  };
}

async function buildTurns(
  context: RoundContext,
  member: DiscussionMember,
  userContent: string,
): Promise<ChatTurn[]> {
  const files = await listAgentFileContents(member.agent.id);

  const instruction: string[] = [
    `你是「${member.agent.name}」，正在一个多人剧情讨论群里。`,
    member.agent.description ? `你的定位：${member.agent.description}` : '',
    '你是总导演之外的成员。用户是总导演，用户的话优先于任何其他成员。',
    '本轮只发言一次；没有新意见就只输出：本轮无补充。',
    '如果要让某位成员下一轮回应，请在正文里写 @他的名字。',
    '@点名只在下一轮生效，不会让对方本轮立刻回复。',
    '不要点名已经静音的成员；他们不会回复，也不要在下一轮继续要求他们回复。',
    context.mutedNames.length > 0
      ? `当前已静音成员：${context.mutedNames.join('、')}。请忽略他们的发言要求。`
      : '当前没有静音成员。',
  ];

  if (context.userMentions.includes(member.agent.id)) {
    instruction.push('用户在本轮直接点名了你：请优先回答用户的问题。');
  }

  const fromPrevious = context.pendingByTarget.get(member.agent.id);
  if (fromPrevious && fromPrevious.length > 0) {
    instruction.push(
      `上一轮 ${fromPrevious.join('、')} 点名了你：请在回应其他成员之前，先回应这些点名；但用户点名仍然优先。`,
    );
  }

  const turns: ChatTurn[] = [
    { role: 'system', content: instruction.filter(Boolean).join('\n') },
  ];

  for (const file of files) {
    turns.push({
      role: 'system',
      content: `【你的资料：${file.name}｜全文】\n${file.content}`,
    });
  }

  const trimmedHistory = truncateByBudget(
    context.history,
    Math.max(1000, Math.floor(member.agent.contextBudget * 0.6)),
  );

  if (trimmedHistory) {
    turns.push({
      role: 'system',
      content: `【此前讨论记录】\n${trimmedHistory}`,
    });
  }

  turns.push({ role: 'user', content: userContent });
  return turns;
}

/** 非流式入口，保留给脚本或其他调用 */
export async function runDiscussionRound(
  sessionId: string,
  userContent: string,
  targetAgentIds: string[] = [],
): Promise<void> {
  await runDiscussionRoundStream(sessionId, userContent, targetAgentIds, () => {});
}

/** 流式入口：每个成员独立占位、逐字输出 */
export async function runDiscussionRoundStream(
  sessionId: string,
  userContent: string,
  targetAgentIds: string[],
  emit: (event: DiscussionEvent) => void,
  signal?: AbortSignal,
): Promise<void> {
  const context = await prepareRound(sessionId, userContent, targetAgentIds, emit);
  if (context.speakers.length === 0) return;

  // 每个任务独占自己的消息编号，错误回调不再靠"扫描最近一条"猜归属
  const messageIds = new Map<string, number>();

  await runWorkerPool<DiscussionMember, void>({
    tasks: context.speakers.map((member) => ({ id: member.agent.id, context: member })),
    concurrency: context.speakers.length,
    shouldStop: () => signal?.aborted ?? false,

    run: async (task, workerSignal) => {
      const member = task.context;
      const messageId = await appendMessage({
        sessionId,
        roundId: context.roundId,
        agentId: member.agent.id,
        role: 'agent',
        content: '',
        status: 'streaming',
      });
      messageIds.set(task.id, messageId);

      emit({
        type: 'agent_start',
        messageId,
        agentId: member.agent.id,
        agentName: member.agent.name,
      });

      const turns = await buildTurns(context, member, userContent);
      let text = '';

      const result = await streamChat({
        settings: agentSettings(member.agent),
        messages: turns,
        signal: signal ?? workerSignal,
        disableThinking: !member.agent.thinking,
        onDelta: (piece) => {
          text += piece;
          emit({ type: 'agent_delta', messageId, text: piece });
        },
      });

      const content = (result.text || text).trim();
      if (!content || SKIP_PATTERN.test(content)) {
        await deleteMessage(messageId);
        emit({ type: 'agent_skip', messageId });
        return;
      }

      const mentions = parseAgentMentions(content, context.members).filter(
        (id) => id !== member.agent.id,
      );

      await updateMessage(messageId, { content, mentions, status: 'done' });
      emit({ type: 'agent_done', messageId, content, mentions });

      const mutedMentions: string[] = [];

      for (const targetId of mentions) {
        const target = context.byId.get(targetId);
        if (!target) continue;

        await insertMention({
          sessionId,
          roundId: context.roundId,
          fromMessageId: messageId,
          fromAgentId: member.agent.id,
          toAgentId: targetId,
          source: 'agent',
          priority: 1,
        });

        if (target.muted) mutedMentions.push(target.agent.name);
      }

      if (mutedMentions.length > 0) {
        const contentNotice =
          `${member.agent.name} 点名了已静音的「${mutedMentions.join('、')}」，该点名已取消；` +
          '他们不会回复，请不要在下一轮继续要求他们发言。';
        await appendSystemNotice(sessionId, contentNotice);
        emit({ type: 'system', content: contentNotice });
      }
    },

    onTaskError: async (task, err) => {
      const message = err instanceof Error ? err.message : String(err);
      const aborted = signal?.aborted ?? false;
      const messageId = messageIds.get(task.id);

      if (messageId !== undefined) {
        const content = aborted ? '已停止' : `调用失败：${message}`;
        await updateMessage(messageId, {
          content,
          status: aborted ? 'stopped' : 'error',
        });
        emit({
          type: 'agent_error',
          messageId,
          content,
          status: aborted ? 'stopped' : 'error',
        });
      } else {
        const notice = aborted
          ? `成员「${task.context.agent.name}」本轮已停止。`
          : `成员「${task.context.agent.name}」本轮调用失败：${message}`;
        await appendSystemNotice(sessionId, notice);
        emit({ type: 'system', content: notice });
      }
    },
  });

  const ending = `第 ${context.roundNo} 轮结束。默认不会自动进入下一轮；请由用户决定是否继续。`;
  await appendSystemNotice(sessionId, ending);
  emit({ type: 'system', content: ending });
  emit({ type: 'done', roundNo: context.roundNo });
}

/** 兼容旧引用 */
export { completeChat };
