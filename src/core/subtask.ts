// 子任务的纯逻辑：编号、归一化、进度。
//
// **为什么单独一个文件、不塞进 rules.ts**：`rules.ts` 依赖 `normalize.ts`，
// 而 `normalize.ts` 归一化待办时又要用到这里的 `normalizeSubtasks` ——
// 放一起就是循环依赖。这里只碰类型，不碰任何业务规则，谁都能引。

import type { TodoSubtask } from './types'

/**
 * 子项 id：`s` + 36 进制时间戳 + 4 位随机。
 *
 * **只求在本条待办里唯一**，不进 `<域前缀>-<序号>` 那套编号体系 ——
 * 子项不值得占一个全局号，也没人会在对话里引用它。
 */
export function nextSubtaskId(): string {
  return `s${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
}

/**
 * 把盘上 / AI 写进来的任意形状收敛成 `TodoSubtask[]`。
 *
 * 与 `normalizeTrail` 同一原则：**看不懂的宁可丢，也不补个默认值凑数** ——
 * 没有文本的子项没有任何意义，留着只会在界面上变成一个空行。
 *
 * id 缺失或重复时用**序号兜底**（`s1`、`s2`…），不用随机 id：
 * 归一化每次载入都跑一遍，随机 id 会让 Vue 的 key 每次刷新都变，
 * 勾选态和展开态跟着错位 —— 这种 bug 极难看出来。
 */
export function normalizeSubtasks(value: unknown): TodoSubtask[] {
  if (!Array.isArray(value)) return []
  const out: TodoSubtask[] = []
  const seen = new Set<string>()

  for (let index = 0; index < value.length; index += 1) {
    const raw: unknown = value[index]
    if (typeof raw !== 'object' || raw === null) continue
    const entry = raw as {
      id?: unknown
      text?: unknown
      done?: unknown
      doneAt?: unknown
      by?: unknown
      at?: unknown
    }

    const text = typeof entry.text === 'string' ? entry.text.trim() : ''
    if (text.length === 0) continue

    let id = typeof entry.id === 'string' ? entry.id.trim() : ''
    if (id.length === 0 || seen.has(id)) {
      let n = index + 1
      id = `s${n}`
      while (seen.has(id)) {
        n += 1
        id = `s${n}`
      }
    }
    seen.add(id)

    const done = entry.done === true
    const doneAt = typeof entry.doneAt === 'string' && entry.doneAt.length > 0 ? entry.doneAt : null

    out.push({
      id,
      text,
      done,
      // 没勾的子项不该带着完成时间；勾了但没记时间的，留给展示层说"已勾"就好，不编一个时间
      doneAt: done ? doneAt : null,
      by: typeof entry.by === 'string' ? entry.by.trim() : '',
      at: typeof entry.at === 'string' && entry.at.length > 0 ? entry.at : '',
    })
  }

  return out
}

/** 进度：勾了几项 / 共几项 */
export function subtaskProgress(subtasks: readonly TodoSubtask[]): { done: number; total: number } {
  let done = 0
  for (const sub of subtasks) if (sub.done) done += 1
  return { done, total: subtasks.length }
}

/**
 * 最近勾掉的那一项 —— 卡片折叠时只露这一行，用来回答"刚才动到哪了"。
 * 没有完成时间的老数据（手改的）退回数组末尾那项，至少比什么都不显示强。
 */
export function latestDoneSubtask(subtasks: readonly TodoSubtask[]): TodoSubtask | null {
  const done = subtasks.filter((sub) => sub.done)
  if (done.length === 0) return null
  let latest = done[0]
  for (const sub of done) {
    const a = sub.doneAt ?? ''
    const b = latest.doneAt ?? ''
    if (a > b) latest = sub
  }
  return latest
}
