import { completeChat, type ChatTurn } from './ai/client.ts';
import { estimateTokens } from './ai/context.ts';
import {
  appendMessage,
  appendSystemNotice,
  agentSettings,
  createRound,
  getDiscussion,
  insertMention,
  listAgentFileContents,
  listMembers,
  listMessages,
  listPendingMentions,
  parseAgentMentions,
  setMentionStatus,
  type DiscussionMember,
  type DiscussionMessage,
} from './discussions.ts';
import { runWorkerPool } from './worker-pool.ts';

const SKIP_PATTERN = /^[（(]?(本轮)?无补充[）)]?[。.!！]?$/;

function memberNameMap(members: DiscussionMember[]): Map<string, DiscussionMember> {
  return new Map(members.map((member) => [member.agent.name, member]));
}

function formatHistory(messages: DiscussionMessage[], members: DiscussionMember[]): string {
  const names = new Set(members.map((member) => member.agent.name));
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

export async function runDiscussionRound(
  sessionId: string,
  userContent: string,
  targetAgentIds: string[] = [],
): Promise<void> {
  const session = await getDiscussion(sessionId);
  if (!session) throw new Error('讨论不存在');

  const members = await listMembers(sessionId);
  if (members.length === 0) throw new Error('讨论还没有成员');

  const byName = memberNameMap(members);
  const byId = new Map(members.map((member) => [member.agent.id, member]));
  const roundNo = session.currentRound + 1;
  const roundId = await createRound({ sessionId, roundNo, userContent });

  // 用户点名：本轮优先回复；被静音的点名直接取消，并告知所有成员原因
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
    await appendSystemNotice(
      sessionId,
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

  // 上一轮成员之间的点名：本轮生效；被静音者直接取消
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
    await appendSystemNotice(sessionId, '本轮没有可发言的成员。请解除静音或添加成员。');
    return;
  }

  const allMessages = await listMessages(sessionId);
  const history = formatHistory(allMessages, members);

  await runWorkerPool<DiscussionMember, string>({
    tasks: speakers.map((member) => ({ id: member.agent.id, context: member })),
    concurrency: speakers.length,

    run: async (task) => {
      const member = task.context;
      const files = await listAgentFileContents(member.agent.id);

      const instruction: string[] = [
        `你是「${member.agent.name}」，正在一个多人剧情讨论群里。`,
        member.agent.description ? `你的定位：${member.agent.description}` : '',
        '你是总导演之外的成员。用户是总导演，用户的话优先于任何其他成员。',
        '本轮只发言一次；没有新意见就只输出：本轮无补充。',
        '如果要让某位成员下一轮回应，请在正文里写 @他的名字。',
        '@点名只在下一轮生效，不会让对方本轮立刻回复。',
        '不要点名已经静音的成员；他们不会回复，也不要在下一轮继续要求他们回复。',
        mutedNames.length > 0
          ? `当前已静音成员：${mutedNames.join('、')}。请忽略他们的发言要求。`
          : '当前没有静音成员。',
      ];

      if (userMentions.includes(member.agent.id)) {
        instruction.push('用户在本轮直接点名了你：请优先回答用户的问题。');
      }

      const fromPrevious = pendingByTarget.get(member.agent.id);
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
        history,
        Math.max(1000, Math.floor(member.agent.contextBudget * 0.6)),
      );

      if (trimmedHistory) {
        turns.push({
          role: 'system',
          content: `【此前讨论记录】\n${trimmedHistory}`,
        });
      }

      turns.push({ role: 'user', content: userContent });

      return completeChat({
        settings: agentSettings(member.agent),
        messages: turns,
        maxTokens: member.agent.maxOutputTokens,
        disableThinking: !member.agent.thinking,
      });
    },

    onTaskSuccess: async (task, result) => {
      const member = task.context;
      const content = result.trim();
      if (!content || SKIP_PATTERN.test(content)) return;

      const mentions = parseAgentMentions(content, members).filter(
        (id) => id !== member.agent.id,
      );

      const messageId = await appendMessage({
        sessionId,
        roundId,
        agentId: member.agent.id,
        role: 'agent',
        content,
        mentions,
      });

      const mutedMentions: string[] = [];

      for (const targetId of mentions) {
        const target = byId.get(targetId);
        if (!target) continue;

        if (target.muted) {
          mutedMentions.push(target.agent.name);
          await insertMention({
            sessionId,
            roundId,
            fromMessageId: messageId,
            fromAgentId: member.agent.id,
            toAgentId: targetId,
            source: 'agent',
            priority: 1,
          });
          continue;
        }

        await insertMention({
          sessionId,
          roundId,
          fromMessageId: messageId,
          fromAgentId: member.agent.id,
          toAgentId: targetId,
          source: 'agent',
          priority: 1,
        });
      }

      if (mutedMentions.length > 0) {
        await appendSystemNotice(
          sessionId,
          `${member.agent.name} 点名了已静音的「${mutedMentions.join('、')}」，该点名已取消；他们不会回复，请不要在下一轮继续要求他们发言。`,
        );
      }
    },

    onTaskError: async (task, error) => {
      const message = error instanceof Error ? error.message : String(error);
      await appendSystemNotice(
        sessionId,
        `成员「${task.context.agent.name}」本轮调用失败：${message}`,
      );
    },
  });

  await appendSystemNotice(
    sessionId,
    `第 ${roundNo} 轮结束。默认不会自动进入下一轮；请由用户决定是否继续。`,
  );
}
