import { useEffect, useRef, useState } from 'react'
import { useTranslate, type TranslationKey } from '../../i18n/index.js'
import {
  HistorySearchError,
  searchChatHistory,
  type HistoryHit,
} from '../../services/search/history.js'
import { closeHistorySearch, useHistorySearch } from '../../services/search/historySearchState.js'
import { revealMessage } from '../../services/chat/reveal.js'
import { selectSession } from '../../services/chat/store.js'
import { IconSearchOutline16 } from '../base/icons.js'
import { Modal } from '../base/Modal.js'
import styles from './HistorySearchDialog.module.css'

/**
 * 聊天记录搜索（对齐官方 C 端的搜索框）：
 * 输入关键词 → **回车**开始搜 → 结果是命中的消息本身（我说过或 AI 说过的正文），
 * 点一条就跳到那条消息并短暂高亮。
 */
export const HistorySearchDialog = () => {
  const open = useHistorySearch((state) => state.open)
  // 只在打开时挂载：关键词、结果、加载态都属于"这一次搜索"，关掉就丢掉
  return open ? <SearchPanel /> : null
}

const escapeRegExp = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')

/** 高亮命中的词（同一个词可能在一段里出现多次） */
const highlight = (text: string, terms: string[]) => {
  if (terms.length === 0) {
    return text
  }
  const pattern = new RegExp(`(${terms.map(escapeRegExp).join('|')})`, 'giu')
  return text.split(pattern).map((part, index) =>
    terms.some((term) => part.toLowerCase() === term.toLowerCase()) ? (
      <mark key={index} className={styles.mark}>
        {part}
      </mark>
    ) : (
      part
    )
  )
}

const pad = (value: number) => String(value).padStart(2, '0')

/** 结果里的时间：今天只给时分，今年省略年份，跨年才给完整日期 */
const formatHitTime = (at: number): string => {
  const date = new Date(at)
  if (Number.isNaN(date.getTime())) {
    return ''
  }
  const now = new Date()
  if (date.toDateString() === now.toDateString()) {
    return `${pad(date.getHours())}:${pad(date.getMinutes())}`
  }
  if (date.getFullYear() === now.getFullYear()) {
    return `${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
  }
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

const SearchPanel = () => {
  const t = useTranslate()
  const [text, setText] = useState('')
  const [terms, setTerms] = useState<string[]>([])
  const [status, setStatus] = useState<'idle' | 'loading' | 'done' | 'error'>('idle')
  const [hits, setHits] = useState<HistoryHit[]>([])
  const [total, setTotal] = useState(0)
  const [errorKey, setErrorKey] = useState<TranslationKey>('historySearchFailed')
  const inputRef = useRef<HTMLInputElement>(null)
  /** 只认最后一次请求：连按回车时，先发的慢请求不能覆盖后发的快请求 */
  const requestRef = useRef(0)

  useEffect(() => {
    inputRef.current?.focus()
  }, [])

  const run = async (raw: string) => {
    const value = raw.trim()
    if (!value) {
      return
    }
    const token = requestRef.current + 1
    requestRef.current = token
    setTerms(value.toLowerCase().split(/\s+/u).filter(Boolean))
    setStatus('loading')
    try {
      const result = await searchChatHistory(value)
      if (token !== requestRef.current) {
        return
      }
      setHits(result.results)
      setTotal(result.total)
      setStatus('done')
    } catch (error) {
      if (token !== requestRef.current) {
        return
      }
      setErrorKey(
        error instanceof HistorySearchError && error.reason === 'unauthorized'
          ? 'historySearchAuthFailed'
          : 'historySearchFailed'
      )
      setStatus('error')
    }
  }

  const jumpTo = (hit: HistoryHit) => {
    /**
     * 先写定位目标再切会话：会话是**异步加载**的，
     * 等它渲染出来时目标已经在 store 里，列表那次 effect 才找得到东西。
     */
    revealMessage(hit.sessionId, hit.messageId)
    selectSession(hit.sessionId)
    closeHistorySearch()
  }

  return (
    <Modal
      title={t('historySearchTitle')}
      closable
      onClose={closeHistorySearch}
      className={styles.dialog}
      mainClassName={styles.main}
    >
      <div className={styles.field}>
        <IconSearchOutline16 />
        <input
          ref={inputRef}
          type="search"
          className={styles.input}
          value={text}
          placeholder={t('historySearchPlaceholder')}
          aria-label={t('historySearchTitle')}
          enterKeyHint="search"
          autoComplete="off"
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            // 中文输入法选词时的回车不算提交（否则选字就把搜索发出去了）
            if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
              event.preventDefault()
              void run(text)
            }
          }}
        />
      </div>

      <div className={styles.body} role="status" aria-live="polite">
        {status === 'idle' ? <p className={styles.hint}>{t('historySearchHint')}</p> : null}
        {status === 'loading' ? <p className={styles.hint}>{t('historySearchSearching')}</p> : null}
        {status === 'error' ? <p className={styles.hint}>{t(errorKey)}</p> : null}
        {status === 'done' && hits.length === 0 ? (
          <p className={styles.hint}>{t('historySearchEmpty')}</p>
        ) : null}
        {status === 'done' && hits.length > 0 ? (
          <>
            <div className={styles.count}>{t('historySearchCount', { count: total })}</div>
            <ul className={styles.list}>
              {hits.map((hit) => (
                <li key={`${hit.sessionId}:${hit.messageId}`}>
                  <button type="button" className={styles.item} onClick={() => jumpTo(hit)}>
                    <span className={styles.itemTop}>
                      <span className={hit.role === 'user' ? styles.roleMe : styles.roleAi}>
                        {hit.role === 'user' ? t('historySearchRoleMe') : t('historySearchRoleAi')}
                      </span>
                      <span className={styles.sessionTitle}>
                        {hit.sessionTitle || t('untitledChat')}
                      </span>
                      <span className={styles.time}>{formatHitTime(hit.createdAt)}</span>
                    </span>
                    <span className={styles.snippet}>{highlight(hit.snippet, terms)}</span>
                  </button>
                </li>
              ))}
            </ul>
            {total > hits.length ? (
              <p className={styles.hint}>{t('historySearchMore', { count: hits.length })}</p>
            ) : null}
          </>
        ) : null}
      </div>
    </Modal>
  )
}