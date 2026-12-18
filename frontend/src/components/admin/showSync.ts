import type { Entry, Language } from '@/api/generated/portalshowcase'

export function normalizeDraft(row: Entry) {
  row.status ??= {}
  const d = row.draft
  d.blocks ??= []
  for (const lang of ['zh', 'en', 'ru']) {
    const l = (d.languages[lang] ??= {
      title: '',
      summary: '',
      description: '',
      seo: '',
      blocks: {},
      overrides: {},
    } as Language)
    l.blocks ??= {}
    l.overrides ??= {}
    for (const b of d.blocks) l.blocks[b.id] ??= { caption: '' }
  }
  return row
}

export function languageState(row: Entry, lang: string) {
  const values = Object.entries(row.status || {})
    .filter(([key]) => key.startsWith(lang + ':'))
    .map(([, v]) => v)
  return (
    values.find((v) => v.startsWith('failed')) ||
    ['review', 'queued', 'manual', 'done'].find((v) => values.includes(v)) ||
    ''
  )
}

export function stable(value: unknown) {
  return JSON.stringify(value, (_, v) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(
          Object.keys(v)
            .sort()
            .map((k) => [k, v[k]]),
        )
      : v,
  )
}
function field(e: Entry, key: string) {
  const [lang, path] = key.split(':')
  const [id, part] = path.split('.')
  const l = e.draft.languages[lang]
  if (part === 'doc' || part === 'caption') {
    const t = l.blocks[id]
    if (t)
      return {
        value: t[part],
        set: (v: unknown) => {
          if (v === undefined) Reflect.deleteProperty(t, part)
          else Object.assign(t, { [part]: v })
        },
      }
  }
  if (['title', 'summary', 'description', 'seo'].includes(path)) {
    return {
      value: l[path as keyof Language],
      set: (v: unknown) => Object.assign(l, { [path]: v }),
    }
  }
}

// Every completed job advances exactly one revision. Reject other writers, including
// changes to notes, publication, layout or a second user's manual translation.
export function mergeTranslations(base: Entry, local: Entry, remote: Entry) {
  const expected: Entry = JSON.parse(JSON.stringify(base))
  const changes: string[] = []
  for (const [key, state] of Object.entries(remote.status || {})) {
    if (
      base.status[key] !== 'queued' ||
      !(state === 'done' || state.startsWith('failed'))
    )
      continue
    const to = field(expected, key),
      from = field(remote, key)
    if (!to || !from) return false
    if (state === 'done') {
      to.set(from.value)
      expected.verified = false
    }
    expected.status[key] = state
    changes.push(key)
  }
  expected.version += changes.length
  expected.updatedAt = remote.updatedAt
  if (!changes.length || stable(expected) !== stable(remote)) return false
  for (const key of changes) {
    const target = field(local, key)
    if (target && stable(target.value) === stable(field(base, key)?.value))
      target.set(field(remote, key)?.value)
  }
  Object.assign(local, {
    status: remote.status,
    updatedAt: remote.updatedAt,
    verified: remote.verified,
    version: remote.version,
  })
  return true
}
