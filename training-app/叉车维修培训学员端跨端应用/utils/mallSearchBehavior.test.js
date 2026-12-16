/**
 * 商城页内搜索 · 行为级测试（#3285）
 *
 * 票面判据全部要「真执行」：输入即搜、防抖、请求序号防竞态、空词/取消退搜索态、
 * 搜索不受当前积分档 / 图书 category 过滤、失败态可重试、兑换后结果刷新。
 * 纯源码断言证明不了这些时序（#1273 先例），所以用 utils/utsHarness.js 把
 * useMall.uts / api/points.uts / api/course.uts 去掉类型后真跑，依赖由用例注入。
 *
 * 两路 API 各带一条小型契约：搜索动词的 query 只有 keyword，不带货架筛选参数 ——
 * 「搜索覆盖全部在售商品」这件事最终落在请求形状上。
 */
const path = require('path')
const { loadUts } = require('./utsHarness')

const MALL_UTS = path.join(__dirname, '..', 'pages', 'mall', 'composables', 'useMall.uts')
const POINTS_UTS = path.join(__dirname, '..', 'api', 'points.uts')
const COURSE_UTS = path.join(__dirname, '..', 'api', 'course.uts')

/** 最小 ref：composable 只用到 .value 读写 */
function miniRef(initial) {
  return { value: initial }
}

/** 冲掉 .then/.catch 的微任务（一发请求回来要跨多层） */
async function flush(times = 8) {
  for (let i = 0; i < times; i++) await Promise.resolve()
}

/** 推进防抖计时器并冲掉随后产生的微任务 */
async function advance(ms) {
  await jest.advanceTimersByTimeAsync(ms)
  await flush()
}

function deferred() {
  let resolve
  let reject
  const promise = new Promise((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

function courseItem(id, title) {
  return {
    course_id: id,
    title: title,
    description: '',
    cover_url: '',
    duration: 0,
    chapter_count: 0,
    specialty_id: 0,
    level_id: 0,
    points_price: null,
    is_hot: false,
  }
}

function shopItem(sku, title) {
  return { sku: sku, title: title, price: 100, stock: 1, owned: false, image_url: null, description: null }
}

function baseBindings(overrides = {}) {
  const calls = { courses: [], shop: [], baseShop: 0, filtered: [], balance: 0, credential: 0, redeem: [] }
  const bindings = {
    ref: miniRef,
    getCourseListApi: (...args) => {
      calls.courses.push(args)
      return Promise.resolve({ items: [], total: 0, hasMore: false })
    },
    getCurrentCredentialApi: () => {
      calls.credential += 1
      return Promise.resolve({ id: 7 })
    },
    getPointsBalanceApi: () => {
      calls.balance += 1
      return Promise.resolve({ balance: 1000 })
    },
    getShopItemsApi: () => {
      calls.baseShop += 1
      return Promise.resolve({ items: [] })
    },
    getShopItemsFilteredApi: (...args) => {
      calls.filtered.push(args)
      return Promise.resolve({ items: [] })
    },
    getShopItemsByKeywordApi: (...args) => {
      calls.shop.push(args)
      return Promise.resolve({ items: [] })
    },
    redeemShopItemApi: (sku) => {
      calls.redeem.push(sku)
      return Promise.resolve({ balance: 999 })
    },
    errMsg: (e, fallback) => fallback,
    AI_PRO_SKU: 'ai_pro',
    uni: {
      navigateTo: () => {},
      switchTab: () => {},
      showToast: () => {},
      showModal: () => {},
    },
    ...overrides,
  }
  return { bindings, calls }
}

function loadMall(overrides = {}) {
  const { bindings, calls } = baseBindings(overrides)
  const mod = loadUts(MALL_UTS, bindings)
  return { mall: mod.useMall(), calls, mod }
}

beforeEach(() => {
  jest.useFakeTimers()
})

afterEach(() => {
  jest.useRealTimers()
})

describe('打开搜索态', () => {
  test('openSearch 清空关键词与结果，且不发任何请求（空态提示由页面给）', async () => {
    const { mall, calls } = loadMall()
    mall.openSearch()
    expect(mall.searchActive.value).toBe(true)
    expect(mall.searchKeyword.value).toBe('')
    expect(mall.searchLoading.value).toBe(false)
    expect(mall.searchError.value).toBe(false)
    expect(mall.searchCourses.value).toEqual([])
    expect(mall.searchItems.value).toEqual([])
    await advance(400)
    expect(calls.courses).toHaveLength(0)
    expect(calls.shop).toHaveLength(0)
    expect(calls.baseShop).toBe(0)
    expect(calls.filtered).toHaveLength(0)
  })
})

describe('输入即搜 + 防抖 + 两路结果落位', () => {
  test('299ms 不发，300ms 后两路各发一次，关键词去首尾空白', async () => {
    const { mall, calls } = loadMall()
    mall.openSearch()
    mall.onSearchInput(' 叉车 ')
    await advance(299)
    expect(calls.courses).toHaveLength(0)
    expect(calls.shop).toHaveLength(0)
    await advance(1)
    expect(calls.courses).toHaveLength(1)
    expect(calls.shop).toHaveLength(1)
    expect(calls.courses[0]).toEqual([1, 12, 0, 0, 0, '', '', '叉车'])
    expect(calls.shop[0]).toEqual(['叉车'])
    expect(mall.searchKeyword.value).toBe(' 叉车 ')
  })

  test('连续输入只发最后一次（计时器重置）', async () => {
    const { mall, calls } = loadMall()
    mall.openSearch()
    mall.onSearchInput('叉')
    await advance(200)
    mall.onSearchInput('叉车')
    await advance(200)
    expect(calls.courses).toHaveLength(0)
    await advance(100)
    expect(calls.courses).toHaveLength(1)
    expect(calls.shop).toHaveLength(1)
    expect(calls.courses[0][7]).toBe('叉车')
    expect(calls.shop[0][0]).toBe('叉车')
  })

  test('submitSearch 立即发，不等防抖；随后计时器到点不重复发', async () => {
    const { mall, calls } = loadMall()
    mall.openSearch()
    mall.onSearchInput('油')
    mall.submitSearch()
    await flush()
    expect(calls.courses).toHaveLength(1)
    expect(calls.shop).toHaveLength(1)
    await advance(400)
    expect(calls.courses).toHaveLength(1)
    expect(calls.shop).toHaveLength(1)
  })

  test('两路结果分别落到 searchCourses / searchItems，loading 收尾', async () => {
    const { mall } = loadMall({
      getCourseListApi: () => Promise.resolve({ items: [courseItem(1, '叉车保养')], total: 1 }),
      getShopItemsByKeywordApi: () => Promise.resolve({ items: [shopItem('s1', '机油滤芯')] }),
    })
    mall.openSearch()
    mall.onSearchInput('叉车')
    await advance(300)
    expect(mall.searchLoading.value).toBe(false)
    expect(mall.searchError.value).toBe(false)
    expect(mall.searchCourses.value.map((it) => it.title)).toEqual(['叉车保养'])
    expect(mall.searchItems.value.map((it) => it.title)).toEqual(['机油滤芯'])
  })
})

describe('搜索不受当前货架筛选影响', () => {
  test('积分档=3、分区=图书系列时，搜索请求仍不带分数/分类/证件，且不动货架', async () => {
    const { mall, calls } = loadMall()
    mall.activeCategory.value = 2
    mall.activeRangeIdx.value = 3
    mall.openSearch()
    mall.onSearchInput('油')
    await advance(300)
    expect(calls.shop).toEqual([['油']])
    expect(calls.courses).toHaveLength(1)
    expect(calls.courses[0][4]).toBe(0)
    expect(calls.filtered).toHaveLength(0)
    expect(calls.baseShop).toBe(0)
    expect(calls.balance).toBe(0)
    expect(calls.credential).toBe(0)
    mall.cancelSearch()
    expect(mall.activeCategory.value).toBe(2)
    expect(mall.activeRangeIdx.value).toBe(3)
    expect(calls.filtered).toHaveLength(0)
    expect(calls.baseShop).toBe(0)
  })
})

describe('请求序号防竞态', () => {
  test('旧词的响应晚到不覆盖新词结果', async () => {
    const coursePending = []
    const shopPending = []
    const { mall } = loadMall({
      getCourseListApi: (...args) => {
        const d = deferred()
        coursePending.push({ args, d })
        return d.promise
      },
      getShopItemsByKeywordApi: (...args) => {
        const d = deferred()
        shopPending.push({ args, d })
        return d.promise
      },
    })
    mall.openSearch()
    mall.onSearchInput('旧')
    await advance(300)
    mall.onSearchInput('新')
    await advance(300)
    expect(coursePending).toHaveLength(2)
    expect(shopPending).toHaveLength(2)

    coursePending[0].d.resolve({ items: [courseItem(1, '旧课程')], total: 1 })
    shopPending[0].d.resolve({ items: [shopItem('old', '旧商品')] })
    await flush()
    expect(mall.searchCourses.value).toEqual([])
    expect(mall.searchItems.value).toEqual([])
    expect(mall.searchLoading.value).toBe(true)

    coursePending[1].d.resolve({ items: [courseItem(2, '新课程')], total: 1 })
    shopPending[1].d.resolve({ items: [shopItem('new', '新商品')] })
    await flush()
    expect(mall.searchCourses.value.map((it) => it.title)).toEqual(['新课程'])
    expect(mall.searchItems.value.map((it) => it.title)).toEqual(['新商品'])
    expect(mall.searchLoading.value).toBe(false)
  })
})

describe('失败态可见 + 重试', () => {
  test('任一路失败置 searchError，两路都结束后 loading 收尾；retrySearch 重新发两路并恢复', async () => {
    let courseCalls = 0
    let shopCalls = 0
    const { mall } = loadMall({
      getCourseListApi: () => {
        courseCalls += 1
        if (courseCalls === 1) return Promise.reject(new Error('course down'))
        return Promise.resolve({ items: [courseItem(1, '恢复课程')], total: 1 })
      },
      getShopItemsByKeywordApi: () => {
        shopCalls += 1
        if (shopCalls === 1) return Promise.reject(new Error('shop down'))
        return Promise.resolve({ items: [shopItem('s1', '恢复商品')] })
      },
    })
    mall.openSearch()
    mall.onSearchInput('叉车')
    await advance(300)
    expect(courseCalls).toBe(1)
    expect(shopCalls).toBe(1)
    expect(mall.searchError.value).toBe(true)
    expect(mall.searchLoading.value).toBe(false)
    expect(mall.searchCourses.value).toEqual([])
    expect(mall.searchItems.value).toEqual([])

    mall.retrySearch()
    await flush()
    expect(courseCalls).toBe(2)
    expect(shopCalls).toBe(2)
    expect(mall.searchError.value).toBe(false)
    expect(mall.searchLoading.value).toBe(false)
    expect(mall.searchCourses.value.map((it) => it.title)).toEqual(['恢复课程'])
    expect(mall.searchItems.value.map((it) => it.title)).toEqual(['恢复商品'])
  })
})

describe('空词 / 取消退出搜索态', () => {
  test('输入清空即退出，清结果与加载态，不动当前分区/积分档', async () => {
    const { mall, calls } = loadMall()
    mall.activeCategory.value = 3
    mall.activeRangeIdx.value = 2
    mall.openSearch()
    mall.onSearchInput('叉车')
    await advance(300)
    expect(calls.courses).toHaveLength(1)
    mall.onSearchInput('   ')
    expect(mall.searchActive.value).toBe(false)
    expect(mall.searchKeyword.value).toBe('')
    expect(mall.searchCourses.value).toEqual([])
    expect(mall.searchItems.value).toEqual([])
    expect(mall.searchLoading.value).toBe(false)
    expect(mall.searchError.value).toBe(false)
    expect(mall.activeCategory.value).toBe(3)
    expect(mall.activeRangeIdx.value).toBe(2)
    expect(calls.baseShop).toBe(0)
    expect(calls.filtered).toHaveLength(0)
  })

  test('在途时取消：旧响应回来也不落结果、不复活搜索态', async () => {
    const coursePending = []
    const shopPending = []
    const { mall } = loadMall({
      getCourseListApi: () => {
        const d = deferred()
        coursePending.push(d)
        return d.promise
      },
      getShopItemsByKeywordApi: () => {
        const d = deferred()
        shopPending.push(d)
        return d.promise
      },
    })
    mall.openSearch()
    mall.onSearchInput('叉车')
    await advance(300)
    expect(mall.searchLoading.value).toBe(true)
    mall.cancelSearch()
    expect(mall.searchActive.value).toBe(false)
    coursePending[0].resolve({ items: [courseItem(1, '迟到的课程')], total: 1 })
    shopPending[0].resolve({ items: [shopItem('late', '迟到的商品')] })
    await flush()
    expect(mall.searchCourses.value).toEqual([])
    expect(mall.searchItems.value).toEqual([])
    expect(mall.searchActive.value).toBe(false)
    expect(mall.searchLoading.value).toBe(false)
  })

  test('取消后重新打开可正常再搜（状态复位，不是一次性）', async () => {
    const { mall, calls } = loadMall()
    mall.openSearch()
    mall.onSearchInput('旧')
    await advance(300)
    mall.cancelSearch()
    mall.openSearch()
    mall.onSearchInput('新')
    await advance(300)
    expect(calls.courses).toHaveLength(2)
    expect(calls.shop).toHaveLength(2)
    expect(calls.courses[1][7]).toBe('新')
    expect(calls.shop[1][0]).toBe('新')
  })
})

describe('页面卸载清理定时器', () => {
  test('disposeMall 后计时器到点不再发请求', async () => {
    const { mall, calls } = loadMall()
    mall.openSearch()
    mall.onSearchInput('叉车')
    mall.disposeMall()
    await advance(400)
    expect(calls.courses).toHaveLength(0)
    expect(calls.shop).toHaveLength(0)
  })
})

describe('搜索 API 的小型契约（请求形状）', () => {
  function loadPointsApi() {
    const calls = []
    const mod = loadUts(POINTS_UTS, {
      getMapped: (url, params, mapper) => {
        calls.push({ url, params, mapper })
        return Promise.resolve({ items: [] })
      },
      postMapped: () => Promise.resolve({}),
      getPaged: () => Promise.resolve({ items: [], total: 0 }),
      toNumber: (v) => (v == null ? 0 : Number(v)),
      toNumberOrNull: (v) => (v == null ? null : Number(v)),
      toStr: (v) => (v == null ? '' : String(v)),
      toBool: (v) => v === true,
    })
    return { mod, calls }
  }

  test('getShopItemsByKeywordApi 只下发 keyword，不下发 category / points_min / points_max', async () => {
    const { mod, calls } = loadPointsApi()
    await mod.getShopItemsByKeywordApi('叉车')
    expect(calls).toHaveLength(1)
    expect(calls[0].url).toBe('/points/shop/items')
    expect(calls[0].params).toEqual({ keyword: '叉车' })
    expect(typeof calls[0].mapper).toBe('function')
    await mod.getShopItemsByKeywordApi('')
    expect(calls[1].params.keyword).toBeUndefined()
  })

  test('getCourseListApi 第 8 参透传 keyword；不传 keyword 时请求形状不变', async () => {
    const calls = []
    const mod = loadUts(COURSE_UTS, {
      getMapped: (url, params, mapper) => {
        calls.push({ url, params, mapper })
        return Promise.resolve({ items: [], total: 0, hasMore: false })
      },
      post: () => Promise.resolve({}),
      postMapped: () => Promise.resolve({}),
      NOT_FOUND_MESSAGE_PREFIX: '',
      decodeList: () => [],
      decodePage: () => ({ items: [], total: 0, hasMore: false }),
      toNumber: (v) => (v == null ? 0 : Number(v)),
      toNumberOrNull: (v) => (v == null ? null : Number(v)),
      toBool: (v) => v === true,
      toStr: (v) => (v == null ? '' : String(v)),
      errMsg: (e, fallback) => fallback,
    })
    await mod.getCourseListApi(1, 12, 0, 0, 0, '', '', '叉车')
    expect(calls[0].url).toBe('/courses')
    expect(calls[0].params.keyword).toBe('叉车')
    expect(calls[0].params.credential_id).toBeUndefined()
    await mod.getCourseListApi()
    expect(calls[1].params.keyword).toBeUndefined()
    expect(calls[1].params.credential_id).toBeUndefined()
    expect(calls[1].params.page).toBe('1')
    expect(calls[1].params.page_size).toBe('12')
  })
})
