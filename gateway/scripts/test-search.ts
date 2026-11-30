/**
 * 聊天记录搜索：全量建索引 + 增量维护 + 隔离。
 *
 * 这个功能的失败不是"报错"，而是**悄悄少结果**或**串号**：
 *  · 思考块被搜出来 —— 界面上折叠着，点进去看不到命中内容
 *  · 删掉的会话还能搜到 —— 点进去一片空白
 *  · 刚发的话搜不到 —— 要等下次整体重建
 *  · 别人的会话混进来 —— 最严重
 * 所以每条断言都对着一个具体的坏结果。
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AuthStore } from '../src/auth/store.ts'

let pass = 0
let fail = 0

const check = (name: string, condition: boolean, detail = '') => {
  if (condition) {
    pass += 1
  } else {
    fail += 1
    console.log(`  ❌ ${name}${detail ? `：${detail}` : ''}`)
  }
}

type Msg = {
  id: string
  role: 'user' | 'assistant'
  createdAt: number
  content?: string
  blocks?: Array<{ type: string; text?: string; thinking?: string }>
}

const payload = (messages: Msg[]) => JSON.stringify({ id: 'x', title: 't', messages })

const user = (id: string, content: string, createdAt: number): Msg => ({
  id,
  role: 'user',
  content,
  createdAt,
})

const assistant = (
  id: string,
  text: string,
  options: { thinking?: string; createdAt?: number } = {}
): Msg => ({
  id,
  role: 'assistant',
  createdAt: options.createdAt ?? 2000,
  blocks: [
    ...(options.thinking ? [{ type: 'thinking', thinking: options.thinking }] : []),
    { type: 'text', text },
  ],
})

const dir = mkdtempSync(join(tmpdir(), 'ds-search-test-'))
try {
  const store = new AuthStore(join(dir, 'auth.db'))
  const owner = store.createUser('search@example.com', 'Str0ng-Pass-9')
  const other = store.createUser('other2@example.com', 'Str0ng-Pass-8')
  const uid = owner.id

  store.upsertSessions(uid, [
    {
      id: 's_a',
      title: '服务器配置',
      createdAt: 1000,
      updatedAt: 3000,
      payload: payload([
        user('a1', '服务器是啥配置？我想知道内存和带宽', 1000),
        assistant('a2', '服务器是 2 核 2G，40G 盘，带宽 5Mbps。', {
          thinking: '用户问的是服务器硬件，这里要给出具体数字',
          createdAt: 1500,
        }),
      ]),
    },
    {
      id: 's_b',
      title: '苹果电脑',
      createdAt: 2000,
      updatedAt: 4000,
      payload: payload([user('b1', '苹果电脑怎么切换输入法', 2500)]),
    },
    {
      id: 's_d',
      title: '苹果价格',
      createdAt: 6000,
      updatedAt: 6000,
      payload: payload([user('d1', '苹果怎么这么贵', 6000)]),
    },
  ])

  // ── 1. 首次搜索（此时索引尚未建立，顺带验证"懒构建"） ──
  const server = store.searchHistory(uid, '服务器')
  // 2 = 用户那条 + 助手正文那条；思考块里也有"服务器"，但它不该进索引
  check('用户消息与 AI 回答都进索引', server.total === 2, String(server.total))
  check(
    '两种角色都能命中',
    new Set(server.results.map((item) => item.role)).size === 2,
    JSON.stringify(server.results.map((item) => item.role))
  )

  const bandwidth = store.searchHistory(uid, '带宽')
  check('命中 AI 回答里的正文', bandwidth.total === 2, String(bandwidth.total))
  const snip = bandwidth.results.find((item) => item.role === 'assistant')?.snippet ?? ''
  check('片段里带着命中的词', snip.includes('带宽'), snip)

  // ── 2. 思考块不进索引 ─────────────────────────────
  const thinking = store.searchHistory(uid, '给出具体数字')
  check('思考块不参与搜索（界面折叠着，点进去看不到）', thinking.total === 0, String(thinking.total))

  // ── 3. 多词是"与" ────────────────────────────────
  const both = store.searchHistory(uid, '服务器 带宽')
  check('两个词都在同一句时命中', both.total === 2, String(both.total))
  const cross = store.searchHistory(uid, '服务器 苹果')
  check('两条不同消息合起来才算满足的不算命中', cross.total === 0, String(cross.total))

  // ── 4. 大小写无关 ────────────────────────────────
  store.upsertSessions(uid, [
    {
      id: 's_c',
      title: 'English',
      createdAt: 5000,
      updatedAt: 5000,
      payload: payload([user('c1', 'The Quick Brown Fox', 5000)]),
    },
  ])
  check('英文小写能搜到大写原文', store.searchHistory(uid, 'quick brown').total === 1)
  check('英文大写能搜到小写原文', store.searchHistory(uid, 'QUICK').total === 1)

  // ── 5. 空查询 ────────────────────────────────────
  check('空查询返回空', store.searchHistory(uid, '   ').total === 0)

  // ── 6. 排序与分页 ────────────────────────────────
  const apple = store.searchHistory(uid, '苹果')
  check('同一关键词命中多条', apple.total === 2, String(apple.total))
  check(
    '结果按时间倒序（新的在前）',
    apple.results[0]?.createdAt === 6000 && apple.results[1]?.createdAt === 2500,
    JSON.stringify(apple.results.map((item) => item.createdAt))
  )
  const limited = store.searchHistory(uid, '苹果', 1)
  check(
    'limit 只截结果，total 仍是全量',
    limited.results.length === 1 && limited.total === 2,
    JSON.stringify({ total: limited.total, shown: limited.results.length })
  )

  // ── 7. 跨用户隔离 ────────────────────────────────
  check('别的账号搜不到我的会话', store.searchHistory(other.id, '服务器').total === 0)

  // ── 8. 增量：新追加的消息立刻可搜 ──────────────────
  const appended = store.appendMessage(uid, 's_a', {
    message: user('a3', '顺便问下这个月的流量还剩多少', 6500),
    updatedAt: 6500,
    base: 3000,
  })
  check('追加成功', appended.ok === true, JSON.stringify(appended))
  check('刚追加的消息立刻能搜到（不必等重建）', store.searchHistory(uid, '流量还剩').total === 1)

  // ── 9. 标题变化要反映到结果里 ────────────────────
  store.upsertSessions(uid, [
    {
      id: 's_a',
      title: '服务器配置（改名）',
      createdAt: 1000,
      updatedAt: 7000,
      payload: payload([
        user('a1', '服务器是啥配置？我想知道内存和带宽', 1000),
        assistant('a2', '服务器是 2 核 2G，40G 盘，带宽 5Mbps。', { createdAt: 1500 }),
        user('a3', '顺便问下这个月的流量还剩多少', 6500),
      ]),
    },
  ])
  const renamed = store.searchHistory(uid, '流量还剩')
  check(
    '改名后结果里的会话标题跟着更新',
    renamed.results[0]?.sessionTitle === '服务器配置（改名）',
    renamed.results[0]?.sessionTitle
  )

  // ── 10. 删除后不可搜 ─────────────────────────────
  store.deleteSession(uid, 's_a')
  check('删掉的会话搜不到了', store.searchHistory(uid, '流量还剩').total === 0)
  check('删除不影响其他会话', store.searchHistory(uid, '苹果电脑').total === 1)

  store.close()
} finally {
  rmSync(dir, { recursive: true, force: true })
}

console.log(`\n=== PASS=${pass}  FAIL=${fail} ===`)
if (fail > 0) {
  process.exitCode = 1
}