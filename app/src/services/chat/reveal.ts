import { create } from 'zustand'

/**
 * 从搜索结果跳转时要定位到的那条消息。
 *
 * 为什么单独一个 store：消息列表跟搜索结果面板没有父子关系，
 * 而"选中会话 → 会话异步加载 → 列表渲染出来"要跨越好几次渲染才轮到滚动定位。
 * 用一个带时间戳的目标比层层传 props 稳。
 */
export type RevealTarget = {
  sessionId: string
  messageId: string
  /** 发起时间：用户中途放弃跳转时，不该在很久以后突然滚动 */
  at: number
}

/**
 * 超过这个时间还没定位成功就放弃。
 * 会话要从云端下载时可能慢，但十几秒还没到说明这次跳转早就失去了意义。
 */
export const REVEAL_TTL_MS = 15_000

type RevealState = { target: RevealTarget | null }

export const useReveal = create<RevealState>(() => ({ target: null }))

export const revealMessage = (sessionId: string, messageId: string) =>
  useReveal.setState({ target: { sessionId, messageId, at: Date.now() } })

export const clearReveal = () => useReveal.setState({ target: null })