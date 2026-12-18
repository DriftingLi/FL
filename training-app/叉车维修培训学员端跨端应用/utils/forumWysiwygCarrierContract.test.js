/**
 * 发帖载体契约（#2641 立， #3309 改到统一输入组件）：发帖与编辑同一排五个中文键，
 * 新建不再挂 WYSIWYG；WYSIWYG 组件/工具条只继续服务回复浮层的 entry 形态。
 *
 * 全部是**源码接线锁**（.uvue / .uts 不可 jest import，沿用仓内同款缝）；它不构成 ③ 门证据，
 * 只守「实现面不回潮」——真判据是票面 AC 与真机（#2644）。
 */
const fs = require('fs')
const path = require('path')
const { readText } = require('./utsHarness')

const ROOT = path.join(__dirname, '..')
const read = (rel) => readText(path.join(ROOT, rel))

const PAGE_REL = 'pages/forum/forum-create.uvue'
const FORM_REL = 'pages/forum/composables/useForumCreateForm.uts'
const WYSIWYG_REL = 'components/forum-wysiwyg-input.uvue'

const page = read(PAGE_REL)
const form = read(FORM_REL)
const wysiwyg = read(WYSIWYG_REL)

describe('AC① 新发帖：一律 markdown 落库，输入形态只剩一种', () => {
  it('新建载荷末位恒为 FORMAT_MARKDOWN（content 是编辑器序列化产物）', () => {
    expect(form).toMatch(
      /await createForumTopicApi\(title\.value\.trim\(\), content\.value\.trim\(\), images\.value, selectedCategory\.value, FORMAT_MARKDOWN\)/
    )
    expect(form).not.toContain('authorFormat')
  })

  it('作者格式偏好彻底退出：页面与表单域都不再碰已退役的记忆位', () => {
    // #2643 起模块本体已删 ⇒ 钉「模块路径 + 存储键」这两个回不来的名字，而不是
    // readAuthorFormat / writeAuthorFormat 这类已不存在的函数名（钉死名字会随删除变成空断言）。
    for (const src of [page, form]) {
      expect(src).not.toContain('forumFormatPreference')
      expect(src).not.toContain('forum_author_content_format')
    }
    // 模块本体与它的存储键一起下线（#2643）：谁把记忆位加回来，这条先红
    expect(fs.existsSync(path.join(ROOT, 'utils', 'forumFormatPreference.uts'))).toBe(false)
    // #3312：档位死胶囊连同 prop 一并删除（两个调用点不再传 show-format-switch）
    expect(page).not.toContain('show-format-switch')
    expect(page).not.toContain('showFormatSwitch')
  })

  it('#3309 能力端新建不再挂 WYSIWYG；与编辑态同一个 ForumMarkdownInput，只经 update:content 收结果', () => {
    expect(page).not.toContain('ForumWysiwygInput')
    expect(page).not.toContain('ForumWysiwygToolbar')
    expect(page).not.toContain('useRichEditor')
    expect(page).toContain('<ForumMarkdownInput :content="content"')
    expect(page).toContain('@update:content="onContentChange"')
    expect(page).toContain('@add-image="onAddImage"')
    expect(page).toContain('@remove-image="onRemoveImage"')
    expect(page).toContain('@preview-image="onPreviewImage"')
    // 只有一个发帖/编辑输入实例（资源投稿分支另算），没有条件分支留第二种形态
    const card = page.slice(page.indexOf('class="post-card"'), page.indexOf('class="post-submit"'))
    expect(card.match(/<ForumMarkdownInput/g)).toHaveLength(1)
    expect(card).not.toContain('ForumWysiwygInput')
  })
})

describe('AC② 编辑旧帖：按原格式回填，PUT 不带 content_format', () => {
  it('回填读详情 DTO 的 content_format，编辑态仍走旧组件（无 markdown→delta 反向解析）', () => {
    expect(form).toContain('editFormat.value = data.content_format')
    expect(form).toMatch(/return isEdit\.value \? editFormat\.value : FORMAT_MARKDOWN/)
    expect(page).toContain(':format="effectiveFormat"')
  })

  it('PUT 载荷不带 content_format（编辑不变式）', () => {
    expect(form).toMatch(
      /await updateForumTopicApi\(editTopicId\.value, title\.value\.trim\(\), content\.value\.trim\(\), images\.value, selectedCategory\.value\)/
    )
    expect(form).not.toMatch(/updateForumTopicApi\([^)]*content_format/)
  })
})

describe('AC③ 空正文禁用 + 回复浮层保真提示仍在（#3309：发帖改为普通 Markdown 输入，无序列化降级项）', () => {
  it('保真提示由组件提示带渲染，页面不再单独渲染一行', () => {
    // #2689：保真 / 粘贴 / 属地 / 边界合并成一条提示带，页面级 .fidelity-notice 已退场
    expect(page).not.toContain('class="fidelity-notice"')
    expect(page).not.toContain(':show-fidelity-notice="false"')
    expect(wysiwyg).toContain('noticeBand')
    expect(wysiwyg).toContain('richFidelityNotice(issues.value)')
  })

  it('输入区在提交按钮之前（同一张卡内，正文下方）', () => {
    const card = page.slice(page.indexOf('class="post-card"'))
    const input = card.indexOf('<ForumMarkdownInput')
    const button = card.indexOf('class="submit-btn"')
    expect(input).toBeGreaterThan(-1)
    expect(button).toBeGreaterThan(input)
  })

  it('序列化结果空 / 纯空白 ⇒ 提交按钮禁用', () => {
    expect(form).toMatch(/if \(content\.value\.trim\(\)\.length == 0\) return false/)
    expect(page).toContain(':class="{ disabled: !canSubmit }"')
  })

  it('发帖表单域不再持 WYSIWYG 的序列化 issues / 工具态转发（回复浮层仍用组件内保真提示）', () => {
    expect(form).not.toContain('richIssues')
    expect(form).not.toContain('richFidelityNotice')
    expect(form).not.toContain('wysiwygRef')
    expect(wysiwyg).toContain('richFidelityNotice(issues.value)')
  })
})

describe('AC⑤ 平台分支只保留在回复浮层（#3309 发帖/编辑所有端同一条路径）', () => {
  it('发帖页与表单域不再有 editor 平台 #ifdef/#ifndef；回复浮层仍编译期摘掉 WYSIWYG', () => {
    expect(page).not.toContain('#ifndef')
    // 页面仍保留样式的 MP-WEIXIN 适老化 calc 覆盖层（不是输入形态分端）；不得再有 MP-ALIPAY/BAIDU/TOUTIAO 分支。
    expect(page).not.toContain('MP-ALIPAY')
    expect(page).not.toContain('<!-- #ifndef')
    expect(form).not.toContain('#ifdef')
    expect(form).not.toContain('#endif')
    expect(page).toContain('v-else-if="!isResourceMode" class="post-card"')
    const reply = read('pages/forum/components/forum-reply-panel.uvue')
    expect(reply).toContain('#ifndef MP-ALIPAY || MP-BAIDU || MP-TOUTIAO')
  })

  it('发帖表单域不再持 richEditorSupported / useRichEditor 判定', () => {
    expect(form).not.toContain('richEditorSupported')
    expect(form).not.toContain('useRichEditor')
  })
})

describe('页面壳层零自持状态（T2 #2640 第 8 条验收）', () => {
  it('页面不 import ref / computed，也不自持响应式状态', () => {
    expect(page).not.toMatch(/import \{[^}]*\bref\b[^}]*\} from 'vue'/)
    expect(page).not.toMatch(/import \{[^}]*\bcomputed\b[^}]*\} from 'vue'/)
    expect(page).not.toMatch(/\bref</)
    expect(page).not.toMatch(/\bcomputed</)
    expect(page).not.toMatch(/\breactive\(/)
  })

  it('表单域全部经 composable 的显式结果类型消费', () => {
    expect(page).toContain('const form = useForumCreateForm()')
    expect(form).toContain('export type UseForumCreateFormResult')
    expect(form).toContain('export function useForumCreateForm() : UseForumCreateFormResult')
  })
})