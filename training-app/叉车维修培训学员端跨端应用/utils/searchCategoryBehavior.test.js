/**
 * #3286 · 全局搜索「培训分类」筛选 **行为级**测试
 *
 * ## 它在守什么
 * 票面验收 2 / 6 的两条行为，源码字面量锁（`searchContract.test.js`）答不了：
 *   ① 两个搜索出口真的把 `category_id` 放进 query —— 选具体分类才发、全部分类不发；
 *   ② 切换分类的重置与重搜/不重搜 —— 同项重复点、未搜索过、已搜索过三种分支。
 *
 * ## 缝
 * `utils/utsHarness.js` 的 `loadUts` 把 .uts 去类型后真跑：
 *   - `api/search.uts`：注入会真的调用 mapper 的 `getMapped` 替身，录下出口收到的 params；
 *   - `pages/search/composables/useSearchCategoryFilter.uts`：注入 `ref` 替身与字典 API 替身。
 * 渲染层（.uvue 模板）node 里跑不了 —— 分类选择器是否存在由 `searchContract.test.js` 的源码契约守。
 */
const path = require('path')

const { loadUts } = require('./utsHarness')
const { envelopeBindings } = require('./requestUtsHarness')

const API_DIR = path.join(__dirname, '..', 'api')
const HELPERS_UTS = path.join(API_DIR, 'helpers.uts')
const SEARCH_UTS = path.join(API_DIR, 'search.uts')
const COMPOSABLE = path.join(__dirname, '..', 'pages', 'search', 'composables', 'useSearchCategoryFilter.uts')

/** helpers 是零依赖纯函数真源（不手抄 toStr / toNumber —— 手抄正是漂移起点） */
const helpers = () => loadUts(HELPERS_UTS, {})

/** 装载 search.uts：getMapped 替身真的调用 mapper，并录下 { url, params } */
function loadSearchApi(raw) {
  const calls = []
  const h = helpers()
  const getMapped = (url, params, mapper) => {
    calls.push({ url, params })
    if (typeof mapper !== 'function') {
      throw new Error(`出口 ${url} 没有传 mapper 回调 —— 退回裸 get 了？`)
    }
    return Promise.resolve(mapper(raw))
  }
  const env = loadUts(path.join(API_DIR, 'envelope.uts'), envelopeBindings({
    getMapped,
    toNumber: h.toNumber,
  }))
  const mod = loadUts(SEARCH_UTS, {
    getMapped,
    decodePage: env.decodePage,
    toNumber: h.toNumber,
    toStr: h.toStr,
  })
  return { mod, calls }
}

const SEARCH_RAW = { keyword: 'kw', items: [], total: 0 }

/** 装载 composable：ref 最小替身（composable 只读写 .value） */
function loadFilter(getTrainingCategoriesApi) {
  return loadUts(COMPOSABLE, {
    ref: (v) => ({ value: v }),
    getTrainingCategoriesApi,
  })
}

describe('#3286 搜索出口透传 category_id', () => {
  it('全量搜索：选具体分类时带上 category_id（与 credential_id 并存）', async () => {
    const { mod, calls } = loadSearchApi(SEARCH_RAW)
    await mod.searchAllApi('kw', 7, 3)
    expect(calls).toHaveLength(1)
    expect(calls[0].url).toBe('/search')
    expect(calls[0].params).toEqual({ keyword: 'kw', credential_id: '7', category_id: '3' })
  })

  it('全量搜索：全部分类（0）不下发 category_id', async () => {
    const { mod, calls } = loadSearchApi(SEARCH_RAW)
    await mod.searchAllApi('kw', 0, 0)
    expect(calls[0].params).toEqual({ keyword: 'kw' })
    expect('category_id' in calls[0].params).toBe(false)
  })

  it('按类型搜索：选具体分类时带上 category_id', async () => {
    const { mod, calls } = loadSearchApi(SEARCH_RAW)
    await mod.searchByTypeApi('kw', 'chapter', 2, 5, 7, 3)
    expect(calls[0].params).toEqual({
      keyword: 'kw',
      type: 'chapter',
      page: '2',
      page_size: '5',
      credential_id: '7',
      category_id: '3',
    })
  })

  it('按类型搜索：全部分类（0）不下发 category_id', async () => {
    const { mod, calls } = loadSearchApi(SEARCH_RAW)
    await mod.searchByTypeApi('kw', 'chapter', 2, 5, 0, 0)
    expect(calls[0].params).toEqual({ keyword: 'kw', type: 'chapter', page: '2', page_size: '5' })
    expect('category_id' in calls[0].params).toBe(false)
  })
})

describe('#3286 分类选择器选项', () => {
  it('字典为空也恒有「全部分类」在首位', () => {
    const mod = loadFilter(() => Promise.resolve([]))
    expect(mod.buildCategoryOptions([])).toEqual([{ label: '全部分类', value: 0 }])
  })

  it('字典项按原序追加在「全部分类」之后（id 落到 value，name 落到 label）', () => {
    const mod = loadFilter(() => Promise.resolve([]))
    const options = mod.buildCategoryOptions([
      { id: 2, name: '特种作业' },
      { id: 5, name: '技能等级' },
    ])
    expect(options).toEqual([
      { label: '全部分类', value: 0 },
      { label: '特种作业', value: 2 },
      { label: '技能等级', value: 5 },
    ])
  })

  it('初始态：只有「全部分类」，选中 0', () => {
    const mod = loadFilter(() => Promise.resolve([]))
    const filter = mod.useSearchCategoryFilter()
    expect(filter.categoryOptions.value).toEqual([{ label: '全部分类', value: 0 }])
    expect(filter.selectedCategoryId.value).toBe(0)
  })

  it('字典加载成功：选项被替换且选中仍是「全部分类」', async () => {
    const mod = loadFilter(() => Promise.resolve([{ id: 2, name: '特种作业' }]))
    const filter = mod.useSearchCategoryFilter()
    await filter.loadCategories()
    expect(filter.categoryOptions.value).toEqual([
      { label: '全部分类', value: 0 },
      { label: '特种作业', value: 2 },
    ])
    expect(filter.selectedCategoryId.value).toBe(0)
  })

  it('字典取不到：reject 被吞掉，保留「全部分类」，不阻断搜索', async () => {
    const mod = loadFilter(() => Promise.reject(new Error('network')))
    const filter = mod.useSearchCategoryFilter()
    await expect(filter.loadCategories()).resolves.toBeUndefined()
    expect(filter.categoryOptions.value).toEqual([{ label: '全部分类', value: 0 }])
  })

  it('上次失败后下次进页会重试（失败不置 loaded）', async () => {
    let attempt = 0
    const mod = loadFilter(() => {
      attempt += 1
      return attempt === 1 ? Promise.reject(new Error('network')) : Promise.resolve([{ id: 2, name: '特种作业' }])
    })
    const filter = mod.useSearchCategoryFilter()
    await filter.loadCategories()
    expect(filter.categoryOptions.value).toHaveLength(1)
    await filter.loadCategories()
    expect(attempt).toBe(2)
    expect(filter.categoryOptions.value).toHaveLength(2)
  })

  it('成功加载一次后不再重复请求（静态字典）', async () => {
    let calls = 0
    const mod = loadFilter(() => {
      calls += 1
      return Promise.resolve([{ id: 2, name: '特种作业' }])
    })
    const filter = mod.useSearchCategoryFilter()
    await filter.loadCategories()
    await filter.loadCategories()
    expect(calls).toBe(1)
  })
})

describe('#3286 切换分类的重置与重搜判定', () => {
  it('同项重复点击：changed=false，即使已搜索过也不重搜', () => {
    const mod = loadFilter(() => Promise.resolve([]))
    expect(mod.planCategorySwitch(2, 2, true)).toEqual({
      changed: false,
      activeTypeIdx: 0,
      page: 1,
      shouldSearchAgain: false,
    })
  })

  it('未搜索过切到具体分类：重置类型/页码，只更新选择不发请求', () => {
    const mod = loadFilter(() => Promise.resolve([]))
    expect(mod.planCategorySwitch(0, 2, false)).toEqual({
      changed: true,
      activeTypeIdx: 0,
      page: 1,
      shouldSearchAgain: false,
    })
  })

  it('已搜索过切到具体分类：重置类型/页码并立即重搜', () => {
    const mod = loadFilter(() => Promise.resolve([]))
    expect(mod.planCategorySwitch(0, 2, true)).toEqual({
      changed: true,
      activeTypeIdx: 0,
      page: 1,
      shouldSearchAgain: true,
    })
  })

  it('从具体分类切回全部分类同样按「已搜索」重搜', () => {
    const mod = loadFilter(() => Promise.resolve([]))
    expect(mod.planCategorySwitch(2, 0, true)).toEqual({
      changed: true,
      activeTypeIdx: 0,
      page: 1,
      shouldSearchAgain: true,
    })
  })

  it('selectCategory 真的更新选中项；同项重复点击保持原值', () => {
    const mod = loadFilter(() => Promise.resolve([]))
    const filter = mod.useSearchCategoryFilter()
    const first = filter.selectCategory(2, false)
    expect(first.changed).toBe(true)
    expect(filter.selectedCategoryId.value).toBe(2)
    const again = filter.selectCategory(2, true)
    expect(again.changed).toBe(false)
    expect(filter.selectedCategoryId.value).toBe(2)
  })
})
