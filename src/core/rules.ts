// 业务规则：完成态自洽、软删除、流水、审批、转交、新建。
//
// 这些是插件跑了很久、bug 日志里全是血泪的那部分。**改任何一条之前先看注释里的"为什么"**
// —— 每条都对应一次真实事故，看着别扭的写法多半是修过 bug 的痕迹。
//
// 约定：这里所有函数**直接改传入的 item**（与插件一致），不返回副本。
// 调用方负责先 `normalizeItem`、后整体写回。

import { STATUS_LABELS } from './constants'
import { normalizeDomain, normalizeStringList } from './normalize'
import { nextSubtaskId } from './subtask'
import type { ReviewAction, TodoItem, TodoSubtask, TodoTrail } from './types'

/**
 * 完成态的硬不变式：`(doneAt !== null) <=> (status === 'done')`。
 *
 * 修复前「完成」只写 `doneAt`、不写 `status`，盘上因此躺着 `doneAt` 有值
 * 而 `status` 仍是 `todo` 的矛盾记录。加载时一次性补齐 —— 幂等，已自洽的纹丝不动。
 *
 * 补 `doneAt` 时退回 **createdAt**，不编造"现在完成"。
 */
export function reconcileDoneState(list: TodoItem[]): { fixed: string[] } {
  const fixed: string[] = []
  for (const item of list) {
    if (item.doneAt !== null && item.status !== 'done') {
      item.status = 'done'
      fixed.push(item.id)
    } else if (item.status === 'done' && item.doneAt === null) {
      item.doneAt = item.createdAt
      fixed.push(item.id)
    }
  }
  return { fixed }
}

/** 加载后自检：仍然不对劲的地方打一条 warn，不静默吞掉 */
export function auditItems(list: TodoItem[]): string[] {
  const nowIso = new Date().toISOString()
  const problems: string[] = []
  for (const item of list) {
    if (item.createdAt > nowIso) problems.push(`${item.id} 的 createdAt 在未来（${item.createdAt}）`)
    if (item.doneAt !== null && item.doneAt > nowIso) problems.push(`${item.id} 的 doneAt 在未来（${item.doneAt}）`)
    if (item.doneAt !== null && item.deletedAt !== null) problems.push(`${item.id} 同时标了已完成与已删除`)
  }
  return problems
}

// ── 列表切片：所有对外输出的共同底数 ────────────────────────────────────────

/** 未被软删除的记录 —— **所有对外输出的共同底数** */
export function liveItems(items: readonly TodoItem[]): TodoItem[] {
  return items.filter((item) => item.deletedAt === null)
}

export function pendingItems(items: readonly TodoItem[]): TodoItem[] {
  return liveItems(items).filter((item) => item.doneAt === null)
}

export function doneItems(items: readonly TodoItem[]): TodoItem[] {
  return liveItems(items).filter((item) => item.doneAt !== null)
}

export function itemsForScope(items: readonly TodoItem[], scope: 'pending' | 'done' | 'all'): TodoItem[] {
  if (scope === 'done') return doneItems(items)
  if (scope === 'all') return liveItems(items)
  return pendingItems(items)
}

// ── 流水 ──────────────────────────────────────────────────────────────────

/**
 * 追加一条动作流水。**这是"事实"那一半，程序自己记，不靠谁自觉。**
 *
 * 每个改状态的入口都必须调它 —— 漏一个，那条路径就变成查不到的黑洞。
 * 桌面端自己点的操作，来源一律记「桌面端」（不靠调用方自觉传）；
 * AI 侧写进来的流水自带「软件 / 模型」，不经过这里，也不会被覆盖。
 */
export function recordTrail(item: TodoItem, kind: TodoTrail['kind'], text: string, by = ''): void {
  item.trail = [...item.trail, { kind, at: new Date().toISOString(), text, by: by || '桌面端' }]
}

/** 状态的中文名，写流水时用 —— 让流水是"人话" */
export const STATUS_TEXT: Record<string, string> = STATUS_LABELS

// ── 三个终态 ──────────────────────────────────────────────────────────────

/**
 * 标记完成：`doneAt` 与 `status` 必须**同写**。
 * 只写其中一个，文件里就会留下自相矛盾的记录。
 */
export function markDone(item: TodoItem): void {
  item.doneAt = new Date().toISOString()
  item.status = 'done'
  recordTrail(item, 'status', '标为「已完成」', '')
}

/**
 * 软删除：只打时间戳，不把记录从文件里抹掉。
 *
 * 物理删除会让「这条是做完了还是被删了」永远无法回溯（`imp-032` 事件就栽在这儿：
 * 面板上点「完成」和点「删除」长得一模一样）。留痕之后，打开 JSON 能分辨这两种终态。
 */
export function markDeleted(item: TodoItem): void {
  item.deletedAt = new Date().toISOString()
  recordTrail(item, 'edit', '移出列表（软删除，记录留档）', '')
}

/**
 * 恢复：把已完成打回未完成。`doneAt` 与 `status` 仍然**同写**。
 *
 * 状态一律回到 `todo`（排队）：不记录状态历史，还原不出"完成前是哪个状态"，
 * 选 `todo` 是唯一自洽、也不会误导读者的取值。
 */
export function restoreItem(item: TodoItem): void {
  item.doneAt = null
  item.status = 'todo'
  recordTrail(item, 'status', '打回「排队」', '')
}

// ── 审批 ──────────────────────────────────────────────────────────────────

/**
 * 挂起：状态改 `paused`，并把理由**追加进 detail**。
 *
 * 为什么理由不能只留在 `reviews` 里：小刀下次开工只读 `status` 与 `detail`，
 * `reviews` 它并不看。理由不写进 detail，小刀就只知道"这条挂了"却不知道"为什么挂"。
 */
export function shelveItem(item: TodoItem, comment: string): void {
  item.status = 'paused'
  const why = comment.trim()
  if (why.length > 0) {
    const now = new Date()
    const stamp = `${pad2(now.getMonth() + 1)}-${pad2(now.getDate())} ${pad2(now.getHours())}:${pad2(now.getMinutes())}`
    item.detail = `${(item.detail ?? '').trim()}\n\n【老板挂起 ${stamp}】${why}`.trim()
  }
  recordTrail(item, 'status', '挂起为「已暂停」', '')
}

/**
 * 记一次审批并推进状态：
 * - 通过 → 议题结束（同 markDone）
 * - 退回 → 球踢回小刀重做（同 restoreItem，状态回 `todo`）
 * - 先挂起 → 议题不表态、挂起来（状态 `paused`）
 *
 * 「退回」与「先挂起」看着都像"我不同意"，但去向完全相反：退回是**让小刀再干一遍**，
 * 挂起是**让它别再动了**。曾有人点「退回」本意是"先停下"，结果小刀照 `todo` 又跑了一轮、
 * 产出文件被重写 —— 所以第三个出口必须存在，且状态落 `paused` 而不是回 `todo`。
 *
 * 顺序上**先留痕、后改状态**：万一状态后来被人手动改了，
 * "这一条审过、当时说了什么"依然查得到。
 */
export function recordReview(item: TodoItem, action: ReviewAction, comment: string): void {
  item.reviews = [...item.reviews, { action, at: new Date().toISOString(), comment }]
  const label = action === 'approved' ? '通过' : action === 'shelved' ? '先挂起' : '退回'
  const note = comment.length > 0 ? `：${comment}` : ''
  recordTrail(item, 'review', `老板${label}${note}`, '')
  if (action === 'approved') markDone(item)
  else if (action === 'shelved') shelveItem(item, comment)
  else restoreItem(item)
}

// ── 转交 ──────────────────────────────────────────────────────────────────

/**
 * 转交：一条待办在「我的」和「小刀的」之间换手。
 *
 * 两个方向的意义不一样，待遇也不一样：
 *
 * - 转给小刀 → 得说清「要小刀做什么」。note 追加进 detail（小刀下次开工读得到），
 *   并且状态拉回 `todo` —— 球已到小刀脚下，若还停在 `waiting`（等你拍板），
 *   它会一直卡着没人动，等于转了跟没转一样。
 * - 转给我 → 自己接手，不需要交代。只改归属，状态不动。
 *
 * 两个方向都往 detail 追加一行带时间戳的记录：这行字是小刀下次开工时
 * 唯一能看出「这条被转过手」的线索。
 */
export function recordTransfer(item: TodoItem, to: 'user' | 'agent', note: string): void {
  const now = new Date()
  const stamp = `${pad2(now.getMonth() + 1)}-${pad2(now.getDate())} ${pad2(now.getHours())}:${pad2(now.getMinutes())}`
  const label = to === 'agent' ? '老板交办' : '老板接手'
  // 转给小刀：note 是交代，空着就不留这行（没交代却转过去，等于让它猜，宁可留白）。
  // 转给我：不要求填任何东西，但仍落一行时间戳 —— 留痕是给将来回溯用的，不是给别人看的。
  const body = to === 'agent' ? note : note.length > 0 ? note : '自己接手安排'
  if (body.length > 0) {
    item.detail = `${(item.detail ?? '').trim()}\n\n【${label} ${stamp}】${body}`.trim()
  }
  item.owner = to
  if (to === 'agent' && item.status !== 'done') item.status = 'todo'
  recordTrail(
    item,
    'transfer',
    to === 'agent'
      ? `老板转交给小刀${note.length > 0 ? `：${note}` : ''}`
      : `老板收回自己办${note.length > 0 ? `：${note}` : ''}`,
    '',
  )
}

export function pad2(value: number): string {
  return value < 10 ? `0${value}` : String(value)
}

// ── 子任务 ────────────────────────────────────────────────────────────────
//
// 一条待办内部的步骤清单。三条不能破的（2026-12-09 老板定，见 `types.TodoSubtask`）：
//   1. 只做一层，子项不带自己的字段；
//   2. 子项全勾**不自动关条**；
//   3. 每个动作都记 trail —— 不然"谁什么时候勾的"查不到，跟流水纪律对不上。

/**
 * 加一项子任务。
 *
 * `by` 记「谁挂的」：桌面端留空（`recordTrail` 会补「桌面端」），
 * AI 侧传「软件 / 模型」。同一份数据里挂着的子项来自人或 AI，事后要能看出来。
 *
 * 返回 false = 空文本，什么都没加（不记流水，免得留一条看不懂的痕）。
 */
export function addSubtask(item: TodoItem, text: string, by = ''): boolean {
  const body = text.trim()
  if (body.length === 0) return false
  const now = new Date().toISOString()
  const sub: TodoSubtask = {
    id: nextSubtaskId(),
    text: body,
    done: false,
    doneAt: null,
    by: by || '桌面端',
    at: now,
  }
  item.subtasks = [...item.subtasks, sub]
  recordTrail(item, 'edit', `加了一项子任务「${body}」`, by)
  return true
}

/**
 * 勾上 / 取消一项子任务。
 *
 * **只动子项，绝不动父项的 `status`** —— 子项全勾不等于这件事办完了。
 * 这条不是洁癖：`status` 记的是协作关系（2026-11-06 重定），
 * 自动关条会把老板还没验收的活直接关掉，而且关掉的记录没法还原成"完成前是哪个状态"。
 */
export function setSubtaskDone(item: TodoItem, subId: string, done: boolean, by = ''): boolean {
  const index = item.subtasks.findIndex((s) => s.id === subId)
  if (index < 0) return false
  const current = item.subtasks[index]
  if (current === undefined || current.done === done) return false

  const next = [...item.subtasks]
  next[index] = { ...current, done, doneAt: done ? new Date().toISOString() : null }
  item.subtasks = next
  recordTrail(
    item,
    'edit',
    done ? `勾掉子任务「${current.text}」` : `取消勾选子任务「${current.text}」`,
    by,
  )
  return true
}

/** 移出一项子任务。软删在这里没意义（子项不是独立实体），直接从清单里摘掉，但留一笔流水 */
export function removeSubtask(item: TodoItem, subId: string, by = ''): boolean {
  const target = item.subtasks.find((s) => s.id === subId)
  if (target === undefined) return false
  item.subtasks = item.subtasks.filter((s) => s.id !== subId)
  recordTrail(item, 'edit', `移出子任务「${target.text}」`, by)
  return true
}

/** 建条时批量挂子项：同一批共用一个时间戳，流水只记一条汇总 */
function buildSubtasks(texts: readonly string[] | undefined, by: string): TodoSubtask[] {
  if (texts === undefined || texts.length === 0) return []
  const now = new Date().toISOString()
  const out: TodoSubtask[] = []
  for (const text of texts) {
    const body = text.trim()
    if (body.length === 0) continue
    out.push({ id: nextSubtaskId(), text: body, done: false, doneAt: null, by: by || '桌面端', at: now })
  }
  return out
}

// ── 新建 ──────────────────────────────────────────────────────────────────

/** 新 id：`i<base36 时间戳>-<6 位随机>`（域前缀映射不到时兜底用它） */
export function nextId(): string {
  return `i${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
}

/**
 * 语义化待办 id 的域前缀表：`<前缀>-<3 位序号>`。
 *
 * **必须与 AI 侧 `todo.py` 的 `DOMAIN_PREFIX` 逐字对齐** —— 两边写的是同一份
 * `待办.json`，同域同前缀才不会出现"桌面端写 cl-003、技能那边又写 co-001"的分裂。
 *
 * ⚠️ 这张表**不是「要维护的分类清单」**，只是**历史兼容层**：这几个域早期就用这些
 * 短前缀发过号（`co-004` / `ct-013` …），改成全名会让同一分类分裂成两套序号
 * （`co-005` 与 `company-001` 并存）。**新增分类一律不用往这里加** ——
 * 前缀由 `domainPrefix()` 从分类名自动派生，加不加这一行都能出正确的 id。
 */
const DOMAIN_PREFIX: Record<string, string> = {
  client: 'cl',
  company: 'co',
  content: 'ct',
  plan: 'plan',
  assistant: 'as',
  personal: 'pe',
  work: 'work',
  dev: 'dv',
}

/**
 * 从分类名推出 id 前缀 —— **零配置**，新分类不需要在任何地方登记。
 *
 * 与 `todo.py` 的 `domain_prefix()` 同规则：
 * 1. 历史短前缀优先（只为不把老编号劈成两套）
 * 2. 其余规范化分类名：只留字母 / 数字 / 汉字并转小写，直接当前缀
 *    `video` → `video-001`｜`业务` → `业务-001`｜`财务-对账` → `财务对账-001`
 * 3. 空名或纯符号 → 用 `t` 兜底（`t-001`）
 *
 * **任何分支都不再返回随机 id** —— 那种 id 人读不出来，也没法在对话里引用，
 * 正是 `work` 域整批变成 `i6adf34a3-uu8pkw` 的成因。
 */
export function domainPrefix(domain: string): string {
  const key = (domain ?? '').trim().toLowerCase()
  const known = DOMAIN_PREFIX[key]
  if (known !== undefined) return known
  // \p{L} 覆盖汉字/日文/全角字母，\p{N} 覆盖数字，比写死字符集稳
  const norm = Array.from(key)
    .filter((ch) => /[\p{L}\p{N}]/u.test(ch))
    .join('')
  return norm.slice(0, 16) || 't'
}

/**
 * 给定域，算出下一个语义 id（如 `cl-001`）。
 *
 * 扫的是**全部条目**（含已完成、已移出）—— 只数未完成的那些，删掉一条后
 * 新条目会捡回它的号，跟历史记录撞上。
 * 正则只认 `<前缀>-<纯数字>`，老编号（`imp-001`、`imtvb3v58-…`）不会被误吃。
 * 前缀由 `domainPrefix()` 派生，**不存在「没登记就退化」的分支**。
 */
export function nextTodoId(domain: string, items: readonly TodoItem[]): string {
  const prefix = domainPrefix(domain)
  const pattern = new RegExp(`^${prefix}-(\\d+)$`)
  let max = 0
  for (const item of items) {
    const matched = pattern.exec(item.id)
    if (matched !== null) max = Math.max(max, Number(matched[1]))
  }
  return `${prefix}-${String(max + 1).padStart(3, '0')}`
}

/**
 * 新建一条待办（只填标题的"快记"走这条路径，其余字段取默认值）。
 * 出生就记一条 create 流水 —— 否则"这条什么时候建的"只能靠 createdAt 猜。
 *
 * `existing` 是**现有清单**：语义编号要扫一遍它才知道下一个号是多少。
 * 调用方在 `commit` 的 mutate 里拿到的 draft 就是它（含本次已 push 的条目）。
 * 不传 → 退回随机 id（调用方拿不到清单时的安全退路）。
 */
export function createItem(input: {
  title: string
  domain?: string
  owner?: 'user' | 'agent'
  status?: string
  priority?: string
  detail?: string
  summary?: string
  dueAt?: string | null
  link?: string
  /**
   * 产出文件 / 目录。**新建时就要能挂** —— 早先这两个字段只有 `applyPatch` 认，
   * 于是"新建时填的产出"会被静默丢掉（编辑时才生效），这种半截子最容易被当成 bug 反复报。
   */
  files?: string[]
  /** 关联待办 id */
  relates?: string[]
  /**
   * 建条时一起挂上的子任务（纯文本，一行一项）。
   * AI 侧 `--sub` 与文案交付走同一个口子 —— 事先想好的步骤不必分两次写。
   */
  subtasks?: string[]
}, existing: readonly TodoItem[] = []): TodoItem {
  const now = new Date().toISOString()
  // 先把域归一化，再拿它算编号 —— 存进去的域和算号用的域必须是同一个值
  const domain = normalizeDomain(input.domain)
  const item: TodoItem = {
    id: nextTodoId(domain, existing),
    title: input.title.trim(),
    detail: (input.detail ?? '').trim(),
    summary: (input.summary ?? '').trim(),
    domain,
    owner: input.owner === 'agent' ? 'agent' : 'user',
    status: input.status === 'progress' ? 'progress' : 'todo',
    priority: input.priority === 'high' || input.priority === 'low' ? input.priority : 'mid',
    dueAt: input.dueAt && input.dueAt.length > 0 ? input.dueAt : null,
    createdAt: now,
    doneAt: null,
    deletedAt: null,
    reviews: [],
    trail: [],
    origin: { from: '', why: '' },
    subtasks: buildSubtasks(input.subtasks, ''),
    relates: normalizeStringList(input.relates),
    files: normalizeStringList(input.files),
    source: '',
    link: (input.link ?? '').trim(),
  }
  recordTrail(item, 'create', '建了这条', '')
  if (item.subtasks.length > 0) {
    recordTrail(item, 'edit', `建条时带了 ${item.subtasks.length} 项子任务`, '')
  }
  return item
}
