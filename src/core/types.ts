// 待办的数据契约 —— 与 AI 侧（xiaodao-work skill）**逐字段一致**，两边读写同一份 json。
//
// 唯一的变化：插件主机端为了塞进工具输出的 `Record<string, JsonValue>` 约束，
// 给 TodoReview / TodoTrail 加了 `[key: string]: string` 索引签名。那是工具约束的产物，
// 不是数据的一部分，桌面端没有工具系统，去掉。

/**
 * 领域分类。**现在是开放的**。
 *
 * 2026-09-24 从固定联合类型放开成 `string`：分类改成设置里可编辑之后，
 * 用户完全可以换成自己的一套（"客户 / 项目 / 学习"之类），写死六个英文值
 * 就名不副实了 —— 每加一个自定义分类都要断言一次，说明类型本身错了。
 * 内置那几个只是默认值，见 `core/constants.ts` 的 `DOMAIN_OPTIONS`。
 */
export type Domain = string
export type Owner = 'user' | 'agent'
export type Status = 'todo' | 'progress' | 'paused' | 'waiting' | 'done'
export type Priority = 'high' | 'mid' | 'low'

/**
 * 待办列表的排序口径。
 *   - `priority`：重要程度（高→中→低，再看期限近远）—— **默认**；
 *   - `recent`：最近更新 —— 谁最近被动过谁排最前（人和 AI 的改动都算）。
 */
export type SortMode = 'priority' | 'recent'

export type ReviewAction = 'approved' | 'rejected' | 'shelved'
export type TrailKind = 'create' | 'status' | 'edit' | 'review' | 'transfer' | 'comment'

/** 审批留痕：只记评审表态 */
export interface TodoReview {
  action: ReviewAction
  at: string
  comment: string
}

/** 动作流水：全部动作，只增不改。text 是"人话"，直接可读 */
export interface TodoTrail {
  kind: TrailKind
  at: string
  text: string
  /** 谁干的：AI 侧「软件 / 模型」，桌面端「桌面端」；老数据留空 */
  by: string
}

/** 脉络：from 是人话来源，不是 session id */
export interface TodoOrigin {
  from: string
  why: string
}

/**
 * 子任务：一条待办内部的步骤清单（2026-12-09 加）。
 *
 * **定位是「清单行」，不是缩水版待办** —— 只有一行字、一个复选框、谁挂的、挂上的时间。
 * 刻意不带期限 / 权重 / 归属 / 状态，也**只做一层**。理由有三条，改之前先看：
 * 1. 卡片的窗口只有 450px 宽，缩进超过两级就挤死了；
 * 2. `待办.json` 是三方共写（桌面端 / AI 脚本 / 插件）的契约，子项一旦有自己的字段，
 *    每一方都要跟着实现一套状态机，漏一处就静默丢数据；
 * 3. 待办的定位是「索引 + 交接凭据」，长成项目管理系统就跑偏了。
 *
 * **硬规矩：子项全勾 ≠ 待办完成。**`status` 记的是协作关系、不是进度
 * （2026-11-06 老板重定），自动关条会让老板还没验收的活被机器关掉。
 */
export interface TodoSubtask {
  /** 子项 id：只求**在本条待办里唯一**，不进 `<域前缀>-<序号>` 那套编号体系 */
  id: string
  text: string
  done: boolean
  /** 勾上的时间；取消勾选就清空 */
  doneAt: string | null
  /** 谁挂的：桌面端写「桌面端」，AI 侧写「软件 / 模型」 */
  by: string
  /** 挂上的时间 */
  at: string
}

export interface TodoItem {
  /**
   * 主键：默认语义编号 `<域前缀>-<3位序号>`（如 `cl-001`，与 AI 侧同一套规则）；
   * 域不在前缀映射表里才退回 `i<base36>-<6位随机>`。老编号（`imp-062` 等）原样保留。
   */
  id: string
  title: string
  /** 工作底稿：只追加不覆盖 */
  detail: string
  /**
   * 一句话结论：卡片上显示的那句。空串时展示层回退 detail 第一段。
   *
   * 别跟「流水」搞混 —— 这里是"现在是什么结论"（会被覆盖），
   * 流水是"后来发生了什么"（只增不改、带时间）。
   */
  summary: string
  domain: Domain
  owner: Owner
  status: Status
  priority: Priority
  dueAt: string | null
  createdAt: string
  /** 硬不变式：`(doneAt !== null) <=> (status === 'done')` */
  doneAt: string | null
  /** 软删除：非 null = 已移出列表，但记录留在文件里 */
  deletedAt: string | null
  reviews: TodoReview[]
  trail: TodoTrail[]
  origin: TodoOrigin
  /** 子任务清单：一层、可勾选。语义与硬规矩见 `TodoSubtask` 的说明 */
  subtasks: TodoSubtask[]
  relates: string[]
  files: string[]
  source: string
  link: string
}

/** 待办文件的顶层结构 */
export interface TodoFile {
  version: number
  updatedAt: string
  items: TodoItem[]
}

/** 筛选值：null = 全部 */
export type FilterValue = string | null
