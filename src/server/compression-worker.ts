import { getChapter } from './books.ts';
import { streamChat } from './ai/client.ts';
import { buildCompressionPrompt } from './ai/prompts.ts';
import { formatCompressionText } from './compression-format.ts';
import { agentSettings, buildAgentPrompt, getAgent } from './discussions.ts';

type RunMessage = {
  type: 'run';
  jobId: string;
  generation: string;
  bookId: string;
  idx: number;
  agentId: string;
  maxCorrections?: number;
};

type AbortMessage = {
  type: 'abort';
  jobId: string;
  generation: string;
};

type IncomingMessage = RunMessage | AbortMessage;

const RATIO_MAX = 0.4;
const RATIO_MIN = 0.1;

const controllers = new Map<string, AbortController>();

function send(message: Record<string, unknown>): void {
  if (process.send) process.send(message);
}

function countChars(text: string): number {
  return text.replace(/\s/g, '').length;
}

async function run(message: RunMessage): Promise<void> {
  const controller = new AbortController();
  controllers.set(message.generation, controller);

  const chapter = await getChapter(message.bookId, message.idx);
  if (!chapter || !chapter.body.trim()) {
    send({
      type: 'error',
      jobId: message.jobId,
      generation: message.generation,
      message: '章节不存在或没有正文',
    });
    return;
  }

  const agent = await getAgent(message.agentId);
  if (!agent) {
    send({
      type: 'error',
      jobId: message.jobId,
      generation: message.generation,
      message: '压缩智能体不存在',
    });
    return;
  }

  const settings = agentSettings(agent);
  const ratioMax = chapter.ratioMax ?? RATIO_MAX;
  const ratioMin = chapter.ratioMin ?? RATIO_MIN;
  const originalChars = chapter.chars || chapter.body.length;
  const maxChars = Math.max(1, Math.floor(originalChars * ratioMax));
  const minChars = Math.min(Math.floor(originalChars * ratioMin), Math.max(0, maxChars - 1));

  const prompt = buildCompressionPrompt({
    text: chapter.body,
    maxChars,
    minChars,
  });

  const agentTurn = { role: 'system' as const, content: buildAgentPrompt(agent) };
  const disableThinking = !settings.taskThinking;
  const maxCorrections = Math.max(
    0,
    Math.min(3, Math.floor(message.maxCorrections ?? 3)),
  );

  let currentContent = '';
  let currentReasoning = '';

  const callModel = async (messages: Parameters<typeof streamChat>[0]['messages'], attempt: number) => {
    currentContent = '';
    currentReasoning = '';
    send({
      type: 'attempt_start',
      jobId: message.jobId,
      generation: message.generation,
      attempt,
    });

    const result = await streamChat({
      settings,
      messages,
      signal: controller.signal,
      disableThinking,
      onReasoning: (piece) => {
        currentReasoning += piece;
        send({
          type: 'reasoning_delta',
          jobId: message.jobId,
          generation: message.generation,
          text: piece,
        });
      },
      onDelta: (piece) => {
        currentContent += piece;
        send({
          type: 'text_delta',
          jobId: message.jobId,
          generation: message.generation,
          text: piece,
        });
      },
      context: {
        scene: 'compression',
        agentId: agent.id,
        agentName: agent.name,
        bookId: message.bookId,
        chapterId: message.idx,
      },
    });

    return currentContent.trim() || result.text.trim();
  };

  try {
    let content = await callModel([agentTurn, { role: 'user', content: prompt }], 0);
    if (!content) {
      send({
        type: 'error',
        jobId: message.jobId,
        generation: message.generation,
        message: '模型返回为空，请重试',
      });
      return;
    }

    let chars = countChars(content);
    for (let round = 1; round <= maxCorrections && chars > maxChars; round += 1) {
      const over = chars - maxChars;
      const retriedRaw = await callModel(
        [
          agentTurn,
          { role: 'user', content: prompt },
          { role: 'assistant', content },
          {
            role: 'user',
            content:
              `你这次输出 ${chars} 字，超过上限 ${maxChars} 字，超出 ${over} 字。` +
              `请再删掉至少 ${over} 字，把总字数压到 ${maxChars} 字以内` +
              `（不少于 ${minChars} 字）。` +
              `优先删重复对话回合、同义反复的短句和过场交代；` +
              `保留关键画面、人物声口、关键信息与章末钩子。只返回重写后的正文。`,
          },
        ],
        round,
      );

      const retried = retriedRaw;
      if (!retried) break;
      const next = countChars(retried);
      if (next >= chars) break;
      content = retried;
      chars = next;
    }

    const formattedContent = formatCompressionText(content);

    send({
      type: 'done',
      jobId: message.jobId,
      generation: message.generation,
      result: {
        content: formattedContent,
        chars,
        limit: maxChars,
        overLimit: chars > maxChars,
        model: settings.model,
        thinking: settings.taskThinking,
        agentId: agent.id,
        agentName: agent.name,
        originalChars,
        ratioMax,
        ratioMin,
      },
    });
  } catch (error) {
    if (controller.signal.aborted) {
      send({
        type: 'stopped',
        jobId: message.jobId,
        generation: message.generation,
        content: currentContent,
      });
      return;
    }

    send({
      type: 'error',
      jobId: message.jobId,
      generation: message.generation,
      message: error instanceof Error ? error.message : String(error),
    });
  } finally {
    controllers.delete(message.generation);
  }
}

process.on('message', (raw: unknown) => {
  const message = raw as IncomingMessage;
  if (!message || typeof message !== 'object') return;

  if (message.type === 'run') {
    void run(message);
    return;
  }

  if (message.type === 'abort') {
    const controller = controllers.get(message.generation);
    if (controller) controller.abort();
  }
});
