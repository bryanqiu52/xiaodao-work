<script setup lang="ts">
// 子任务清单：一条待办内部的步骤（2026-12-09 加，需求见 as-013）。
//
// 三条设计约束，改之前先看（都是被窗口尺寸和既有口径逼出来的）：
// 1. **只做一层**：每项就是「复选框 + 一行字」，没有自己的期限 / 权重 / 归属 / 状态。
// 2. **默认折叠**：窗口 450px 宽（最小 360），一张卡片再铺 5 个子项能顶掉半屏。
//    折叠态只留 `2/5` + 最近勾掉那一行，点开才全出。
// 3. **子项全勾不自动关条**：状态记的是协作关系不是进度，关条由老板点头，
//    所以这里只发 toggle，不碰父项的 status。
//
// 与「脉络」折叠块用的是同一套手感（chevron + 括号数字），不另发明一套。
import { computed, ref } from 'vue'
import { Check, ChevronRight, Plus, X } from 'lucide-vue-next'
import { latestDoneSubtask, subtaskProgress } from '../core/subtask'
import type { TodoItem, TodoSubtask } from '../core/types'

const props = defineProps<{ item: TodoItem }>()
const emit = defineEmits<{
  (e: 'toggle', sub: TodoSubtask): void
  (e: 'add', text: string): void
  (e: 'remove', sub: TodoSubtask): void
}>()

const open = ref(false)
const draft = ref('')

const list = computed(() => props.item.subtasks)
const progress = computed(() => subtaskProgress(list.value))
const latestDone = computed(() => latestDoneSubtask(list.value))

/**
 * AI 挂的子项要标出来是谁挂的 —— 桌面端点出来的不标（标了满屏「桌面端」）。
 * 判断口径与流水的 `by` 一致：空串 / 「桌面端」都算本机点的。
 */
function isExternal(by: string): boolean {
  return by.length > 0 && by !== '桌面端'
}

function submit(): void {
  const text = draft.value.trim()
  if (text.length === 0) return
  emit('add', text)
  draft.value = ''
  // 加完保持展开：连着写三项是常态，每次都要重新点开就太烦了
  open.value = true
}

function remove(sub: TodoSubtask): void {
  emit('remove', sub)
}
</script>

<template>
  <div class="subs" @click.stop>
    <!-- 还没子项：只留一个低对比入口。默认就摊一个空列表的话，
         满屏卡片每张都多一块空白，那才是真正占地方的东西 -->
    <template v-if="list.length === 0">
      <button v-if="!open" type="button" class="subs-entry" @click="open = true">
        <Plus :size="11" :stroke-width="2.4" />
        子任务
      </button>
      <div v-else class="subs-add">
        <input
          v-model="draft"
          class="subs-input"
          type="text"
          placeholder="加一项子任务，回车"
          spellcheck="false"
          @keydown.enter="submit"
          @keydown.esc="open = false"
        />
      </div>
    </template>

    <template v-else>
      <button type="button" class="subs-head" :aria-expanded="open" @click="open = !open">
        <ChevronRight :size="12" :stroke-width="2.5" :class="['subs-caret', { down: open }]" />
        <span class="subs-count">
          子任务 <b>{{ progress.done }}/{{ progress.total }}</b>
        </span>
        <!-- 折叠时露最近勾掉那一项：回答"刚才动到哪了"，不用点开 -->
        <span v-if="!open && latestDone" class="subs-latest xd-select">
          已勾 {{ latestDone.text }}
        </span>
      </button>

      <ul v-if="open" class="subs-list">
        <li
          v-for="sub in list"
          :key="sub.id"
          class="subs-item"
          :class="{ done: sub.done }"
        >
          <button
            type="button"
            class="subs-box"
            :class="{ on: sub.done }"
            :title="sub.done ? '取消勾选' : '勾上'"
            @click="emit('toggle', sub)"
          >
            <Check v-if="sub.done" :size="10" :stroke-width="3.2" />
          </button>
          <span class="subs-text xd-select">{{ sub.text }}</span>
          <!-- 只标"这条不是你点的"：写全「豆包 / Doubao」在 450px 里要吃掉 90px，
               两三条就把子项文本挤成两行。一眼只需分清"人点的 / AI 挂的"，
               全名放 title 和脉络里 -->
          <span v-if="isExternal(sub.by)" class="subs-by" :title="`由 ${sub.by} 挂上`">AI</span>
          <button type="button" class="subs-del" title="移出这项" @click="remove(sub)">
            <X :size="10" :stroke-width="2.6" />
          </button>
        </li>
        <li class="subs-add">
          <input
            v-model="draft"
            class="subs-input"
            type="text"
            placeholder="加一项，回车"
            spellcheck="false"
            @keydown.enter="submit"
            @keydown.esc="draft = ''"
          />
        </li>
      </ul>
    </template>
  </div>
</template>

<style scoped>
.subs {
  margin-top: 7px;
}

/* 入口 / 折叠头：都用低对比的纯文字按钮，跟「脉络」那一排一个长相 ——
   子任务是卡片里的次要信息，不该跟标题抢注意力 */
.subs-entry,
.subs-head {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  max-width: 100%;
  padding: 0;
  border: none;
  background: none;
  color: var(--xd-text-dim);
  font-size: calc(13.2px * var(--xd-font-scale));
  transition: color 0.15s var(--xd-ease);
}

.subs-entry:hover,
.subs-head:hover {
  color: var(--xd-accent);
}

.subs-caret {
  flex: none;
  transition: transform 0.16s var(--xd-ease);
}

.subs-caret.down {
  transform: rotate(90deg);
}

.subs-count {
  flex: none;
}

/* 数字用等宽：`1/5` 跳到 `2/5` 时宽度不变，行不会左右抖 */
.subs-count b {
  font-family: 'Cascadia Code', Consolas, monospace;
  font-weight: 600;
  color: var(--xd-text-sub);
}

.subs-latest {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--xd-text-dim);
  font-size: calc(12.4px * var(--xd-font-scale));
}

.subs-list {
  margin: 5px 0 0;
  padding: 0;
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.subs-item {
  display: flex;
  align-items: center;
  gap: 6px;
  /* 二级缩进 16px：450px 宽里刚好，再多一级就挤死了 —— 这也是"只做一层"的由来 */
  padding-left: 16px;
  min-height: calc(21px * var(--xd-font-scale));
}

/* 复选框：17px 的方框，勾上是实心强调色 + 白勾。
   不用原生 checkbox —— 450px 宽、13px 字号下它太小，点不中 */
.subs-box {
  flex: none;
  display: grid;
  place-items: center;
  width: calc(15px * var(--xd-font-scale));
  height: calc(15px * var(--xd-font-scale));
  padding: 0;
  border: 1.5px solid var(--xd-border);
  border-radius: 4px;
  background: transparent;
  color: var(--xd-accent-text);
  transition: all 0.13s var(--xd-ease);
}

.subs-box:hover {
  border-color: var(--xd-accent);
}

.subs-box.on {
  border-color: var(--xd-accent);
  background: var(--xd-accent);
}

.subs-text {
  flex: 1;
  min-width: 0;
  color: var(--xd-text-sub);
  font-size: calc(13.8px * var(--xd-font-scale));
  line-height: 1.5;
  word-break: break-word;
}

/* 勾掉的不删、压暗 + 删除线：一眼看出"这步做过"，也还能回头取消 */
.subs-item.done .subs-text {
  color: var(--xd-text-dim);
  text-decoration: line-through;
  text-decoration-color: color-mix(in srgb, var(--xd-text-dim) 60%, transparent);
}

/* 谁挂的：只给 AI 挂的项打一个 2 字标，全名在 title 里 */
.subs-by {
  flex: none;
  padding: 0 4px;
  border: 1px solid color-mix(in srgb, var(--xd-accent) 45%, transparent);
  border-radius: 3px;
  color: var(--xd-accent);
  font-size: calc(10px * var(--xd-font-scale));
  line-height: 1.5;
  letter-spacing: 0.02em;
  opacity: 0.8;
}

/* 删除：常驻但极低对比，悬停才转红。只在 hover 出现的话，
   默认态看不到就没人知道能删（这是踩过的老坑） */
.subs-del {
  flex: none;
  display: grid;
  place-items: center;
  width: calc(17px * var(--xd-font-scale));
  height: calc(17px * var(--xd-font-scale));
  padding: 0;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--xd-text-dim);
  opacity: 0.35;
  transition: all 0.13s var(--xd-ease);
}

.subs-item:hover .subs-del {
  opacity: 1;
}

.subs-del:hover {
  color: var(--xd-red);
  background: color-mix(in srgb, var(--xd-red) 12%, transparent);
}

.subs-add {
  padding-left: 16px;
  margin-top: 2px;
}

.subs-input {
  width: 100%;
  padding: 3px 0;
  border: none;
  border-bottom: 1px dashed var(--xd-border);
  background: transparent;
  color: var(--xd-text);
  outline: none;
  font-size: calc(13.4px * var(--xd-font-scale));
  transition: border-color 0.15s var(--xd-ease);
}

.subs-input:focus {
  border-bottom-color: var(--xd-accent);
}

.subs-input::placeholder {
  color: var(--xd-text-dim);
}
</style>
