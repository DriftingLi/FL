const { readdirSync, statSync } = require('fs');
const { join } = require('path');
// 读取层归一（#1177 / ADR-0019 票 B）：仓内源码一律经 utsHarness.readText（唯一真源 normalizeEol）
const { readText } = require('./utsHarness');

// #1602 骨架层基建机检（契约 B/C/D + 渐进）：
// B. getMenuButtonBoundingClientRect 唯一真源 = utils/system.uts
// C. 状态栏回退值全仓唯一（DEFAULT_STATUS_BAR_HEIGHT = 44，消除 44/20 两派）
// D. 页头件满足胶囊让位（rightSlotWidth 来自 useSafeArea）且页头形态无第二份
// 渐进：manifest.json 有 app-plus 段且 appid 未改脏

const ROOT = join(__dirname, '..');

function walk(dir, ext, out) {
    if (out === undefined) out = [];
    for (const name of readdirSync(dir)) {
        if (name === 'node_modules' || name === '.git' || name === 'unpackage' || name.startsWith('.')) continue; // 点开头不进源码扫描（同 contractHarness）
        const p = join(dir, name);
        const st = statSync(p);
        if (st.isDirectory()) {
            walk(p, ext, out);
        } else if (name.endsWith(ext)) {
            out.push(p);
        }
    }
    return out;
}

describe('#1602 骨架层基建契约', () => {
    it('B: getMenuButtonBoundingClientRect 只在 utils/system.uts 出现（唯一真源）', () => {
        const utsFiles = walk(ROOT, '.uts');
        const hits = utsFiles.filter((f) => readText(f).includes('getMenuButtonBoundingClientRect'));
        expect(hits.length).toBe(1);
        expect(hits[0].replace(/\\/g, '/')).toContain('utils/system.uts');
    });

    it('B+: useSafeArea 从 system.uts 导出且被页头件消费', () => {
        const sys = readText(join(ROOT, 'utils', 'system.uts'));
        expect(sys).toContain('export function useSafeArea');
        const nav = readText(join(ROOT, 'components', 'app-nav-bar', 'app-nav-bar.uvue'));
        expect(nav).toContain("from '../../utils/system.uts'");
    });

    it('C: 状态栏回退值 44 全仓唯一（页内不得出现别的数字字面量回退）', () => {
        const sys = readText(join(ROOT, 'utils', 'system.uts'));
        expect(sys).toContain('export const DEFAULT_STATUS_BAR_HEIGHT = 44');
        // 页头件 / ai-chat-nav 不允许自带回退数字（44/20 两派收敛到 system.uts）
        for (const f of [
            join(ROOT, 'components', 'app-nav-bar', 'app-nav-bar.uvue'),
            join(ROOT, 'components', 'ai-chat', 'ai-chat-nav.uvue'),
        ]) {
            const src = readText(f);
            expect(src).not.toMatch(/statusBarHeight[^;\n]*\b(20|44)\b/);
        }
    });

    it('D: 页头件右槽按胶囊让位（capsuleLeft 驱动）且 <style lang="scss">', () => {
        const nav = readText(join(ROOT, 'components', 'app-nav-bar', 'app-nav-bar.uvue'));
        expect(nav).toContain('capsuleLeft');
        // #2442 方案 B：右槽宽度由内容决定，不再写死 width（space-between 下天然贴右缘）
        expect(nav).not.toMatch(/return 'width:/);
        expect(nav).toContain('<style lang="scss">');
        expect(nav).not.toContain('80rpx');
    });

    it('D++: 胶囊让位含内容盒偏移补偿（右缘 ≤ 胶囊左边线−间隙，不落胶囊矩形）', () => {
        // 假绿教训（#1602 真链路复验）：只设 width 时右槽在 padding 后的内容盒里右移 24rpx，
        // 图标落进胶囊矩形。几何口径：margin-right = (750 − paddingX) − (capsuleLeft − clearance)，
        // 且 paddingX 必须与 scss .nav-bar-body 的实际 padding 一致。
        const nav = readText(join(ROOT, 'components', 'app-nav-bar', 'app-nav-bar.uvue'));
        expect(nav).toContain('margin-right');
        expect(nav).toMatch(/capsuleLeft\s*-\s*CAPSULE_CLEARANCE_RPX|CAPSULE_CLEARANCE_RPX/);
        // padding 常量与样式串用（$spacing-md = 24rpx，见 uni.scss）
        const scss = readText(join(ROOT, 'uni.scss'));
        const m = scss.match(/\$spacing-md:\s*(\d+)rpx/);
        expect(m).not.toBeNull();
        expect(Number(m[1])).toBe(24);
        expect(nav).toMatch(/NAV_BODY_PADDING_X\s*=\s*24/);
        expect(nav).toMatch(/padding:\s*0\s+\$spacing-md/);
    });

    it('D+: ai-chat-nav 不再是独立页头形态（归一为 AppNavBar 包装）', () => {
        const src = readText(join(ROOT, 'components', 'ai-chat', 'ai-chat-nav.uvue'));
        expect(src).toContain('app-nav-bar');
        expect(src).not.toContain('<style>');
        expect(src).not.toContain('panel-icon');
    });

    it('渐进: manifest.json 有 app-plus 段（statusbar/safearea）且 appid 未动', () => {
        const raw = readText(join(ROOT, 'manifest.json'));
        const clean = raw.replace(/\/\*[\s\S]*?\*\//g, '');
        const m = JSON.parse(clean);
        expect(m.appid).toBe('__UNI__1C1D180');
        expect(m['mp-weixin'].appid).toBe('wx38c3e31b16a7ced0');
        expect(m['app-plus']).toBeDefined();
        expect(m['app-plus'].statusbar).toBeDefined();
        expect(m['app-plus'].safearea).toBeDefined();
    });
});

// #1848 死件防复活：components/common/ 两死件（platform-nav-bar.uvue 写死 padding-right: 80rpx 避胶囊、
// page-container.uvue padding-right: 10rpx）已按 ADR-0035:69「直接删除，非新决策」清理。本段两向守护：
// 引用回潮（E）与 80rpx 魔数避让（F，射程扩自上面 D 段的 app-nav-bar 单点）。依据 spec 20261023 §2.4/§4.4、ui-spec §10。
describe('#1848 死件防复活契约', () => {
    // 引用面 = .uvue/.uts/.json 与源码 .js；排除 *.test.js（本文件自身含被扫串）、node_modules/unpackage（walk 已排）
    function sourceFiles(exts) {
        const out = [];
        for (const ext of exts) walk(ROOT, ext, out);
        return out.filter((f) => !f.endsWith('.test.js'));
    }

    it('E: 全仓源文件不得引用两死件（标签/路径/import/easycom 形态）', () => {
        // 匹配口径：
        // - <platform-nav-bar 标签形态——组件名全仓唯一，标签即复活信号；
        // - components/common/platform-nav-bar / components/common/page-container 路径串——
        //   相对 import（../../components/common/…）、别名 import（@/components/common/…）、
        //   easycom 自定义规则的串都含该子串；
        // - 不匹配裸 <page-container 标签：page-container 是常见词且是微信原生组件名，
        //   裸标签会误伤无关用法；而 uni-app x 无 import/easycom 接线的裸标签本就不编译，
        //   接线必含路径串，路径锚定即覆盖真漏点（票 #1848 口径）。
        const patterns = [
            /<platform-nav-bar/,
            /components\/common\/platform-nav-bar/,
            /components\/common\/page-container/,
        ];
        const hits = [];
        for (const f of sourceFiles(['.uvue', '.uts', '.json', '.js'])) {
            const src = readText(f);
            for (const re of patterns) {
                if (re.test(src)) hits.push(`${f.replace(/\\/g, '/')} 命中 ${re}`);
            }
        }
        expect(hits).toEqual([]);
    });

    it('F: 全仓 .uvue 不得出现右向 80rpx 魔数避让——展开 padding-right 与 padding 简写右值两种形态（D 段射程扩全仓）', () => {
        // 匹配口径（#1845-1848 复审收紧，判据 = 右向 80rpx）：
        // - 展开写法：padding-right: 80rpx（容空白）——魔数避让的历史形态，正是死件
        //   platform-nav-bar 的写法；padding-left/top/bottom 不在射程（非避让向）。
        // - 简写写法：padding: <值列表> 里落在**右向值位**的 80rpx。段序（CSS/uvue 同序）：
        //   1 段 = 全向；2 段 = 上下 右左；3 段 = 上 右 下；4 段 = 上 右 下 左——右向位
        //   一律是第 2 段（仅 1 段时即该值）。复审草案曾拟「简写任意位置的 80rpx 都报」
        //   的宽口径，实测推翻：全仓 .uvue 简写含 80rpx 共 14 处、全部落在上/下位
        //   （padding: 80rpx 0 / 160rpx 0 80rpx 等空态与底距留白），右向位 0 命中——
        //   宽口径会把这 14 处正当写法一并判红，故按右向判据收口。
        // 非任意 80rpx——全仓 .uvue 现有约 70 处 height/width/font-size 等正当 80rpx 用法，
        // 全 80rpx 宽口径必误伤。
        const expandedRe = /padding-right\s*:\s*80rpx/;
        const shorthandRe = /padding\s*:\s*([^;{}]+)/g;
        const rightDir80 = (src) => {
            if (expandedRe.test(src)) return true;
            for (const m of src.matchAll(shorthandRe)) {
                const values = m[1].replace(/!important/g, '').trim().split(/\s+/);
                if ((values.length === 1 ? values[0] : values[1]) === '80rpx') return true;
            }
            return false;
        };
        const hits = walk(ROOT, '.uvue').filter((f) => rightDir80(readText(f)));
        expect(hits.map((f) => f.replace(/\\/g, '/'))).toEqual([]);
    });
});
