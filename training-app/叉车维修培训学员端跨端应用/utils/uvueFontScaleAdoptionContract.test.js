/**
 * 适老化字号跟随的**产物级两条判据**契约（#3164 批 1 / spec §5.1）。
 *
 * spec §5.1 把「产物 page-meta = 61」「rem-only-in-calc = OK」写成批 1 的验收读数，
 * 但原先只有一次性会话脚本，谁都无法复跑。本契约把它们钉成常驻判据：
 *   ① pages.json 里每一页的首节点都是 `<page-meta root-font-size="system" page-font-size="system">`
 *      —— 微信只在首节点读 page-meta，编译器不自动注入（spec §2.3）；
 *   ② 全仓 .uvue 的 <style> 里任何 `Nrem` 都在 calc(...) 内 —— 裸 rem 是 App 端硬错
 *      （`property value ... 1rem is not supported for font-size`），也是「不经 calc 就拿系统字号」。
 *
 *   ③ MP 覆盖层里的 calc 声明必须以 `;` 收尾 —— 覆盖层整段在 `#ifdef MP-WEIXIN` 内，App 编译器
 *      会剥掉它，所以 ① 编译门看不见这段的语法错，只有 MP 产物构建才撞得上（批 1 真撞过）。
 *
 * 判据实现与来路都在 utils/uvueFontScaleScan.js 的文件头，注释不在此复述（免得两处漂移）。
 * 判别力样本走内存字符串，不进仓。
 */
'use strict';

const {
  routeFiles,
  firstNodeIsPageMeta,
  pagesMissingPageMeta,
  calcSpans,
  bareRemSites,
  bareRemAll,
  mpOverlaySyntaxSites,
  mpOverlaySyntaxIssues,
} = require('./uvueFontScaleScan');

const uvue = (tpl, css) => '<template>\n' + tpl + '\n</template>\n\n<style lang="scss">\n' + css + '\n</style>\n';

describe('① 产物级：pages.json 的每一页首节点都是 page-meta（root-font-size=system）', () => {
  const routes = routeFiles();

  it('pages.json 的页面数就是 61（读数口径：主包 + 分包）', () => {
    expect(routes).toHaveLength(61);
  });

  it('缺 page-meta 的页面清单为空（= spec §5.1 的「产物 page-meta = 61」）', () => {
    expect(pagesMissingPageMeta(routes)).toEqual([]);
  });

  it('判据有牙：首节点不是 page-meta 判红', () => {
    expect(firstNodeIsPageMeta(uvue('<view class="p"></view>', '.p { padding: 8rpx; }'))).toBe(false);
  });

  it('判据有牙：page-meta 但只给了一半属性（漏 page-font-size）判红', () => {
    const src = uvue('<page-meta root-font-size="system"></page-meta>\n<view class="p"></view>', '.p { padding: 8rpx; }');
    expect(firstNodeIsPageMeta(src)).toBe(false);
  });

  it('判据有牙：page-meta 不在首节点（前面还有 view）判红', () => {
    const src = uvue('<view class="p"></view>\n<page-meta root-font-size="system" page-font-size="system"></page-meta>', '.p { padding: 8rpx; }');
    expect(firstNodeIsPageMeta(src)).toBe(false);
  });

  it('判据有牙：首节点 page-meta 带注释在前仍判绿（注释不是节点）', () => {
    const src = uvue('<!-- 页头说明 -->\n<page-meta root-font-size="system" page-font-size="system"></page-meta>\n<view class="p"></view>', '.p { padding: 8rpx; }');
    expect(firstNodeIsPageMeta(src)).toBe(true);
  });
});

describe('② 产物级：全仓 <style> 里的 rem 只在 calc 内出现', () => {
  it('裸 rem 站点清单为空（= spec §5.1 的「rem-only-in-calc = OK」）', () => {
    expect(bareRemAll()).toEqual([]);
  });

  it('判据有牙：裸 font-size: 1rem 判红', () => {
    const sites = bareRemSites('synthetic/x.uvue', uvue('<view class="t" />', '.t { font-size: 1rem; }'));
    expect(sites).toHaveLength(1);
    expect(sites[0].text).toBe('1rem');
  });

  it('判据有牙：calc(...) 里的 rem 判绿', () => {
    const sites = bareRemSites('synthetic/x.uvue', uvue('<view class="t" />', '.t { font-size: calc(28rpx + 0.5 * (1rem - 16px)); }'));
    expect(sites).toEqual([]);
  });

  it('判据有牙：calc 外的 rem 与 calc 内的 rem 同文件并存时，只报外面那处', () => {
    const css = '.a { font-size: calc(28rpx + 0.5 * (1rem - 16px)); }\n.b { line-height: 1.5rem; }';
    const sites = bareRemSites('synthetic/x.uvue', uvue('<view class="a" />', css));
    expect(sites).toHaveLength(1);
    expect(sites[0].text).toBe('1.5rem');
  });

  it('判据有牙：reminder 这类词不算 rem 单位（防子串误报）', () => {
    const sites = bareRemSites('synthetic/x.uvue', uvue('<view class="reminder-text" />', '.reminder-text { font-size: 28rpx; }'));
    expect(sites).toEqual([]);
  });

  it('判据有牙：注释里写着的 1rem 不算声明（覆盖层注释就写着它）', () => {
    const css = '/* 1rem=16px 时与原值逐像素相等 */\n.t { font-size: 28rpx; }';
    expect(bareRemSites('synthetic/x.uvue', uvue('<view class="t" />', css))).toEqual([]);
  });
});

describe('③ calc(...) 区间判定（嵌套括号不得截断）', () => {
  it('内层括号配对正确：calc 区间覆盖到最外层右括号', () => {
    const spans = calcSpans('.t { font-size: calc(28rpx + 0.5 * (1rem - 16px)); }');
    expect(spans).toHaveLength(1);
    const [s, e] = spans[0];
    expect('.t { font-size: calc(28rpx + 0.5 * (1rem - 16px)); }'.slice(s, e + 1)).toBe('calc(28rpx + 0.5 * (1rem - 16px))');
  });

  it('两个 calc 各算一段', () => {
    expect(calcSpans('.a { width: calc(1px + 2px); } .b { width: calc(3px); }')).toHaveLength(2);
  });
});

describe('③ 产物级：MP 覆盖层的 calc 声明必须带分号（App 编译门看不见这段）', () => {
  it('全仓覆盖层没有漏分号站点（= 批 1 事故的回归闸）', () => {
    expect(mpOverlaySyntaxIssues()).toEqual([]);
  });

  it('判据有牙：calc 收括号后直接跟属性名判红', () => {
    const css = '/* #ifdef MP-WEIXIN */\n.t { line-height: calc(64rpx + 0.5 * (1rem - 16px)) font-size: calc(26rpx + 0.5 * (1rem - 16px)); }\n/* #endif */';
    const sites = mpOverlaySyntaxSites(uvue('<view class="t" />', css));
    expect(sites).toHaveLength(1);
    expect(sites[0].prop).toBe('font-size');
  });

  it('判据有牙：正常带分号的覆盖层不报', () => {
    const ok = '/* #ifdef MP-WEIXIN */\n.t { line-height: calc(64rpx + 0.5 * (1rem - 16px)); font-size: calc(26rpx + 0.5 * (1rem - 16px)); }\n/* #endif */';
    expect(mpOverlaySyntaxSites(uvue('<view class="t" />', ok))).toEqual([]);
  });

  it('判据有牙：覆盖层之外的 calc 不算（本判据只管 MP-only 段）', () => {
    const css = '.t { font-size: calc(28rpx + 0.5 * (1rem - 16px)) font-size: 12px; }';
    expect(mpOverlaySyntaxSites(uvue('<view class="t" />', css))).toEqual([]);
  });
});
