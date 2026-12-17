<template>
  <!--
    侧栏项级渲染 seam（第十三波 票9 / ADR-0060 §9）：
    三层嵌套 × 外链/router-link 的 9 份 markup 收在这一个 module 里，由 AppSidebar 按层级组合。
    行种类只由 `kind` 一处判定（外链 / 路由项 / 不可点占位），父层不再各写两遍分支。

    样式：`scoped` 不穿子组件，所以 .nav-item / .nav-item-icon / .nav-item-label 一族规则
    随本组件下沉（与 NotificationPanel → NotificationPanelBody 同一手法）。
    `.app-sidebar.collapsed` 是**祖先**选择器，作用域属性只加在最后一个复合选择器上
    （即本组件根节点），因此这些变体照常命中，声明顺序与特异性与改造前逐字一致。
    （原 `is-dark` 一档已随恒深侧栏退役，#1619 / ADR-0072；原 `is-compact` 一档已随
    密度单档退役，ADR-0081。）
  -->
  <a
    v-if="kind === 'external'"
    :href="item.externalUrl"
    target="_blank"
    rel="noopener"
    class="nav-item"
    :class="{ 'nav-sub-item': level === 3 }"
    :title="collapsed ? item.label : undefined"
    :aria-label="collapsed ? item.label : undefined"
  >
    <div class="nav-item-icon">
      <NavIcon :icon="item.icon" />
    </div>
    <span class="nav-item-label" :aria-hidden="collapsed ? 'true' : undefined">{{ item.label }}</span>
  </a>
  <router-link
    v-else-if="kind === 'route'"
    :to="to"
    class="nav-item"
    :class="{ 'nav-sub-item': level === 3, active }"
    :title="collapsed ? item.label : undefined"
    :aria-label="collapsed ? item.label : undefined"
  >
    <div class="nav-item-icon">
      <NavIcon :icon="item.icon" />
    </div>
    <span class="nav-item-label" :aria-hidden="collapsed ? 'true' : undefined">{{ item.label }}</span>
  </router-link>
  <a
    v-else
    href="#"
    class="nav-item"
    :class="{ 'nav-sub-item': level === 3 }"
    :title="collapsed ? item.label : undefined"
    :aria-label="collapsed ? item.label : undefined"
    @click.prevent
  >
    <div class="nav-item-icon">
      <NavIcon :icon="item.icon" />
    </div>
    <span class="nav-item-label" :aria-hidden="collapsed ? 'true' : undefined">{{ item.label }}</span>
  </a>
</template>

<script setup lang="ts">
import NavIcon from './NavIcon.vue'
import { computed } from 'vue'
import type { NavItem } from '@/config/navigation'

const props = withDefaults(
  defineProps<{
    item: NavItem
    /** 侧栏是否收起（AppSidebar 的 effectiveCollapsed）：收起时只出图标，不出文字标签。 */
    collapsed: boolean
    /** 当前路由命中本项（父层用 config/navigation.ts 的 isNavRouteActive 算好传入）。 */
    active?: boolean
    /** 嵌套层级：1 顶级 / 2 分组内 / 3 二级分组内。只有第 3 层带 `nav-sub-item` 缩进类。 */
    level?: 1 | 2 | 3
    /**
     * 既无 `externalUrl` 也无 `routeName` 时的兜底行形态——改造前两处历史形态各留一份，零漂移：
     * - `link`（默认）：照旧渲染 `<router-link>`（二级分组的子项用的就是无条件的 `v-else`）
     * - `inert`：渲染一行不可点的占位（`href="#"` + `@click.prevent`，叶子项用的）
     */
    fallback?: 'link' | 'inert'
  }>(),
  { active: false, level: 1, fallback: 'link' }
)

type RowKind = 'external' | 'route' | 'inert'

const kind = computed<RowKind>(() => {
  const item = props.item
  if (item.externalUrl) return 'external'
  if (item.routeName) return 'route'
  return props.fallback === 'inert' ? 'inert' : 'route'
})

const to = computed(() => ({ name: props.item.routeName, params: props.item.routeParams || {} }))
</script>

<style scoped>
.nav-sub-item {
  padding-left: calc(var(--space-3) + 12px);
}

.app-sidebar.collapsed .nav-sub-item {
  padding-left: var(--space-2);
}

.nav-item {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  padding: var(--space-2) var(--space-3);
  border-radius: var(--radius-md);
  color: var(--color-text-secondary);
  text-decoration: none;
  /* 只过渡真正会变的属性。原先的 `all` 让侧栏宽度过渡期间每一行的宽度也进过渡计算
     （每帧重新求值 + 重排），而宽度本身由 .app-sidebar 统一过渡，行不该再跟一遍。 */
  transition:
    color var(--duration-fast) var(--ease-default),
    background-color var(--duration-fast) var(--ease-default),
    padding var(--duration-fast) var(--ease-default),
    gap var(--duration-fast) var(--ease-default);
  white-space: nowrap;
  position: relative;
  cursor: pointer;
  overflow: hidden;
}

.nav-item:hover {
  color: var(--color-primary-soft-ink);
  background: var(--color-bg-page);
}

.nav-item.active {
  color: var(--color-primary-soft-ink);
  background: var(--color-primary-soft);
  font-weight: var(--font-medium);
}

.nav-item.active::before {
  content: '';
  position: absolute;
  left: calc(var(--space-2) * -1);
  top: 50%;
  transform: translateY(-50%);
  width: 3px;
  height: 18px;
  background: var(--color-primary-500);
  border-radius: 0 var(--radius-full) var(--radius-full) 0;
}

.app-sidebar.collapsed .nav-item {
  justify-content: center;
  padding: var(--space-3) var(--space-2);
  gap: 0;
}

.app-sidebar.collapsed .nav-item::before {
  left: 0;
}

.nav-item-icon {
  width: 20px;
  height: 20px;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  /* 图标尺寸：UiIcon 默认 1em。图标迁到 UiIcon 后（#1912）这里原先的
     `.nav-item-icon .el-icon { font-size: var(--text-lg) }` 再也匹配不上，
     图标实际跌到派生的 1em（≈16px）；改成容器字号后仍是 18px（ADR-0081）。 */
  font-size: var(--text-lg);
}

.nav-item-label {
  font-size: var(--text-sm);
  font-weight: var(--font-normal);
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  transition:
    opacity var(--duration-fast) var(--ease-default),
    transform var(--duration-fast) var(--ease-default);
}

/* 折叠时不把标签从 DOM 里摘掉（旧 v-if 会让文字在宽度过渡的第一帧就消失）：
   移出 flex 流后图标照常居中，标签原地淡出；展开时同样的值反向过渡回来。
   读屏侧由模板上的 aria-hidden / 行级 aria-label 接管。 */
.app-sidebar.collapsed .nav-item-label {
  position: absolute;
  left: calc(var(--space-3) + 20px + var(--space-3));
  right: var(--space-3);
  flex: none;
  opacity: 0;
  transform: translateX(-6px);
  pointer-events: none;
}
</style>
