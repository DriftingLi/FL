/**
 * 触摸目标契约（#2445）
 *
 * 背景（#2436 取证 → #2438 裁定 Q5）：全仓只有两处可点元素命中区小于 44×44px——
 * `pages/forum/forum.uvue` 的 `.create-pill`（120×56rpx，高 28px）、
 * `pages/jobs/job-list.uvue` 的 `.tab-avatar-btn`（72×88rpx，宽 36px）。
 * 裁定是「修这两处」，不是「全仓扫一遍」——所以本文件只钉已修好的这几处 + 规范落点，
 * 不做全仓静态扫描（那会把存量页一次性判红，属治理票的事）。
 * 票 2782 追加第三处：`pages/forum/forum-detail.uvue` 的 `.title-more`（视觉盒 32rpx × 1.5 = 48rpx，
 * 命中区靠绝对定位的 `.title-more-hit` 撑到 88×88rpx）。
 *
 * 修法口径（docs/ui-spec.md §5.11）：视觉件可以更小，用外层 hit 盒撑到 88rpx；
 * 别把视觉件本身拉大来凑。
 */
const h = require('./contractHarness');

const MIN_RPX = 88;

/** 取 `.cls { ... }` 的声明体。选择器按字面 + `{` 锚定，避免 `.create-pill` 命中 `.create-pill-hit`。 */
function classBody(src, cls) {
  const m = src.match(new RegExp('\\.' + cls + '\\s*\\{([^}]*)\\}'));
  return m ? m[1] : '';
}

/** 从声明体里取某个属性的 rpx 数值；取不到返回 NaN（= 判红，别让「没写」被当成「够大」）。 */
function rpxOf(body, prop) {
  const m = body.match(new RegExp('(?:^|[;\\s])' + prop + '\\s*:\\s*(\\d+)rpx'));
  return m ? Number(m[1]) : NaN;
}

/**
 * 论坛发帖 pill 的违规清单。
 * 判据：命中区（`.create-pill-hit`）高度 ≥ 88rpx，且 `@click` 挂在命中区上而不是视觉胶囊上。
 */
function forumPillViolations(src) {
  const out = [];
  const hit = classBody(src, 'create-pill-hit');
  if (hit.length === 0) {
    out.push('缺 .create-pill-hit 命中盒（视觉胶囊 56rpx 不能直接当命中区）');
  } else if (!(rpxOf(hit, 'height') >= MIN_RPX)) {
    out.push(`.create-pill-hit 高度 ${rpxOf(hit, 'height')}rpx < ${MIN_RPX}rpx`);
  }
  // #3283 评审 M1：命中盒多了一个 v-if（经验 tab 只藏 pill），class 不再紧跟 <view ⇒
  // 同一开标签内查找（前瞻锁 class、后顾锁 @click），判据仍是「@click 挂在命中区这个元素上」
  if (!/<view(?=[^>]*\sclass="create-pill-hit")(?=[^>]*@click=)[^>]*>/.test(src)) {
    out.push('@click 没挂在 .create-pill-hit 上');
  }
  if (/<view class="create-pill"[^>]*@click=/.test(src)) {
    out.push('@click 仍挂在 .create-pill 视觉胶囊上（命中区没生效）');
  }
  return out;
}

/** 职位列表头像按钮的违规清单：宽高都要 ≥ 88rpx。 */
function avatarBtnViolations(src) {
  const body = classBody(src, 'tab-avatar-btn');
  if (body.length === 0) {
    return ['缺 .tab-avatar-btn 样式块'];
  }
  const out = [];
  for (const prop of ['width', 'height']) {
    const v = rpxOf(body, prop);
    if (!(v >= MIN_RPX)) {
      out.push(`.tab-avatar-btn ${prop} ${v}rpx < ${MIN_RPX}rpx`);
    }
  }
  return out;
}

/**
 * 帖子详情标题行「···」的违规清单（票 2782）。
 * 判据：命中区（`.title-more-hit`）宽高都 ≥ 88rpx，`@click` 挂在命中区上而不是视觉件上；
 * 视觉件只做字形，不许自己撑高来凑（命中盒绝对定位，不进布局）。
 */
function titleMoreViolations(src) {
  const out = [];
  const hit = classBody(src, 'title-more-hit');
  if (hit.length === 0) {
    out.push('缺 .title-more-hit 命中盒（视觉「···」盒 48rpx 不能直接当命中区）');
  } else {
    for (const prop of ['width', 'height']) {
      const v = rpxOf(hit, prop);
      if (!(v >= MIN_RPX)) {
        out.push(`.title-more-hit ${prop} ${v}rpx < ${MIN_RPX}rpx`);
      }
    }
  }
  if (!/<view class="title-more-hit"[^>]*@click=/.test(src)) {
    out.push('@click 没挂在 .title-more-hit 上');
  }
  if (/<text class="title-more"[^>]*@click=/.test(src)) {
    out.push('@click 仍挂在 .title-more 视觉件上（命中区没生效）');
  }
  return out;
}

describe('触摸目标（#2445 / 票 2782）', () => {
  it('A: 论坛发帖 pill 的命中区撑到 88rpx，@click 挂在命中区上', () => {
    expect(forumPillViolations(h.read('pages/forum/forum.uvue'))).toEqual([]);
  });

  it('B: 职位列表头像按钮宽高都 ≥ 88rpx', () => {
    expect(avatarBtnViolations(h.read('pages/jobs/job-list.uvue'))).toEqual([]);
  });

  it('C: 规范落在 docs/ui-spec.md §5.11（触摸目标 + 长文本截断）', () => {
    const spec = h.read('docs/ui-spec.md');
    expect(spec).toContain('### 5.11 触摸目标与长文本截断');
    expect(spec).toContain('88rpx × 88rpx');
    expect(spec).toContain('lines: 1');
  });

  it('D: 独立图标按钮保留原图形，提供 64rpx 可见承载面与 88rpx 点击区', () => {
    const componentPath = 'components/app-icon-button/app-icon-button.uvue';
    expect(h.exists(componentPath)).toBe(true);

    const component = h.read(componentPath);
    expect(component).toContain('<slot></slot>');
    expect(component).toMatch(/\.app-icon-button\s*\{[^}]*width:\s*88rpx;[^}]*height:\s*88rpx;/);
    expect(component).toMatch(/\.app-icon-button-surface\s*\{[^}]*width:\s*64rpx;[^}]*height:\s*64rpx;/);
    expect(component).toMatch(/\.app-icon-button-surface\s*\{[^}]*border-radius:\s*50%;/);

    // #3184（收编 1e267270）：按压反馈随命中盒一起归本件，调用方不再各挂一套 touchstart。
    expect(component).toMatch(/:class="\{ 'app-icon-button--pressed': pressed \}"/);
    expect(component).toMatch(/@touchstart="onTouchStart"/);
    expect(component).toMatch(/@touchend="onTouchEnd"/);
    expect(component).toMatch(/@touchcancel="onTouchEnd"/);
    expect(component).toMatch(/\.app-icon-button--pressed\s*\{\s*opacity:\s*0\.6;/);
  });

  it('F: 帖子详情「···」命中区撑到 88×88rpx，@click 挂在命中区上（票 2782）', () => {
    expect(titleMoreViolations(h.read('pages/forum/forum-detail.uvue'))).toEqual([]);
  });

  it('E: 判别力 —— 修之前的旧值必须被判红', () => {
    const oldForum = [
      '<view class="create-pill" @click="onCreate">',
      '<style lang="scss">',
      '.create-pill { width: 120rpx; height: 56rpx; }',
      '</style>',
    ].join('\n');
    expect(forumPillViolations(oldForum).length).toBeGreaterThan(0);

    const oldAvatar = '<style lang="scss">\n.tab-avatar-btn { width: 72rpx; height: 88rpx; }\n</style>';
    expect(avatarBtnViolations(oldAvatar)).toEqual(['.tab-avatar-btn width 72rpx < 88rpx']);

    const goodAvatar = '<style lang="scss">\n.tab-avatar-btn { width: 88rpx; height: 88rpx; }\n</style>';
    expect(avatarBtnViolations(goodAvatar)).toEqual([]);

    const oldTitleMore = [
      '<text class="title-more" @click="onOpenMoreMenu">···</text>',
      '<style lang="scss">',
      '.title-more { font-size: 32rpx; line-height: 1.5; padding: 0 0 0 16rpx; }',
      '</style>',
    ].join('\n');
    expect(titleMoreViolations(oldTitleMore).length).toBeGreaterThan(0);
  });
});
