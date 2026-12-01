// authRedirect 单点表与回跳白名单单测
// TDD：先锁定「路径前缀 → 允许身份/子域名」与「角色 → 工作区」的既有语义，再收敛到单点函数。
import { describe, it, expect } from 'vitest'
import { isSafeRedirect, resolveWorkspaceForRole, findPathEntry, PATH_AUTH_ENTRIES } from '../authRedirect'
import { getTargetSubdomainForPath, type SubdomainType } from '../subdomain'

describe('PATH_AUTH_ENTRIES 单点表（路径前缀 → 允许身份）', () => {
  it('前缀按长度降序排列，保证最长前缀优先匹配', () => {
    const prefixes = PATH_AUTH_ENTRIES.map(e => e.prefix)
    const expectedDesc = [...prefixes].sort((a, b) => b.length - a.length)
    expect(prefixes).toEqual(expectedDesc)
  })

  it('包含所有工作区路径前缀', () => {
    expect(PATH_AUTH_ENTRIES.map(e => e.prefix)).toEqual([
      '/training/tutor',
      '/ai-assistant',
      '/valuation',
      '/training',
      '/recruit',
      '/admin'
    ])
  })

  it('身份规约与票约定稿一致', () => {
    const byPrefix = Object.fromEntries(PATH_AUTH_ENTRIES.map(e => [e.prefix, e.role]))
    expect(byPrefix).toEqual({
      '/recruit': 'recruiter',
      '/training/tutor': 'tutor',
      '/admin': 'admin',
      '/training': 'hrwai_user',
      '/valuation': 'hrwai_user',
      '/ai-assistant': 'hrwai_user'
    })
  })
})

describe('findPathEntry（首个/最长前缀匹配）', () => {
  it('/training/tutor 先于 /training 命中，返回 tutor 条目', () => {
    expect(findPathEntry('/training/tutor/courses')?.role).toBe('tutor')
  })

  it('/training 命中培训条目', () => {
    expect(findPathEntry('/training/courses')?.subdomain).toBe('training')
  })

  it('未命中返回 undefined', () => {
    expect(findPathEntry('/')).toBeUndefined()
    expect(findPathEntry('/foo')).toBeUndefined()
  })
})

describe('isSafeRedirect（同身份工作台内回跳白名单）', () => {
  // 矩阵：各角色 × 各候选目标路径。期望值来自「路径前缀 → 允许身份」表规约，
  // 与 Login.vue 运行时回跳白名单既有语义保持一致（hrwai_user 允许 /training|/valuation|/ai-assistant）。
  const cases: Array<[string | undefined, string, boolean]> = [
    // ===== admin：仅 /admin 前缀 =====
    ['admin', '/admin', true],
    ['admin', '/admin/dashboard', true],
    ['admin', '/training', false],
    ['admin', '/training/tutor', false],
    ['admin', '/valuation', false],
    ['admin', '/ai-assistant', false],
    ['admin', '/foo', false],
    // ===== tutor：仅 /training/tutor 前缀 =====
    ['tutor', '/training/tutor', true],
    ['tutor', '/training/tutor/courses', true],
    ['tutor', '/training', false],
    ['tutor', '/admin/dashboard', false],
    ['tutor', '/ai-assistant', false],
    // ===== hrwai_user：允许 /training / ai-assistant 前缀 =====
    ['hrwai_user', '/training', true],
    ['hrwai_user', '/training/courses', true],
    ['hrwai_user', '/ai-assistant', true],
    ['hrwai_user', '/ai-assistant/chat', true],
    ['hrwai_user', '/admin/dashboard', false],
    ['hrwai_user', '/recruit', false],
    ['hrwai_user', '/foo', false],
    // ===== recruiter：仅 /recruit 前缀 =====
    ['recruiter', '/recruit', true],
    ['recruiter', '/recruit/resumes', true],
    ['recruiter', '/training', false],
    ['recruiter', '/admin', false],
    // ===== 未知/空角色：一律不放行 =====
    ['manager', '/admin/dashboard', false],
    ['manager', '/training/courses', false],
    ['', '/training', false],
    [undefined, '/training', false]
  ]

  it.each(cases)('isSafeRedirect(%s, %s) === %s', (role, target, expected) => {
    expect(isSafeRedirect(role, target)).toBe(expected)
  })
})

describe('resolveWorkspaceForRole（角色 → 默认工作区单点）', () => {
  it('admin → /admin/dashboard', () => {
    expect(resolveWorkspaceForRole('admin')).toBe('/admin/dashboard')
  })

  it('tutor → /training/tutor', () => {
    expect(resolveWorkspaceForRole('tutor')).toBe('/training/tutor')
  })

  it('hrwai_user → /training', () => {
    expect(resolveWorkspaceForRole('hrwai_user')).toBe('/training')
  })

  it('recruiter → /recruit', () => {
    expect(resolveWorkspaceForRole('recruiter')).toBe('/recruit')
  })

  it('未知/空角色 → /', () => {
    expect(resolveWorkspaceForRole('manager')).toBe('/')
    expect(resolveWorkspaceForRole('')).toBe('/')
    expect(resolveWorkspaceForRole(undefined)).toBe('/')
  })
})

describe('getTargetSubdomainForPath（子域名归属，与旧行为一致）', () => {
  const cases: Array<[string, SubdomainType]> = [
    // 导师工作区：/training/tutor 必须在 /training 之前命中
    ['/training/tutor', 'tutor'],
    ['/training/tutor/courses', 'tutor'],
    // 学员培训
    ['/training', 'training'],
    ['/training/courses', 'training'],
    // 管理员后台
    ['/admin', 'admin'],
    ['/admin/dashboard', 'admin'],
    // 企业招聘
    ['/recruit', 'recruit'],
    ['/recruit/resumes', 'recruit'],
    // AI 助手归 training 子域名
    ['/ai-assistant', 'training'],
    ['/ai-assistant/chat', 'training'],
    // 其余在主域名
    ['/', 'main'],
    ['/foo', 'main'],
    ['/login', 'main'],
    ['/dashboard', 'main']
  ]

  it.each(cases)('getTargetSubdomainForPath(%s) === %s', (path, expected) => {
    expect(getTargetSubdomainForPath(path)).toBe(expected)
  })
})

// ===== questionBankReturn：题库页带回选分类（#2760 US-13）=====
//
// 判据是**形状白名单**而不是前缀放行：只认 /training/question-bank 且至多带一个
// 合法的 category_id。夹带别的参数一律整条拒（不裁剪），否则会让人以为参数生效了。
import { questionBankReturn } from '../authRedirect'

describe('questionBankReturn（登录后回题库并预选分类）', () => {
  it('接受裸路径与带合法 category_id 的形态', () => {
    expect(questionBankReturn('/training/question-bank')).toBe('/training/question-bank')
    expect(questionBankReturn('/training/question-bank?category_id=1')).toBe('/training/question-bank?category_id=1')
    expect(questionBankReturn('/training/question-bank?category_id=477')).toBe('/training/question-bank?category_id=477')
  })

  it('category_id 形态非法时整条拒（连裸路径那档也拒，因为串已脏）', () => {
    for (const bad of [
      '/training/question-bank?category_id=0',
      '/training/question-bank?category_id=-1',
      '/training/question-bank?category_id=abc',
      '/training/question-bank?category_id=1.5',
      '/training/question-bank?category_id='
    ]) {
      expect(questionBankReturn(bad), bad).toBeUndefined()
    }
  })

  it('夹带其它参数一律拒：不做「留下合法的那几个」的裁剪', () => {
    expect(questionBankReturn('/training/question-bank?category_id=1&next=https://evil.example.com')).toBeUndefined()
    expect(questionBankReturn('/training/question-bank?next=/admin')).toBeUndefined()
    expect(questionBankReturn('/training/question-bank?category_id=1&category_id=2')).toBeUndefined()
  })

  it('路径变形一律拒（防越权与开放重定向）', () => {
    for (const bad of [
      '/training/question-bank/',
      '/training/question-bank/../admin',
      '/training/question-bank#x',
      'https://evil.example.com/training/question-bank',
      '//evil.example.com/training/question-bank',
      '/training/question-bankx',
      '/training/course/1'
    ]) {
      expect(questionBankReturn(bad), bad).toBeUndefined()
    }
  })

  it('非字符串入参返回 undefined（route.query 可能是数组）', () => {
    expect(questionBankReturn(undefined)).toBeUndefined()
    expect(questionBankReturn(null)).toBeUndefined()
    expect(questionBankReturn(['/training/question-bank?category_id=1'])).toBeUndefined()
    expect(questionBankReturn(42)).toBeUndefined()
  })
})
