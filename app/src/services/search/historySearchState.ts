import { create } from 'zustand'

/**
 * 聊天记录搜索面板的开关。
 *
 * 只存"开没开"：输入内容、结果、加载状态都属于这一次搜索，
 * 关掉就该丢掉（下次打开是干净的），所以放在组件内部。
 */
type HistorySearchState = { open: boolean }

export const useHistorySearch = create<HistorySearchState>(() => ({ open: false }))

export const openHistorySearch = () => useHistorySearch.setState({ open: true })

export const closeHistorySearch = () => useHistorySearch.setState({ open: false })