import { unwrappedRequest as http } from './request'
import type { Entry, Industry, Asset } from './generated/portalshowcase'
import { languages, type Lang } from '@/components/admin/portalProducts/rich'
type Change = Pick<Entry, 'code' | 'version'>
const item = (row: Change) => ({ code: row.code, version: row.version })
export const showApi = {
  list: () => http.get<Entry[]>('/admin/portal-showcases'),
  read: (code: string) => http.get<Entry>('/admin/portal-showcases/' + encodeURIComponent(code)),
  save: (data: Entry) => http.post<Entry>('/admin/portal-showcases', data),
  publish: (rows: Entry[], publish: boolean, confirm: boolean) =>
    http.put('/admin/portal-showcases/publication', { items: rows.map(item), publish, confirm }),
  verify: (e: Entry) =>
    http.put('/admin/portal-showcases/' + e.code + '/verification', { version: e.version, verified: !e.verified }),
  translate: (e: Entry, field = '') =>
    http.post('/admin/portal-showcases/' + e.code + '/translation', {
      version: e.version,
      field,
      confirm: !!field,
    }),
  review: (e: Entry, field: string) =>
    http.post('/admin/portal-showcases/' + e.code + '/translation/review', { version: e.version, field }),
  industries: () => http.get<Industry[]>('/admin/portal-industries'),
  industry: (i: Industry) => http.post('/admin/portal-industries', i),
  media: () => http.get<Asset[]>('/admin/portal-media'),
  file: (id: string, name: string) =>
    http.get('/admin/portal-media/' + id + '/' + name, { responseType: 'blob', timeout: 600000 }),
  upload: async (file:File,onProgress:(n:number)=>void)=>{
 const size=8*1024*1024,total=Math.ceil(file.size/size)
 if(!total||file.size>500*1024*1024)throw Error('文件大小不符合要求')
 let session='',result:Asset|undefined
 for(let part=1;part<=total;part++){
 const offset=(part-1)*size,data=new FormData()
 data.set('file',file.slice(offset,offset+size),file.name)
 const send=()=>http.post<Asset>('/admin/portal-media',data,{params:total>1?{part,total,session}:undefined,headers:{'Content-Type':'multipart/form-data'},timeout:1200000,onUploadProgress:e=>onProgress(Math.min(100,Math.floor(100*(offset+e.loaded)/file.size)))})
 try{result=await send()}catch(err){if(part===1||part===total)throw err;result=await send()}
 session=result.id
 }
 return result!
 },
 update: (m: Asset) => http.put('/admin/portal-media/' + m.id, m),
  auth: (m: Asset) => http.put('/admin/portal-media/' + m.id + '/authorization', m),
  process: (m: Asset, retry = false) =>
    retry
      ? http.post('/admin/portal-media/' + m.id + '/retry', m)
      : http.post('/admin/portal-media/' + m.id + '/poster', m),
  remove: (m: Asset) => http.delete('/admin/portal-media/' + m.id, { params: { version: m.version } }),
}
export const types: Record<string, string> = { delivery: '整机交付', parts: '配件供应', application: '行业应用' }
export const states: Record<string, string> = {
  queued: '排队中',
  processing: '处理中',
  ready: '可用',
  pending: '待核实',
  internal: '仅内部',
  public: '已授权',
  redact: '需脱敏',
  revoked: '已撤销',
  done: '翻译完成',
  manual: '人工维护',
  failed: '失败',
  failed_auth: '翻译凭证无效或无权限，请检查 AI 配置',
  failed_balance: '翻译账户余额不足',
  failed_network: '翻译服务连接失败或超时',
  failed_limit: '翻译请求超出限额',
  failed_validation: '译文语言、格式或参数校验未通过',
  failed_config: '翻译模型未配置或未绑定',
  review: '待核对',
}
const statusFields: Record<string, string> = { title: '标题', summary: '简介', seo: 'SEO 标题', description: 'SEO 描述', caption: '区块标题', doc: '区块正文' }
export function statusLabel(key: string) {
  const [lang, rest] = key.split(':')
  if (!rest) return key
  const name = lang === 'en' ? 'English' : lang === 'ru' ? 'Русский' : languages[lang as Lang] || lang
  const [id, part] = rest.split('.')
  if (part) return name + ' · ' + (id === 'overview' ? '区块一' : id === 'value' ? '区块二' : id) + ' ' + (statusFields[part] || part)
  return name + ' · ' + (statusFields[rest] || rest)
}
export function warnings(e: Entry) {
  return Object.entries(e.status || {})
    .filter(([, v]) => !['manual', 'done'].includes(v))
    .map(([k, v]) => statusLabel(k) + ' ' + (states[v] || v))
}
export function translationIssues(rows: Entry[]) {
  return rows
    .filter((e) => warnings(e).length)
    .map((e) => (e.draft.languages.zh?.title || e.draft.slug || e.code) + ' · ' + warnings(e).join('、'))
}

/** 调用方负责确认；这里只负责提交发布或下架。 */
export async function publish(rows: Entry[], online = true) {
  if (!rows.length) return false
  const issues = translationIssues(rows)
  await showApi.publish(rows, online, online && issues.length > 0)
  return true
}