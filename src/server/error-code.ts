/**
 * 把服务商返回的原始错误文本归类成稳定的错误码。
 * 错误码参与 job_errors.fingerprint 计算，必须尽量具体且稳定。
 */
export function classifyCompressionError(message: string): string {
  const text = message.toLowerCase();

  if (/非法信息|内容审核|违规|敏感|blocked|moderation|policy/.test(text)) {
    return 'content-blocked';
  }
  if (/401|unauthorized|invalid.*key|authentication|api.?key|鉴权|密钥/.test(text)) {
    return 'auth-failed';
  }
  if (/429|rate.?limit|too many requests|限流|频繁/.test(text)) {
    return 'rate-limited';
  }
  if (/timeout|timed? ?out|超时|abort|中断|econnreset|socket hang up/.test(text)) {
    return 'timeout';
  }
  if (/context.?length|上下文|token.?limit|too long/.test(text)) {
    return 'context-too-long';
  }
  if (/返回为空|response.*empty|empty.*response|模型返回为空/.test(text)) {
    return 'empty-output';
  }
  if (/stream|流/.test(text)) {
    return 'stream-interrupted';
  }

  return 'api-error';
}

/** 错误码的中文说明 */
export const ERROR_CODE_LABEL: Record<string, string> = {
  'content-blocked': '内容审核拒绝',
  'auth-failed': '鉴权失败',
  'rate-limited': '请求限流',
  timeout: '请求超时',
  'context-too-long': '上下文超长',
  'empty-output': '模型返回为空',
  'stream-interrupted': '响应流中断',
  'api-error': '接口错误',
  'number-gap': '编号断档',
  'period-ending': '句号挡下',
  'zero-number': '编号为零',
  'compress-failed': '压缩失败',
};
