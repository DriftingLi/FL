import { describe, expect, it } from 'vitest'
import type { Entry } from '@/api/generated/portalshowcase'
import {
  normalizeDraft,
  mergeTranslations,
  languageState,
  stable,
} from '../showSync'

function draft() {
  return normalizeDraft({
    code: 'demo',
    version: 5,
    verified: true,
    notes: '',
    draft: { languages: {}, blocks: [{ id: 'a' }] },
    status: { 'en:title': 'queued', 'ru:a.doc': 'queued' },
  } as unknown as Entry)
}
function complete() {
  const r = draft()
  r.version = 7
  r.verified = false
  r.draft.languages.en.title = 'Excavator'
  r.draft.languages.ru.blocks.a.doc = {
    type: 'doc',
    content: [{ type: 'text', text: 'Модель' }],
  }
  r.status = { 'en:title': 'done', 'ru:a.doc': 'done' }
  return r
}
describe('官网内容并发编辑', () => {
  it('跨多个版本保留未保存的数量、国家、中文和人工译文', () => {
    const local = draft()
    Object.assign(local.draft, { country: 'RU', quantity: '3' })
    local.draft.languages.en.title = 'Manual title'
    local.draft.languages.zh.title = '新标题'
    expect(mergeTranslations(draft(), local, complete())).toBe(true)
    expect(local.draft).toMatchObject({
      country: 'RU',
      quantity: '3',
      languages: { en: { title: 'Manual title' }, zh: { title: '新标题' } },
    })
    expect(local.draft.languages.ru.blocks.a.doc).toEqual(
      complete().draft.languages.ru.blocks.a.doc,
    )
    expect(local.version).toBe(7)
  })
  it('同步译文不产生虚假的未保存状态', () => {
    const local = draft()
    expect(mergeTranslations(draft(), local, complete())).toBe(true)
    expect(stable(local)).toBe(stable(complete()))
  })
  it('删除区块不被旧译文复活', () => {
    const local = draft()
    delete local.draft.languages.ru.blocks.a
    local.draft.blocks = []
    expect(mergeTranslations(draft(), local, complete())).toBe(true)
    expect(local.draft.languages.ru.blocks.a).toBeUndefined()
  })
  it.each([
    { notes: '其他人编辑' },
    { version: 8 },
    { verified: true },
    { publishedAt: 'today' },
  ])('拒绝跨越其他操作 %j', (change) => {
    const local = draft()
    expect(
      mergeTranslations(draft(), local, Object.assign(complete(), change)),
    ).toBe(false)
    expect(local).toEqual(draft())
  })
  it('失败保留旧译文，语言状态按问题优先汇总', () => {
    const local = draft(),
      server = draft()
    server.version++
    server.status['en:title'] = 'failed_auth'
    expect(mergeTranslations(draft(), local, server)).toBe(true)
    expect(languageState(local, 'en')).toBe('failed_auth')
    expect(languageState(local, 'ru')).toBe('queued')
    expect(languageState(complete(), 'ru')).toBe('done')
  })
})
