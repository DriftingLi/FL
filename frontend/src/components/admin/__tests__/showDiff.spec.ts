import { describe, expect, it } from 'vitest'
import { changed, diffText, tokenizeText } from '../showDiff'

describe('官网展示对比的纯函数', () => {
  it('词、数字、西里尔词和中文按可读单元对齐，拼接后仍是完整原文', () => {
    const before = '载重 2500kg，适用于仓库。Мощный погрузчик'
    const after = '载重 3000kg，适合仓储搬运。Надёжный погрузчик'
    const parts = diffText(before, after)
    expect(parts.filter(p => p.type !== 'added').map(p => p.text).join('')).toBe(before)
    expect(parts.filter(p => p.type !== 'removed').map(p => p.text).join('')).toBe(after)
    expect(parts.some(p => p.type === 'removed' && p.text.includes('2500'))).toBe(true)
    expect(parts.some(p => p.type === 'added' && p.text.includes('3000'))).toBe(true)
    expect(parts.some(p => p.type === 'removed' && p.text.includes('Мощный'))).toBe(true)
    expect(parts.some(p => p.type === 'added' && p.text.includes('Надёжный'))).toBe(true)
    expect(parts.some(p => p.type === 'same' && p.text.includes('погрузчик'))).toBe(true)
  })

  it('数字与单位不拆开，空白保留；相同文本不制造差异', () => {
    expect(tokenizeText('2500kg / 16.5t')).toEqual(['2500', 'kg', ' ', '/', ' ', '16', '.', '5', 't'])
    expect(diffText('相同文案', '相同文案')).toEqual([{ text: '相同文案', type: 'same' }])
    const onlyRemove = diffText('旧文案', '')
    expect(onlyRemove).toEqual([{ text: '旧文案', type: 'removed' }])
    expect(onlyRemove.map(p => p.text).join('')).toBe('旧文案')
    expect(diffText('', '新增')).toEqual([{ text: '新增', type: 'added' }])
  })

  it('字段比较对 null、数组和对象使用值语义，内容一致时只看变化为空', () => {
    expect(changed({ a: 1, b: ['x'] }, { a: 1, b: ['x'] })).toBe(false)
    expect(changed({ a: 1 }, { a: 2 })).toBe(true)
    expect(changed(null, { a: 1 })).toBe(true)
    expect(changed(17, '17')).toBe(true)
  })

  it('超长文本退化为整段删除加新增但绝不丢内容', () => {
    const before = '旧'.repeat(600)
    const after = '新'.repeat(600)
    const parts = diffText(before, after)
    expect(parts).toEqual([{ text: before, type: 'removed' }, { text: after, type: 'added' }])
    expect(parts.filter(p => p.type !== 'added').map(p => p.text).join('')).toBe(before)
    expect(parts.filter(p => p.type !== 'removed').map(p => p.text).join('')).toBe(after)
  })
})
