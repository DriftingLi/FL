import assert from 'node:assert/strict'
import test from 'node:test'
import { comparePilotEvidence } from './valuation-pilot-evidence.mjs'

const heli = 'heli-diesel-3t'
const hangcha = 'hangcha-electric-2_5t'

function evidence(split, date, count) {
  const results = []
  const groups = {}
  for (const group of [heli, hangcha]) {
    for (let index = 0; index < count; index++) {
      results.push({ group, sample_id: `${split}-${group}-${index}`, sampled_at: date })
    }
    const success = { valid: count, priced: count, covered: count, too_wide: 0, unpriced_reasons: {} }
    const tooWide = { valid: count, priced: 0, covered: 0, too_wide: count, unpriced_reasons: { too_wide: count } }
    groups[group] = { n: count, thresholds: { '20': { ...tooWide }, '30': { ...success }, '40': { ...success } } }
  }
  return { snapshot_hash: 'snapshot', policy_hash: 'policy', formula_hash: 'formula', groups, results }
}

test('选择两个车型均过门的最小统一上限并保留无价统计', () => {
  const development = evidence('dev', '2026-10-01T00:00:00Z', 20)
  const holdout = evidence('holdout', '2026-11-01T00:00:00Z', 10)
  const result = comparePilotEvidence(development, holdout)
  assert.equal(result.widthLimit, 0.3)
  assert.deepEqual(result.eligibleGroups, [heli, hangcha])
  assert.deepEqual(result.evaluated[0].combinations[0].holdout.unpriced_reasons, { too_wide: 10 })
})

test('分别检查给价率、覆盖率和样本量，单车型过门时单独开放', () => {
  const development = evidence('dev', '2026-10-01T00:00:00Z', 20)
  const holdout = evidence('holdout', '2026-11-01T00:00:00Z', 10)
  holdout.groups[hangcha].thresholds['30'].covered = 8
  holdout.groups[hangcha].thresholds['40'].valid = 9
  holdout.groups[heli].thresholds['30'].priced = 5
  holdout.groups[heli].thresholds['30'].covered = 5
  const result = comparePilotEvidence(development, holdout)
  assert.equal(result.widthLimit, 0.3)
  assert.deepEqual(result.eligibleGroups, [heli])
})

test('拒绝改过快照、同车跨集合或时间重叠的回放', () => {
  const development = evidence('dev', '2026-10-01T00:00:00Z', 20)
  const holdout = evidence('holdout', '2026-11-01T00:00:00Z', 10)
  assert.throws(() => comparePilotEvidence(development, { ...holdout, policy_hash: 'other' }), /同一冻结/)
  holdout.results[0].sample_id = development.results[0].sample_id
  assert.throws(() => comparePilotEvidence(development, holdout), /去重/)
  assert.throws(() => comparePilotEvidence(development, evidence('earlier', '2026-09-01T00:00:00Z', 10)), /采样时段之后/)
})
