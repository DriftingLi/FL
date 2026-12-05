<template>
  <div class="ai-settings-page">
    <div class="page-header">
      <h2>AI 配置</h2>
      <UiButton variant="primary" :icon="'plus'" @click="openCreateDialog">新建配置</UiButton>
    </div>

    <!-- AI助手双模式绑定（单绑×2，与其它功能分开） -->
    <UiCard padding="lg" class="card">
      <div class="card-title">AI助手模式绑定</div>
      <div class="dual-bind-grid">
        <div class="dual-bind-item">
          <div class="dual-label">普通模式</div>
          <UiSelect :model-value="normalBinding?.config_id || 0" placeholder="请选择配置" style="width: 100%" @update:model-value="(val) => bindFeature(MODE_KEY_NORMAL, Number(val))" :options="configOptions" />
        </div>
        <div class="dual-bind-item">
          <div class="dual-label">专家模式</div>
          <UiSelect :model-value="expertBinding?.config_id || 0" placeholder="请选择配置" style="width: 100%" @update:model-value="(val) => bindFeature(MODE_KEY_EXPERT, Number(val))" :options="configOptions" />
        </div>
      </div>
      <div class="dual-hint">普通/专家分别单绑定，不向用户暴露模型名；未绑定时该模式不可用</div>
    </UiCard>

    <!-- 其他功能绑定 -->
    <UiCard padding="lg" class="card">
      <div class="card-title">其他功能绑定</div>
      <el-table :data="otherBindings" border stripe style="width: 100%">
        <el-table-column label="功能" min-width="160">
          <template #default="{ row }">
            <div class="feature-cell">
              <span class="feature-label">{{ row.feature_label }}</span>
              <UiTag tone="info" size="small">单绑定</UiTag>
            </div>
          </template>
        </el-table-column>
        <el-table-column label="绑定的配置" min-width="380">
          <template #default="{ row }">
            <UiSelect :model-value="row.config_id || 0" placeholder="请选择配置" style="width: 100%" @update:model-value="(val) => bindFeature(row.feature_key, Number(val))" :options="configOptions" />
          </template>
        </el-table-column>
      </el-table>
    </UiCard>

    <!-- 配置列表 -->
    <UiCard padding="lg" class="card">
      <div class="card-title">配置列表</div>
      <el-table :data="configs" border stripe style="width: 100%">
        <el-table-column prop="name" label="名称" min-width="120" />
        <el-table-column prop="api_key" label="API Key" min-width="180">
          <template #default="{ row }">
            <span class="mono">{{ row.api_key || '（未设置）' }}</span>
          </template>
        </el-table-column>
        <el-table-column prop="base_url" label="Base URL" min-width="200">
          <template #default="{ row }">
            <span class="mono">{{ row.base_url || '（未设置）' }}</span>
          </template>
        </el-table-column>
        <el-table-column prop="model" label="模型" min-width="140" />
        <el-table-column label="思考强度" min-width="110">
          <template #default="{ row }">
            {{ reasoningLabels[row.reasoning_effort as AIReasoningEffort] ?? reasoningLabels.default }}
          </template>
        </el-table-column>
        <el-table-column label="状态" width="80">
          <template #default="{ row }">
            <UiTag :tone="row.is_active ? 'success' : 'info'" size="small">
              {{ row.is_active ? '启用' : '停用' }}
            </UiTag>
          </template>
        </el-table-column>
        <el-table-column label="操作" width="90" fixed="right" align="center">
          <template #default="{ row }">
            <UiMoreMenu trigger="text" :items="actionItems(row)" @select="(k: string) => handleAction(k, row)" />
          </template>
        </el-table-column>
      </el-table>
    </UiCard>

    <!-- 新建/编辑对话框 -->
    <UiDialog
      v-model="dialogVisible"
      :title="dialogMode === 'create' ? '新建 AI 配置' : '编辑 AI 配置'"
      width="600px"
      destroy-on-close
     confirm-text="保存" :confirm-loading="saving" @confirm="handleSave">
      <el-form
        ref="formRef"
        :model="form"
        :rules="rules"
        label-width="100px"
        autocomplete="off"
      >
        <el-form-item label="名称" prop="name">
          <UiInput v-model="form.name" placeholder="如 DeepSeek 主配置、OpenAI 备用" clearable autocomplete="off"  />
        </el-form-item>
        <el-form-item label="API Key" prop="api_key">
          <UiInput v-model="form.api_key" type="password" show-password :placeholder="dialogMode === 'edit' ? '留空表示不修改' : '请输入完整 API Key'" clearable autocomplete="new-password"  />
        </el-form-item>
        <el-form-item label="Base URL" prop="base_url">
          <UiInput v-model="form.base_url" placeholder="https://api.deepseek.com" clearable autocomplete="off"  />
        </el-form-item>
        <el-form-item label="模型" prop="model">
          <UiInput v-model="form.model" placeholder="deepseek-v4-flash" clearable autocomplete="off"  />
        </el-form-item>
        <el-form-item label="思考强度" prop="reasoning_effort">
          <UiSelect :model-value="form.reasoning_effort" :options="reasoningOptions" style="width: 100%"
            @update:model-value="(value) => form.reasoning_effort = value as AIReasoningEffort" />
          <p class="dual-hint">应用于使用此配置的功能，支持的档位取决于模型服务商。</p>
        </el-form-item>
        <el-form-item label="温度" prop="temperature">
          <el-input-number
            :model-value="form.temperature"
            :min="0"
            :max="2"
            :step="0.1"
            :precision="1"
            controls-position="right"
            placeholder="留空 = 服务商默认"
            style="width: 100%"
            @update:model-value="(value: number | null | undefined) => form.temperature = normalizeTemperature(value)"
          />
          <p class="dual-hint">留空 = 服务商默认（清空即回到默认）。仅对对话流生效；思考开启时该值不生效。</p>
        </el-form-item>
        <el-form-item label="描述" prop="description">
          <UiInput v-model="form.description" placeholder="可选备注" clearable autocomplete="off"  />
        </el-form-item>
        <el-form-item v-if="dialogMode === 'edit'" label="启用状态">
          <UiSwitch v-model="form.is_active" />
        </el-form-item>
      </el-form>
    </UiDialog>
  </div>
</template>

<script setup lang="ts">
// keep-alive 的 include 按**组件名**匹配：名必须与路由名（页面描述符的 name）一致，
// 否则该页不会被缓存（#1620 的锁测试会拦下这种漂移）。
defineOptions({ name: 'AISettings' })

import { ref, computed, onMounted } from 'vue'
import { AI_ASSISTANT_MODE_KEYS } from '@/config/aiFeatures'

// 模板里不做下标取值：vue-tsc 3 在模板中会把该导入当 ref 去取 .value（该类型没有），
// 这里先解成两个具名常量，模板只引用标识符。
const [MODE_KEY_NORMAL, MODE_KEY_EXPERT] = AI_ASSISTANT_MODE_KEYS
import { ElMessage, type FormInstance, type FormItemRule } from 'element-plus'
import { adminApi, type AIConfig, type AIReasoningEffort, type FeatureBinding } from '@/api/admin'
import UiButton from '@/components/ui/UiButton.vue'
import UiCard from '@/components/ui/UiCard.vue'
import UiDialog from '@/components/ui/UiDialog.vue'
import { useConfirm } from '@/composables/useConfirm'
import UiTag from '@/components/ui/UiTag.vue'
import UiSwitch from '@/components/ui/UiSwitch.vue'
import UiMoreMenu, { type UiMoreMenuItem } from '@/components/ui/UiMoreMenu.vue'
import UiInput from '@/components/ui/UiInput.vue'
import UiSelect, { type UiSelectOption } from '@/components/ui/UiSelect.vue'

const configs = ref<AIConfig[]>([])
const bindings = ref<FeatureBinding[]>([])
const configOptions = computed<UiSelectOption[]>(() => [
  { label: '未绑定', value: 0 },
  ...configs.value.map(cfg => ({
    label: `${cfg.name}（${cfg.model}）`,
    value: cfg.id,
    disabled: !cfg.is_active
  }))
])

const dialogVisible = ref(false)
const dialogMode = ref<'create' | 'edit'>('create')
const editingId = ref<number | null>(null)
const saving = ref(false)
const testingId = ref<number | null>(null)

const reasoningLabels: Record<AIReasoningEffort, string> = {
  default: '服务商默认', none: '关闭', low: '低', medium: '中', high: '高', max: '最高'
}
const reasoningOptions = Object.entries(reasoningLabels).map(([value, label]) => ({ value, label }))

// el-input-number 清空时发的是 null（另一分支是 undefined），这里统一归一成 null：
// 「留空」在下游是一等语义（= 用服务商默认），不能让它有时是 undefined 有时是 null，
// 否则 payload 里这个键时在时不在，后端的分不清就变成了两边各自猜。
function normalizeTemperature(value: number | null | undefined): number | null {
  return value === null || value === undefined || Number.isNaN(value) ? null : value
}

const formRef = ref<FormInstance>()
const form = ref({
  name: '',
  api_key: '',
  base_url: '',
  model: '',
  reasoning_effort: 'default' as AIReasoningEffort,
  temperature: null as number | null,
  description: '',
  is_active: true
})

// api_key 仅在新建时必填（编辑时留空表示不修改）
const rules = computed<Record<string, FormItemRule[]>>(() => ({
  name: [{ required: true, message: '请输入名称', trigger: 'blur' }],
  api_key:
    dialogMode.value === 'create'
      ? [{ required: true, message: '请输入 API Key', trigger: 'blur' }]
      : [],
  base_url: [{ required: true, message: '请输入 Base URL', trigger: 'blur' }],
  model: [{ required: true, message: '请输入模型名', trigger: 'blur' }]
}))

async function loadAll() {
  await Promise.all([loadConfigs(), loadBindings()])
}

async function loadConfigs() {
  try {
    const data = await adminApi.listAIConfigs()
    if (data) {
      configs.value = data
    }
  } catch (e) {
    console.error('加载配置列表失败:', e)
  }
}

async function loadBindings() {
  try {
    const data = await adminApi.listFeatureBindings()
    if (data) bindings.value = data
  } catch (e) {
    console.error('加载功能绑定失败:', e)
  }
}

const normalBinding = computed(() => bindings.value.find(b => b.feature_key === AI_ASSISTANT_MODE_KEYS[0]))
const expertBinding = computed(() => bindings.value.find(b => b.feature_key === AI_ASSISTANT_MODE_KEYS[1]))
const otherBindings = computed(() =>
  bindings.value.filter(b => !([...AI_ASSISTANT_MODE_KEYS, 'ai_assistant'] as string[]).includes(b.feature_key))
)

async function bindFeature(featureKey: string, configId: number) {
  try {
    await adminApi.setFeatureBinding(featureKey, configId)
    ElMessage.success('绑定已更新')
    await loadBindings()
  } catch {
    // 拦截器已统一 toast 业务失败信息
    await loadBindings()
  }
}

function openCreateDialog() {
  dialogMode.value = 'create'
  editingId.value = null
  form.value = {
    name: '',
    api_key: '',
    base_url: '',
    model: '',
    reasoning_effort: 'default',
    temperature: null,
    description: '',
    is_active: true
  }
  dialogVisible.value = true
}

function openEditDialog(row: AIConfig) {
  dialogMode.value = 'edit'
  editingId.value = row.id
  form.value = {
    name: row.name,
    api_key: '',
    base_url: row.base_url,
    model: row.model,
    reasoning_effort: row.reasoning_effort ?? 'default',
    temperature: row.temperature ?? null,
    description: row.description || '',
    is_active: row.is_active
  }
  dialogVisible.value = true
}

async function handleSave() {
  if (!formRef.value) return
  await formRef.value.validate(async (valid) => {
    if (!valid) return
    saving.value = true
    try {
      if (dialogMode.value === 'create') {
        await adminApi.createAIConfig({
          name: form.value.name,
          api_key: form.value.api_key,
          base_url: form.value.base_url,
          model: form.value.model,
          reasoning_effort: form.value.reasoning_effort,
          temperature: form.value.temperature,
          description: form.value.description
        })
        ElMessage.success('配置已创建')
        dialogVisible.value = false
        await loadConfigs()
      } else if (editingId.value !== null) {
        await adminApi.updateAIConfig(editingId.value, {
          name: form.value.name,
          api_key: form.value.api_key || undefined,
          base_url: form.value.base_url,
          model: form.value.model,
          reasoning_effort: form.value.reasoning_effort,
          // 显式给 null 而不是省略：省略 = 不改，null = 清空回服务商默认，两者后果不同。
          // 用户在这里把输入框清空，意图一定是「清空」，所以这个键要一直发。
          temperature: form.value.temperature,
          description: form.value.description,
          is_active: form.value.is_active
        })
        ElMessage.success('配置已更新')
        dialogVisible.value = false
        await Promise.all([loadConfigs(), loadBindings()])
      }
    } catch (e) {
      console.error('保存配置失败:', e)
      /* 错误已由拦截器提示 */
    } finally {
      saving.value = false
    }
  })
}

async function handleDelete(row: AIConfig) {
  try {
    await adminApi.deleteAIConfig(row.id)
    ElMessage.success('配置已删除')
    await Promise.all([loadConfigs(), loadBindings()])
  } catch (e) {
    console.error('删除配置失败:', e)
    /* 错误已由拦截器提示 */
  }
}

async function handleTest(row: AIConfig, structured = false) {
  testingId.value = row.id
  try {
    // 该端点响应 data 为 null（域声明 NoData），成败由信封 message/errcode 表达，拦截器已统一处理
    await adminApi.testAIConfig(row.id, structured)
    ElMessage.success(structured ? '估值结构化输出验证通过' : '连接成功')
  } catch {
    // 拦截器已统一 toast 业务失败信息
  } finally {
    testingId.value = null
  }
}

// 操作下拉菜单统一入口
async function handleAction(cmd: string, row: AIConfig) {
  switch (cmd) {
    case 'test':
      await handleTest(row)
      break
    case 'test-valuation':
      await handleTest(row, true)
      break
    case 'edit':
      openEditDialog(row)
      break
    case 'delete':
      try {
        await useConfirm().confirmDanger('确定删除该配置？被绑定的配置无法删除。', '提示', {
          type: 'warning',
          confirmButtonText: '确定',
          cancelButtonText: '取消'
        })
        await handleDelete(row)
      } catch {
        // 用户取消
      }
      break
  }
}

onMounted(() => {
  loadAll()
})

/** 行内「操作」菜单：测试 / 编辑 / 删除走菜单收纳（登记表「菜单收纳」行） */
function actionItems(_row: AIConfig): UiMoreMenuItem[] {
  return [
    { key: 'test', label: '测试连接' },
    { key: 'test-valuation', label: '测试估值结构化输出' },
    { key: 'edit', label: '编辑' },
    { key: 'delete', label: '删除', divided: true }
  ]
}
</script>

<style scoped>
.ai-settings-page {
  padding: 20px;
  max-width: 1100px;
  margin: 0 auto;
}

.page-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 20px;
}

.page-header h2 {
  font-size: var(--text-2xl);
  color: var(--color-text-primary);
}

.card {
  /* 容器（底色/圆角/内距/投影）已由 UiCard 承担，此处只留外边距 */
  margin-bottom: 20px;
}

.card-title {
  font-size: var(--text-base);
  color: var(--color-text-primary);
  font-weight: 500;
  margin-bottom: 16px;
}

.mono {
  font-family: 'Courier New', monospace;
  word-break: break-all;
  font-size: var(--text-sm);
}

.feature-label {
  font-weight: 500;
  color: var(--color-text-primary);
}

.feature-cell {
  display: flex;
  align-items: center;
  gap: 8px;
}

.dual-bind-grid {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: 16px;
}

.dual-bind-item {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.dual-label {
  font-size: var(--text-sm);
  font-weight: 500;
  color: var(--color-text-primary);
}

.dual-hint {
  margin-top: 12px;
  font-size: var(--text-xs);
  color: var(--color-text-tertiary);
  line-height: 1.5;
}

@media screen and (max-width: 768px) {
  .ai-settings-page {
    padding: 12px;
  }


  .page-header {
    flex-wrap: wrap;
    gap: 8px;
  }

  .page-header h2 {
    font-size: var(--text-lg);
  }

  .el-table {
    overflow-x: auto;
  }

  .dual-bind-grid {
    grid-template-columns: 1fr;
  }
}
</style>
