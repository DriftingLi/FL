import type { DraftField, TrialRequest } from '@/api/generated/valuation'

export const fieldGroups = [
  { label: '车辆配置', keys: ['brand', 'vehicle_type', 'series', 'tonnage', 'config_type', 'mast_type', 'mast_height_mm'] },
  { label: '年份与使用', keys: ['factory_year', 'sale_year', 'usage_hours', 'province', 'city'] },
  { label: '车况与凭证', keys: ['condition_rating', 'original_paint', 'has_license_plate', 'has_registration_certificate', 'has_maintenance_records'] }
] as const

export type FieldKey = typeof fieldGroups[number]['keys'][number]
export type FieldValue = string | number | boolean
export const fieldLabels: Record<FieldKey, string> = {
  brand: '品牌', vehicle_type: '车型', series: '系列', tonnage: '吨位',
  config_type: '配置类型', mast_type: '门架类型', mast_height_mm: '门架高度',
  factory_year: '出厂年份', sale_year: '成交年份', usage_hours: '累计工时',
  province: '省份', city: '城市', condition_rating: '车况评级', original_paint: '原厂漆',
  has_license_plate: '车牌', has_registration_certificate: '登记证', has_maintenance_records: '维保记录'
}

export const fieldKeys = fieldGroups.flatMap(group => [...group.keys])
export const requiredForTrial = ['brand', 'vehicle_type', 'tonnage', 'factory_year'] as const

const flagLabels = {
  original_paint: ['是', '否'],
  has_license_plate: ['有', '无'],
  has_registration_certificate: ['有', '无'],
  has_maintenance_records: ['有', '无']
} satisfies Partial<Record<FieldKey, [string, string]>>

export const booleanOptions: Partial<Record<FieldKey, [string, string]>> = flagLabels
export const numericFields: Partial<Record<FieldKey, { min: number; max: number; step: number; unit: string }>> = {
  tonnage: { min: 0.1, max: 100, step: 0.1, unit: '吨' },
  mast_height_mm: { min: 0, max: 15000, step: 1, unit: '毫米' },
  usage_hours: { min: 0, max: 100000, step: 1, unit: '小时' },
  factory_year: { min: 1900, max: new Date().getFullYear(), step: 1, unit: '年' },
  sale_year: { min: 1900, max: new Date().getFullYear(), step: 1, unit: '年' }
}

export function readValue(field?: DraftField): FieldValue | undefined {
  if (field?.state !== 'value') return undefined
  const value = field.value
  return typeof value === 'boolean' || typeof value === 'string' || typeof value === 'number' ? value : undefined
}

export function formatValue(key: FieldKey, value: FieldValue) {
  if (typeof value === 'boolean') {
    return booleanOptions[key]?.[value ? 0 : 1] ?? (value ? '是' : '否')
  }
  if (key === 'mast_height_mm' && value === 0) return '无'
  const unit = numericFields[key]?.unit
  return unit ? `${value} ${unit}` : String(value)
}

export function fieldSummary(key: FieldKey, field?: DraftField) {
  const value = readValue(field)
  if (value !== undefined) return formatValue(key, value)
  if (field?.state === 'range' && field.range) {
    return `${field.range.min}–${field.range.max} ${numericFields[key]?.unit ?? ''}`
  }
  if (field?.state === 'candidate') return '待确认候选'
  if (field?.state === 'unknown') return '暂不清楚'
  return '待补充'
}

export function confirmedValues(fields: Record<string, DraftField>) {
  const values: Record<string, FieldValue> = {}
  for (const key of fieldKeys) {
    const value = readValue(fields[key])
    if (value !== undefined) values[key] = value
  }
  return values
}

type TrialFields = Omit<TrialRequest, 'request_id' | 'policy' | 'snapshot_id'>

export function trialFields(fields: Record<string, DraftField>): TrialFields | undefined {
  const values = confirmedValues(fields)
  const { brand, vehicle_type, tonnage, factory_year } = values
  if (typeof brand !== 'string' || typeof vehicle_type !== 'string' || typeof tonnage !== 'number') return undefined
  if (typeof factory_year === 'number') return { ...values, brand, vehicle_type, tonnage, factory_year }
  const year = fields.factory_year
  if (year?.state !== 'range' || !year.range) return undefined
  return { ...values, brand, vehicle_type, tonnage, factory_year_min: year.range.min, factory_year_max: year.range.max }
}

export const formatMoney = new Intl.NumberFormat('zh-CN', {
  style: 'currency', currency: 'CNY', maximumFractionDigits: 0
}).format
