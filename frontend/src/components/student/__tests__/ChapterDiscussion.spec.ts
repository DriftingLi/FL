// #858 页面级契约：章节讨论回复区与帖子详情功能对齐（点赞 / 举报 / ⋯），但保持紧凑密度。
//
// seam 同 ForumReplyRedesign.spec：mount 组件 + 只 mock 网络层。
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { epLite } from '@/test/element-lite'

// markstream 的 CSS 导入在 vitest 下无意义，替身掉
vi.mock('markstream-vue/index.css', () => ({}))

vi.mock('@/api/request', () => ({
  unwrappedRequest: { get: vi.fn(), post: vi.fn(), delete: vi.fn(), put: vi.fn() }
}))

vi.mock('@/api/forum', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/forum')>()
  return {
    ...actual,
    forumApi: {
      listTopics: vi.fn(),
      getTopic: vi.fn(),
      likeReply: vi.fn(),
      unlikeReply: vi.fn(),
      replyTopic: vi.fn(),
      deleteReply: vi.fn(),
      deleteTopic: vi.fn(),
      reportReply: vi.fn(),
      reportTopic: vi.fn()
    }
  }
})

vi.mock('@/stores/auth', () => ({
  useAuthStore: () => ({ userInfo: { user_id: 1, username: '我' } })
}))

// 章节讨论新增了「查看全部」跳详情（截断提示的去向）
vi.mock('vue-router', () => ({
  useRouter: () => ({ push: vi.fn() })
}))

import { forumApi, type ForumReplyItem } from '@/api/forum'
import UiMoreMenu from '@/components/ui/UiMoreMenu.vue'
import ForumReplyCard from '../ForumReplyCard.vue'
import ChapterDiscussion from '../ChapterDiscussion.vue'

const listTopics = vi.mocked(forumApi.listTopics)
const getTopic = vi.mocked(forumApi.getTopic)
const likeReply = vi.mocked(forumApi.likeReply)

function reply(id: number, over: Partial<ForumReplyItem> = {}): ForumReplyItem {
  return {
    id,
    topic_id: 1,
    parent_name: '',
    content: `回复${id}`,
    content_format: 'text',
    ip_province: '',
    ip_city: '',
    images: [],
    mentions: [],
    created_at: '2026-08-02T10:00:00+08:00',
    author: { user_id: 2, username: `答主${id}`, avatar_url: '' },
    can_delete: false,
    likes_count: 0,
    liked_by_me: false,
    is_accepted: false,
    ...over
  }
}

/** 挂载并展开第一个章节帖（章节讨论是「列表 → 点击展开详情」两级加载） */
async function mountExpanded(replies: ForumReplyItem[], topicOver: Record<string, unknown> = {}) {
  const topicStub = {
    id: 1,
    chapter_id: 1,
    category: 'discussion',
    title: '章节讨论帖',
    content: '内容',
    view_count: 0,
    reply_count: replies.length,
    created_at: '2026-08-01T10:00:00+08:00',
    author: { user_id: 1, username: '楼主', avatar_url: '' },
    ...topicOver
  }
  listTopics.mockResolvedValue({
    topics: [topicStub],
    total: 1
  } as never)
  getTopic.mockResolvedValue({
    topic: topicStub,
    replies,
    page: 1,
    pages: 1,
    total: replies.length
  } as never)

  const wrapper = mount(ChapterDiscussion, {
    props: { chapterId: 1 },
    global: {
      plugins: [epLite()],
      stubs: { ForumImageGallery: true, ForumPostForm: true, ForumComposer: true }
    }
  })
  await flushPromises()
  // 展开第一个帖子（列表项是可点击容器）
  await wrapper.findAll('.cursor-pointer')[0].trigger('click')
  await flushPromises()
  await new Promise((r) => setTimeout(r, 0))
  await flushPromises()
  return wrapper
}

function moreItemsOfReply(wrapper: ReturnType<typeof mount>, index = 0) {
  const item = wrapper.findAll('.reply-item')[index]
  return (item.findComponent(UiMoreMenu).props('items') ?? []) as Array<{ key: string; label: string }>
}

describe('章节讨论正文按声明格式渲染（#878 / ADR-0044）', () => {
  beforeEach(() => vi.clearAllMocks())

  /** 展开第一个章节帖，正文与格式可指定 */
  async function mountWithContent(content: string, format?: string) {
    const baseTopic = {
      id: 1,
      chapter_id: 1,
      category: 'discussion',
      title: '章节讨论帖',
      content,
      view_count: 0,
      reply_count: 0,
      created_at: '2026-08-01T10:00:00+08:00',
      author: { user_id: 1, username: '楼主', avatar_url: '' }
    };
    const withFormat = format === undefined ? baseTopic : { ...baseTopic, content_format: format };
    listTopics.mockResolvedValue({ topics: [withFormat], total: 1 } as never);
    getTopic.mockResolvedValue({
      topic: withFormat,
      replies: [],
      page: 1,
      pages: 1,
      total: 0
    } as never);

    const wrapper = mount(ChapterDiscussion, {
      props: { chapterId: 1 },
      global: {
        plugins: [epLite()],
        stubs: { ForumImageGallery: true, ForumPostForm: true, ForumComposer: true }
      }
    });
    await flushPromises();
    await wrapper.findAll('.cursor-pointer')[0].trigger('click')
    await flushPromises();
    await new Promise((r) => setTimeout(r, 0));
    await flushPromises();
    return wrapper;
  }

  it('markdown 帖渲染出结构，纯文本帖原样显示（与详情页同口径）', async () => {
    const md = await mountWithContent('## 排查步骤', 'markdown')
    expect(md.html()).toMatch(/<h2/i)

    const txt = await mountWithContent('## 排查步骤', 'text')
    expect(txt.html()).not.toMatch(/<h2/i)
    expect(txt.text()).toContain('## 排查步骤')
  })
})

describe('章节讨论回复区对齐（#858）', () => {
  beforeEach(() => vi.clearAllMocks())

  it('复用共享回复卡并保持紧凑密度', async () => {
    const wrapper = await mountExpanded([reply(1)])
    const cards = wrapper.findAllComponents(ForumReplyCard)
    expect(cards.length).toBe(1)
    expect(cards[0].props('density')).toBe('compact')
    // 紧凑档头像 26px（详情页是 38px）
    expect(wrapper.find('.reply-item .el-avatar').attributes('style')).toContain('26px')
  })

  it('回复可点赞（调 likeReply）', async () => {
    likeReply.mockResolvedValue({ likes_count: 1, liked: true } as never)
    const wrapper = await mountExpanded([reply(1)])
    const likeBtn = wrapper.find('.reply-item .reply-actions button:last-child')
    await likeBtn.trigger('click')
    await flushPromises()
    expect(likeReply).toHaveBeenCalledWith(1)
  })

  it('他人的回复：⋯ 里出现「举报」', async () => {
    const wrapper = await mountExpanded([reply(1)])
    const keys = moreItemsOfReply(wrapper, 0).map((i) => i.key)
    expect(keys).toContain('report')
  })

  it('自己的回复：⋯ 里不出现「举报」，按权限出现「删除」', async () => {
    const wrapper = await mountExpanded([
      reply(1, { author: { user_id: 1, username: '我', avatar_url: '' }, can_delete: true })
    ])
    const keys = moreItemsOfReply(wrapper, 0).map((i) => i.key)
    expect(keys).not.toContain('report')
    expect(keys).toContain('delete')
  })

  it('章节讨论无采纳概念：不渲染采纳入口', async () => {
    // 当前用户是楼主（topic.author.user_id = 1 且 authStore.user_id = 1），
    // 但章节帖不是问答帖 —— 采纳入口不该出现。
    const wrapper = await mountExpanded([reply(1)])
    expect(wrapper.find('.reply-accept-row').exists()).toBe(false)
  })

  it('回复超过一页时给出可见的截断提示与去向（不静默丢弃）', async () => {
    listTopics.mockResolvedValue({
      topics: [
        {
          id: 1,
          chapter_id: 1,
          category: 'discussion',
          title: '章节讨论帖',
          content: '内容',
          view_count: 0,
          reply_count: 150,
          created_at: '2026-08-01T10:00:00+08:00',
          author: { user_id: 1, username: '楼主', avatar_url: '' }
        }
      ],
      total: 1
    } as never)
    getTopic.mockResolvedValue({
      topic: {
        id: 1,
        chapter_id: 1,
        category: 'discussion',
        title: '章节讨论帖',
        content: '内容',
        view_count: 0,
        reply_count: 150,
        created_at: '2026-08-01T10:00:00+08:00',
        author: { user_id: 1, username: '楼主', avatar_url: '' }
      },
      replies: [reply(1)],
      page: 1,
      pages: 2,
      total: 150
    } as never)

    const wrapper = mount(ChapterDiscussion, {
      props: { chapterId: 1 },
      global: {
        plugins: [epLite()],
        stubs: { ForumImageGallery: true, ForumPostForm: true, ForumComposer: true }
      }
    })
    await flushPromises()
    await wrapper.findAll('.cursor-pointer')[0].trigger('click')
    await flushPromises()
    await new Promise((r) => setTimeout(r, 0))
    await flushPromises()

    // spec #1201 场景 4：尾部不是「只能跳详情页」——同一面板里就能翻完，
    // 且判据是服务端的 pages/total（pages=2 / total=150），不是本批满不满。
    const more = wrapper.findAll('button').find((b) => b.text().includes('加载更多回复'))
    expect(more, '超过一页却没有翻页入口').toBeTruthy()
    expect(more!.text()).toContain('剩余 149 条')
    expect(getTopic).toHaveBeenLastCalledWith(1, undefined, undefined, 1, 20)

    await more!.trigger('click')
    await flushPromises()
    expect(getTopic).toHaveBeenLastCalledWith(1, undefined, undefined, 2, 20)
    expect(wrapper.findAllComponents(ForumReplyCard).length).toBe(2)
  })

  it('楼中楼显示被回复人', async () => {
    const wrapper = await mountExpanded([
      reply(1, { parent_id: 9, parent_name: '上游', parent_avatar_url: '/static/uploads/avatar/p.png' })
    ])
    const parent = wrapper.find('.reply-parent')
    expect(parent.exists()).toBe(true)
    expect(parent.text()).toContain('上游')
  })
})

/**
 * 第十四波 B 票 10（ADR-0062 决策 10）实测缺陷的组件侧证据：
 * 「加载更多回复」飞行中点另一帖 ⇒ 上一帖的第 2 批不得落进新帖的面板，
 * 连「剩余 N 条」这类人读文案也不得被旧信封改写（旧写法把 pages/total 另抄了一份
 * 组件局部 ref —— 批次代数在 composable 里，那份镜像因此整体消失，total 只住一处）。
 */
describe('章节讨论：加载更多在飞时切帖（票 10 批次代数）', () => {
  beforeEach(() => vi.clearAllMocks())

  function topic(id: number, title: string) {
    return {
      id,
      chapter_id: 1,
      category: 'discussion',
      title,
      content: `${title}正文`,
      view_count: 0,
      reply_count: 0,
      created_at: '2026-08-01T10:00:00+08:00',
      author: { user_id: 2, username: '楼主', avatar_url: '' }
    }
  }

  /** 每批只给 3 条：append 档的 hasMore 只认服务端信封（票4），批小不影响「还有下一页」的判据。 */
  function batch(prefix: number, count: number) {
    return Array.from({ length: count }, (_, i) => reply(prefix + i))
  }

  it('旧帖的第 2 批不落地，「剩余 N 条」读的是新帖的信封', async () => {
    const a = topic(1, '甲帖')
    const b = topic(2, '乙帖')
    listTopics.mockResolvedValue({ topics: [a, b], total: 2 } as never)

    let releaseStale!: (res: unknown) => void
    const stale = new Promise<unknown>(resolve => { releaseStale = resolve })
    getTopic.mockImplementation((async (id: number, _a2?: unknown, _b2?: unknown, page = 1) => {
      if (id === 1 && page === 2) return stale
      if (id === 1) return { topic: a, replies: batch(1, 3), page: 1, pages: 8, total: 150 }
      return { topic: b, replies: batch(101, 3), page: 1, pages: 3, total: 60 }
    }) as never)

    const wrapper = mount(ChapterDiscussion, {
      props: { chapterId: 1 },
      global: {
        plugins: [epLite()],
        stubs: { ForumImageGallery: true, ForumPostForm: true, ForumComposer: true }
      }
    })
    await flushPromises()

    // 帖头才是可点的那一行（展开后回复卡也带 .cursor-pointer，故按 h4 认帖头）
    const topicHeaders = () => wrapper.findAll('.cursor-pointer').filter(el => el.find('h4').exists())
    expect(topicHeaders()).toHaveLength(2)

    // 展开甲帖 → 点「加载更多」（第 2 批起飞后挂住）：甲帖的信封是 total 150
    await topicHeaders()[0].trigger('click')
    await flushPromises()
    const more = wrapper.findAll('button').find(b => b.text().includes('加载更多回复'))
    expect(more, '甲帖 150 条却没有翻页入口').toBeTruthy()
    expect(more!.text()).toContain('剩余 147 条')
    void more!.trigger('click')
    await new Promise(r => setTimeout(r, 0))

    // 飞行中点乙帖：面板整体换成乙帖的窗口（total 60，已累积 3 条）
    await topicHeaders()[1].trigger('click')
    await flushPromises()
    await new Promise(r => setTimeout(r, 0))
    await flushPromises()

    releaseStale({ topic: a, replies: batch(4, 3), page: 2, pages: 8, total: 150 })
    await flushPromises()
    await new Promise(r => setTimeout(r, 0))
    await flushPromises()

    // 只有乙帖的第 1 批（回复101-103）；甲帖第 2 批（回复4-6）被整体丢弃
    const cards = wrapper.findAllComponents(ForumReplyCard)
    expect(cards).toHaveLength(3)
    expect(cards[0].text()).toContain('回复101')
    expect(wrapper.text()).not.toContain('回复5')
    expect(wrapper.text()).not.toContain('回复6')
    // 「剩余 N 条」= 乙帖的 60 - 3，不是甲帖信封给的 150 - 3
    const bMore = wrapper.findAll('button').find(b => b.text().includes('加载更多回复'))
    expect(bMore, '乙帖还有下一页却没有翻页入口').toBeTruthy()
    expect(bMore!.text()).toContain('剩余 57 条')
    expect(bMore!.text()).not.toContain('147')
  })
})

describe('章节讨论的属地（#889 / ADR-0045）', () => {
  beforeEach(() => vi.clearAllMocks())

  it('帖子头与回复署名行都显示属地（与详情页同口径）', async () => {
    const wrapper = await mountExpanded(
      [reply(1, { ip_province: '江苏省', ip_city: '南京市' })],
      { ip_province: '广东省', ip_city: '深圳市' }
    )

    // 帖子头：作者名 · 时间 · 属地
    const header = wrapper.find('.chapter-topic-time')
    expect(header.exists()).toBe(true)
    expect(header.text()).toContain('· 深圳市')

    // 回复署名行：与详情页共用同一张卡
    const region = wrapper.find('.reply-region')
    expect(region.exists()).toBe(true)
    expect(region.text()).toBe('· 南京市')
  })

  it('无属地：帖子头那一段整段不渲染（连分隔符也没有）', async () => {
    const wrapper = await mountExpanded([reply(1)])
    expect(wrapper.find('.chapter-topic-time').text()).not.toContain('·')
    expect(wrapper.find('.reply-region').exists()).toBe(false)
  })
})
