/**
 * 「···」收纳盒共享件契约（#3059，判据来源：spec #3046 票 B-1 + 移动端 ADR-0077 变体）
 *
 * 背景：收纳盒原本是帖子详情页的**私有件**（`pages/forum/components/forum-more-menu.uvue`，
 * 票 2767 / #2771），别的页面要用就得复制一份。「同层双动作走『···』」被 0077 立成判据之后，
 * 它必须是**共享件**：一次改样式、多处同时生效，接���方不复制浮层。
 *
 * 本套件只钉「可枚举的事实」，不钉像素与 DOM 顺序：
 *  1. 件在 easycom 目录约定下（`components/<name>/<name>.uvue`），接入方不写 import；
 *  2. 接口只有「项目列表 + 单一 select 回调 + 命令式 open()」—— 接入方不用理解浮层内部；
 *  3. 触发按钮留在**页面侧**（本件只渲染遮罩与浮层，展开态与浮层顶边自持）；
 *  4. 浮层沿用帖子页现值（固定定位 + 现算顶距 + 那套视觉件），不改成相对定位；
 *  5. 职位详情接入后，收藏与举报由状态推导、已举报禁用、第二行工具栏整行关掉。
 *
 * 归腿：接线守护——只读源码文本，不起子进程、不 loadUts、无动态 import()。
 */
const h = require('./contractHarness');
const read = h.read;

const MENU = 'components/app-more-menu/app-more-menu.uvue';
const JOB = 'pages/jobs/job-detail.uvue';
/** 职位详情的页级动作域（收藏往返 + 菜单项推导）：详情页撞 600 行预算，按 ADR-0023 ③ 拆出 */
const ACTIONS = 'pages/jobs/composables/useJobDetailActions.uts';

/** 取 `.cls { … }` 的声明体（字面 + `{` 锚定，避免 .a 命中 .a-hit）。 */
function classBody(src, cls) {
  const m = src.match(new RegExp('\\.' + cls + '\\s*\\{([^}]*)\\}'));
  return m ? m[1] : '';
}

/** 从声明体取某个属性的声明值（取不到返回空串 = 判红，别让「没写」被当成合规）。 */
function decl(body, prop) {
  const m = body.match(new RegExp('(?:^|[;\\s])' + prop + '\\s*:\\s*([^;]+);'));
  return m ? m[1].trim() : '';
}

describe('共享「···」收纳盒：一件多处生效（#3059）', () => {
  const src = read(MENU);

  describe('A 放在共享组件目录、走 easycom 自动注册', () => {
    it('路径照 autoscan 约定 components/<name>/<name>.uvue', () => {
      expect(h.exists(MENU)).toBe(true);
    });

    it('不进全站共享件注册表的 5 件清单（那 5 件是 app-button / app-chip / app-empty-state / app-nav-bar / app-tabs）', () => {
      const g = read('utils/globalComponentsContract.test.js');
      expect(g).not.toContain("'app-more-menu'");
    });
  });

  describe('B 接口只暴露「项目列表 + 选中回调」+ 命令式 open()', () => {
    it('props：items: MoreMenuItem[]，顶距是带默认值的可选 prop（职位与帖子都走默认值）', () => {
      expect(src).toMatch(/items \?: MoreMenuItem\[\]/);
      expect(src).toMatch(/topOffsetRpx \?: number/);
      expect(src).toMatch(/topOffsetRpx: 176/);
    });

    it('事件收成单一 select（不再有收藏 / 删除 / 编辑 / 举报四个具名事件）', () => {
      expect(src).toMatch(/defineEmits\(\['select'\]\)/);
      for (const old of ['toggleFavorite', 'deleteTopic', 'editTopic', 'reportTopic']) {
        expect([old, src.includes(old)]).toEqual([old, false]);
      }
    });

    it('暴露命令式 open()（展开态自持，宿主只负责唤起）', () => {
      expect(src).toMatch(/defineExpose\(\{ open \}\)/);
      expect(src).toMatch(/function open\(\) : void \{\s*visible\.value = true/);
    });

    it('禁用项不回调（已举报点不动），可点项先收起再回调 key', () => {
      const body = src.slice(src.indexOf('function onTap('), src.indexOf('function textClass('));
      const guardAt = body.indexOf('item.disabled == true');
      const emitAt = body.indexOf("emit('select', item.key)");
      expect(guardAt).toBeGreaterThanOrEqual(0);
      expect(emitAt).toBeGreaterThan(guardAt);
      expect(body).toMatch(/visible\.value = false/);
    });
  });

  describe('C 触发按钮留在页面侧：本件只渲染遮罩与浮层', () => {
    it('模板里没有「···」触发字形，也没有唤起用的点击入口', () => {
      const template = src.slice(0, src.indexOf('<script'));
      // 注释里提「『···』收纳盒」是说明，不许出现的是**真的渲染出来的**触发字形与唤起入口
      expect(template).not.toMatch(/···<\/text>/);
      expect(template).not.toMatch(/onOpenMoreMenu|onOpenMenu|more-trigger/);
    });

    it('只渲染遮罩 + 浮层两个节点', () => {
      expect(src).toMatch(/<view v-if="visible" class="more-mask" @click="onClose"><\/view>/);
      expect(src).toMatch(/<view v-if="visible" class="more-menu"/);
      expect(src).toMatch(/<view v-for="item in items" :key="item.key" class="more-item" @click="onTap\(item\)">/);
    });
  });

  describe('D 浮层沿用帖子页现值（固定定位 + 现算顶距 + 那套视觉件）', () => {
    it('遮罩与浮层都是固定定位（不改成相对定位）', () => {
      expect(decl(classBody(src, 'more-mask'), 'position')).toBe('fixed');
      expect(decl(classBody(src, 'more-menu'), 'position')).toBe('fixed');
    });

    it('层级：遮罩低于浮层，且浮层高于页面内容', () => {
      expect(decl(classBody(src, 'more-mask'), 'z-index')).toBe('90');
      expect(decl(classBody(src, 'more-menu'), 'z-index')).toBe('91');
    });

    it('视觉件沿用：右侧距 / 最小宽度（按「取消收藏」反算）/ 圆角 / 阴影 / 项内距', () => {
      const menu = classBody(src, 'more-menu');
      expect(decl(menu, 'right')).toBe('24rpx');
      expect(decl(menu, 'min-width')).toBe('130rpx');
      expect(decl(menu, 'border-radius')).toBe('$radius-base');
      expect(decl(menu, 'padding')).toBe('6rpx 0');
      expect(decl(menu, 'box-shadow')).toContain('rgba(0, 0, 0, 0.12)');
      // 行高 27*2 + 34 = 88rpx = 44px，守 ui-spec §5.11 触摸目标下限
      expect(decl(classBody(src, 'more-item'), 'padding')).toBe('27rpx 16rpx');
    });

    it('不引入 white-space（宽度本来就是按最长项反算的固定值）', () => {
      expect(src).not.toContain('white-space');
    });

    it('顶距现算 = 状态栏 + 可选 prop（默认 176rpx），与 app-nav-bar 同源换算', () => {
      expect(src).toMatch(/safeArea\.value\.statusBarHeight \+ Math\.round\(props\.topOffsetRpx \* windowWidth \/ 750\)/);
    });

    it('字色三态 + 禁用态，全部走 token 或既有白名单值', () => {
      expect(src).toContain('more-item-text-favorited');
      expect(src).toContain('more-item-text-danger');
      expect(src).toContain('more-item-text-disabled');
      expect(classBody(src, 'more-item-text-disabled')).toContain('$text-disabled');
      expect(classBody(src, 'more-item-text-danger')).toContain('$danger-color');
    });
  });
});

describe('职位详情页接入（#3059）：收藏 + 举报进收纳盒', () => {
  const src = read(JOB);

  it('页头回到一行：不再传 show-toolbar、不再有第二行工具栏插槽', () => {
    expect(src).not.toContain(':show-toolbar');
    expect(src).not.toMatch(/<template #toolbar>/);
  });

  it('挂载共享件：不写 import（easycom 自动注册），项与回调都接上', () => {
    expect(src).toMatch(/<app-more-menu ref="moreMenuRef" :items="menuItems" @select="onMoreSelect" \/>/);
    expect(src).not.toMatch(/import appMoreMenu/);
    // 顶距走默认值（两页按各自页头高度与卡内距算出来是同一个数）
    expect(src).not.toContain('top-offset-rpx');
    expect(src).not.toContain('topOffsetRpx');
  });

  it('两项由状态推导：已举报 ⇒ 文案「已举报」且禁用（整项不消失）—— 推导在页级动作域 composable', () => {
    expect(src).toContain('useJobDetailActions(jobId, hasReported)');
    const actions = read(ACTIONS);
    expect(actions).toMatch(/key: 'favorite'/);
    expect(actions).toMatch(/text: isFavorited\.value \? '取消收藏' : '收藏'/);
    expect(actions).toMatch(/key: 'report'/);
    expect(actions).toMatch(/text: hasReported\.value \? '已举报' : '举报'/);
    expect(actions).toMatch(/disabled: hasReported\.value/);
  });

  it('单选回调按 key 分派，收藏 / 举报数据链路一字不动', () => {
    const body = src.slice(src.indexOf('function onMoreSelect('), src.indexOf('// ---- 投递 ----'));
    expect(body).toContain("if (key == 'favorite')");
    expect(body).toContain('toggleFavorite()');
    expect(body).toContain("} else if (key == 'report')");
    expect(body).toContain('onOpenReport()');
    // 数据链路：仍是同三个收藏接口 + 同一个举报接口，只是函数体从页面搬到页级动作域
    const actions = read(ACTIONS);
    expect(actions).toContain('checkFavoriteApi(');
    expect(actions).toContain('addFavoriteApi(');
    expect(actions).toContain('removeFavoriteApi(');
    expect(actions).toContain("checkFavoriteApi('job'");
    expect(src).toContain('reportJobApi(');
  });

  it('触发按钮留在页面侧：48rpx 字形 + 88×88rpx 绝对命中盒（@click 挂在命中盒上）', () => {
    expect(src).toMatch(/<text class="job-more">···<\/text>/);
    expect(src).toMatch(/<view class="nav-action" @click="onOpenMoreMenu"><\/view>/);
    const hit = classBody(src, 'nav-action');
    expect(decl(hit, 'position')).toBe('absolute');
    expect(decl(hit, 'width')).toBe('88rpx');
    expect(decl(hit, 'height')).toBe('88rpx');
    // 定位基准：标题行设相对定位，命中盒才不会锚到页面
    expect(decl(classBody(src, 'job-title-row'), 'position')).toBe('relative');
    // 视觉件只做字形，不挂点击、不撑高来凑命中区
    expect(src).not.toMatch(/<text class="job-more"[^>]*@click=/);
    expect(decl(classBody(src, 'job-more'), 'line-height')).toBe('1.5');
  });

  it('三个失去调用方的样式类已删；举报弹窗用的命中盒类保留', () => {
    for (const gone of ['favorite-icon', 'report-btn', 'report-btn-disabled']) {
      expect([gone, src.includes('.' + gone + ' ') || src.includes('class="' + gone + '"')]).toEqual([gone, false]);
    }
    expect(src).toContain('.report-btn-hit');
    expect(src).toContain('.report-btn-hit--left');
    expect(src).toMatch(/<view class="report-btn-hit report-btn-hit--left" @click="onCloseReport">/);
    expect(src).toMatch(/<view class="report-btn-hit" @click="onSubmitReport">/);
  });
});
