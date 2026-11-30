/**
 * 聊天记录搜索的数据层。
 *
 * 为什么走网关而不是在本地搜：这个 App 是「云端为主」的 ——
 * 手机上只缓存**打开过**的会话，本地搜必然漏掉大部分历史。
 * 网关那边有全量 payload，并且维护着一份增量更新的内存索引。
 */
import { apiOrigin } from '../api/client.js'
import { useSettings } from '../settings.js'

/** 一条命中的消息（服务端已把上下文截好） */
export type HistoryHit = {
  sessionId: string
  sessionTitle: string
  messageId: string
  role: 'user' | 'assistant'
  /** 命中位置前后的一段正文，可能以 … 开头/结尾 */
  snippet: string
  createdAt: number
  updatedAt: number
}

export type HistorySearchResult = {
  /** 命中总数（可能大于 results.length，界面据此提示"只看前 N 条"） */
  total: number
  results: HistoryHit[]
}

export class HistorySearchError extends Error {
  constructor(readonly reason: 'unauthorized' | 'http' | 'network') {
    super(reason)
    this.name = 'HistorySearchError'
  }
}

/** 回车后调用。空格分隔多个词表示"同时包含"，与服务端规则一致。 */
export const searchChatHistory = async (
  query: string,
  limit = 50
): Promise<HistorySearchResult> => {
  let response: Response
  try {
    response = await fetch(
      `${apiOrigin()}/sync/search?q=${encodeURIComponent(query)}&limit=${limit}`,
      { headers: { 'x-api-key': useSettings.getState().apiKey ?? '' } }
    )
  } catch {
    throw new HistorySearchError('network')
  }
  if (response.status === 401) {
    throw new HistorySearchError('unauthorized')
  }
  if (!response.ok) {
    throw new HistorySearchError('http')
  }
  const data = (await response.json()) as {
    ok?: boolean
    total?: number
    results?: HistoryHit[]
  }
  return {
    total: typeof data.total === 'number' ? data.total : 0,
    results: Array.isArray(data.results) ? data.results : [],
  }
}