<script lang="ts">
export interface UiSelectOption {
  label: string
  value: string | number
  /** 单项禁用（如「该模型未配置」）：透传给 el-option 的 disabled */
  disabled?: boolean
}

/** 分组形态：渲染成 `el-option-group`（存量 8 处，`options` 平铺表达不了）。 */
export interface UiSelectGroup {
  label: string
  options: UiSelectOption[]
}
</script>

<script setup lang="ts">
/**
 * 下拉选择：包 `el-select`，把选项收成数组，避免每处手写 el-option。
 * 圆角与聚焦环同样由 element-overrides.css 统一处理。
 *
 * 三种选项形态（#1981 批次 0）：
 *   - `options`：平铺（原有形态，零改动）
 *   - `groups` ：分组 —— 渲染成 `el-option-group` 套 `el-option`；与 `options` 互斥，`groups` 优先
 *   - 自定义    ：`#options` 插槽，原样落到 `el-select` 里（远程搜索、自定义模板这类）
 *
 * 值可以是单值（默认）或数组（`multiple`）。写成联合而不是两个组件：多选与单选是**同一意图**
 * （从数据源选），登记表「一意图一形态」，拆成 `UiMultiSelect` 就是第二种写法了。
 * `null` 也要收：EP 的 clearable 清空态在存量里被写成 `ref<number | null>(null)`。
 */
const value = defineModel<string | number | null | Array<string | number> | undefined>({ default: undefined })

/**
 * 事件透传（与 UiInput 同一处收口）：`el-select` 的 change / visible-change / clear
 * 原先没有声明，调用方写 `@change` 会被静默吞掉（Vue 只打一条「emitted event ...」警告）。
 *
 * 用**运行时数组形态**而不是 `defineEmits<T>` 的函数签名形态：后者会把 `@change` 的处理器
 * 参数从 `any` 收窄成联合类型，而仓内既有调用方普遍写成 `(v: number) => …`（30+ 处），
 * 一收窄就整片类型不兼容。这里只登记事件名，参数类型维持改造前的宽松口径。
 *
 * **声明了就必须自己转发**：Vue 把已声明的事件从 fallthrough attrs 里排除，光声明不 emit
 * 会让原先靠属性透传生效的 `@change` 静默失效（本波实测：CourseCatalog 的状态筛选不再触发）。
 */
const emit = defineEmits(['change', 'visible-change', 'clear'])

withDefaults(
  defineProps<{
    options?: UiSelectOption[]
    /** 分组选项；给了它就用它，忽略 `options` */
    groups?: UiSelectGroup[]
    placeholder?: string
    size?: 'small' | 'default' | 'large'
    disabled?: boolean
    clearable?: boolean
    /** 输入即筛选（EP 的 filterable） */
    filterable?: boolean
    /** 多选（EP 的 multiple）；值为数组 */
    multiple?: boolean
    /** 多选时把已选项折叠成一行（EP 的 collapse-tags） */
    collapseTags?: boolean
  }>(),
  {
    options: () => [],
    groups: undefined,
    size: 'default',
    disabled: false,
    clearable: false,
    filterable: false,
    multiple: false,
    collapseTags: false
  }
)
</script>

<template>
  <el-select
    v-model="value"
    :placeholder="placeholder"
    :size="size"
    :disabled="disabled"
    :clearable="clearable"
    :filterable="filterable"
    :multiple="multiple"
    :collapse-tags="collapseTags"
    @change="(value: unknown) => emit('change', value)"
    @visible-change="(visible: boolean) => emit('visible-change', visible)"
    @clear="emit('clear')"
  >
    <slot name="options">
      <el-option-group
        v-for="group in groups ?? []"
        :key="group.label"
        :label="group.label"
      >
        <el-option
          v-for="opt in group.options"
          :key="opt.value"
          :label="opt.label"
          :value="opt.value"
          :disabled="opt.disabled"
        />
      </el-option-group>
      <el-option
        v-for="opt in groups ? [] : options"
        :key="opt.value"
        :label="opt.label"
        :value="opt.value"
        :disabled="opt.disabled"
      />
    </slot>
  </el-select>
</template>
