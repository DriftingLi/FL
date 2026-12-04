import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

const groups = ['heli-diesel-3t', 'hangcha-electric-2_5t']
const limits = ['20', '30', '40']

function verifyTimeSplit(development, holdout) {
  const ids = new Set()
  const periods = [development, holdout].map(report => {
    if (!Array.isArray(report.results)) throw new Error('请用 -details 生成两份回放报告。')
    const samples = report.results.filter(row => groups.includes(row.group))
    for (const group of groups) {
      if (samples.filter(row => row.group === group).length !== (report.groups?.[group]?.n ?? 0)) {
        throw new Error(`逐笔明细数量与分组统计不一致：${group}`)
      }
    }
    return samples.map(row => {
      const at = Date.parse(row.sampled_at)
      if (!row.sample_id?.trim() || !Number.isFinite(at) || ids.has(row.sample_id)) {
        throw new Error('请提供唯一的脱敏车辆标识和采样时间，并对同一车辆去重。')
      }
      ids.add(row.sample_id)
      return at
    })
  })
  if (Math.max(...periods[0]) >= Math.min(...periods[1])) {
    throw new Error('留出集必须来自开发集采样时段之后。')
  }
}

function meetsGate(metrics, minimum) {
  return Boolean(metrics?.valid >= minimum && metrics.priced * 2 >= metrics.valid &&
    metrics.covered * 10 >= metrics.priced * 9)
}

export function comparePilotEvidence(development, holdout) {
  const hashes = ['snapshot_hash', 'policy_hash', 'formula_hash']
  if (!hashes.every(key => typeof development[key] === 'string' && development[key] && development[key] === holdout[key])) {
    throw new Error('开发集与留出集必须使用同一冻结目录、试点策略和公式。')
  }
  verifyTimeSplit(development, holdout)
  const evaluated = limits.map(limit => ({
    limit,
    combinations: groups.map(group => {
      const dev = development.groups?.[group]?.thresholds?.[limit]
      const test = holdout.groups?.[group]?.thresholds?.[limit]
      const eligible = meetsGate(dev, 20) && meetsGate(test, 10)
      return { group, eligible, development: dev ?? null, holdout: test ?? null }
    })
  }))
  const ranked = [...evaluated].sort((a, b) =>
    b.combinations.filter(item => item.eligible).length - a.combinations.filter(item => item.eligible).length ||
    Number(a.limit) - Number(b.limit)
  )
  const eligibleGroups = ranked[0].combinations.filter(item => item.eligible).map(item => item.group)
  return {
    snapshot: development.snapshot_hash,
    widthLimit: eligibleGroups.length ? Number(ranked[0].limit) / 100 : null,
    eligibleGroups,
    evaluated,
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [developmentPath, holdoutPath] = process.argv.slice(2)
  if (!developmentPath || !holdoutPath || developmentPath === holdoutPath) {
    throw new Error('用法：node scripts/valuation-pilot-evidence.mjs <开发集回放报告.json> <留出集回放报告.json>')
  }
  const read = path => JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''))
  console.log(JSON.stringify(comparePilotEvidence(read(developmentPath), read(holdoutPath)), null, 2))
}
