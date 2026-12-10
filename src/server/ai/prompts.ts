/** 章节浓缩提示词（用户提供，占位符由代码替换） */
const COMPRESS_TEMPLATE = `你是小说浓缩器。把下面这一章压成原文的"缩微版"——
读起来仍像原作的故事，只是去掉了水分，
而不是一份"本章发生了什么"的解说。

【压缩比例：上限 + 尽量压缩】
- 字数上限为原文的 40%（约 {max_chars} 中文字），绝对不能超过——超过就成了照抄
- 但上限不是目标：在保住画面与情感的前提下，能压多短就压多短，不要凑字数
- 三者优先级：① 不超上限 ② 保住画面与情感（压不动就停，宁可长一点也不牺牲体验）③ 尽量短

【第一原则：show，不要 tell】
- 保留人物的说话声口、对话、场景画面、小动作、闲笔、具体细节
- 保留原作叙事节奏：哪里铺陈、哪里一句带过、哪里突然短句
- 判断删什么：只删重复啰嗦、车轱辘话、过场交代；
  凡是"删了会让读者少一分感觉"的，一律保留
- 读完脑子里要能浮出画面和声音。若读着像报告/清单，就是失败的压缩

【必须保留】
- 原文的人名、专名、设定名词，一字不改
- 原文对话，尽量照抄声口——对话是最不能压的部分
- 按情节先后顺序叙述，不重排、不概括成"谁干了什么"
- 章末的转折或悬念（钩子），放在末尾

【严格禁止】
- 不写"出场/事件/性格/本章作用"这类元数据清单或标签
- 不把对话转述成间接引语——要直接给原话
- 不评价、不解读、不总结、不判断伏笔、不推测动机
- 不添加原文没有的信息，不写"作者想表达"之类的元评论

【输出格式】
# 第{id}章 {title}
（一段连贯的浓缩叙事，不超过 {max_chars} 字，按原文顺序，保留对话与画面；能更短就更短）

【原文】
{chapter_text}`;

export interface CompressionPromptInput {
  id: number;
  title: string;
  text: string;
  maxChars: number;
}

export function buildCompressionPrompt(input: CompressionPromptInput): string {
  return COMPRESS_TEMPLATE.replaceAll('{max_chars}', String(input.maxChars))
    .replaceAll('{id}', String(input.id))
    .replaceAll('{title}', input.title)
    .replaceAll('{chapter_text}', input.text);
}

/** 浓缩字数上限：原文的 40% */
export function compressionLimit(originalChars: number): number {
  return Math.max(1, Math.floor(originalChars * 0.4));
}
