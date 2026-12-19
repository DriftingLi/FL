import { expect, it } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { reactive } from 'vue'
import { clean, emptyDraft, fromText, paste, plain } from '@/components/admin/portalProducts/rich'
import RichEditor from '@/components/admin/portalProducts/RichEditor.vue'
import RichDescription from '@/components/admin/portalProducts/RichDescription.vue'

it('保留历史段落、空行、软换行和加粗，清除不支持的标记', () => {
  const text = '第一段\n\n第二段'
  expect(plain(fromText(text))).toBe(text)
  const doc = clean({
    type: 'doc',
    content: [
      {
        type: 'paragraph',
        content: [
          { type: 'text', text: '动力', marks: [{ type: 'bold' }, { type: 'italic' }] },
          { type: 'hardBreak' },
          { type: 'text', text: '80V' },
        ],
      },
    ],
  })
  expect(plain(doc)).toBe('动力\n80V')
  const view = mount(RichDescription, { props: { doc } })
  expect(view.find('strong').text()).toBe('动力')
  expect(view.find('br').exists()).toBe(true)
  expect(view.find('em').exists()).toBe(false)
  view.unmount()
})

it('粘贴时移除外部内容和样式，转换标题和表格', () => {
  const html = paste(
    '<h1 style="color:red">参数</h1><script>alert(1)</script><img src="x"><p onclick="x"><b>重量</b></p><table><tr><td>3t</td></tr></table>',
  )
  expect(html).toContain('<h3>参数</h3>')
  expect(html).toContain('<b>重量</b>')
  expect(html).toContain('3t')
  expect(html).not.toMatch(/style|onclick|img|alert|table/)
})

it('编辑器载入历史文字并切换到新的产品草稿', async () => {
  const draft = reactive({ ...emptyDraft(), description: '车型\nCPCD30' })
  const editor = mount(RichEditor, { props: { draft, lang: 'zh' } })
  await flushPromises()
  expect(editor.get('.tiptap').text()).toContain('CPCD30')
  expect(editor.get('button[aria-label="加粗"]').attributes('aria-pressed')).toBe('false')
  expect(editor.get('button[aria-label="撤销"]').attributes('disabled')).toBeDefined()
  await editor.setProps({ draft: { ...draft, description: '新车型' } })
  expect(editor.get('.tiptap').text()).toBe('新车型')
  editor.unmount()
})
