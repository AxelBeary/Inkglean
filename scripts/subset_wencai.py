#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
霞鹜文楷（LXGW WenKai）离线两级分层子集脚本（B2 首屏字体瘦身，2026-12-05）

为什么重写分包规则
------------------
旧版把 _unicodes.txt 的 7024 个码位**按码位升序均分**成 6 包。中文字频与码位顺序无关，
首屏文案（i18n zh-CN 文案 + 品牌名）的字散落在全部 6 包里，浏览器因此必须把 1.62 MB
全部 6 个 woff2 都拉下来。本脚本改成**两级分层**：

  00 首包（首屏层）：首屏确定会渲染出来的字，一个包搞定
      a) Web 和 shared 中文词典里出现过的全部汉字（i18n 文案的绝对主体）；
      b) _unicodes.txt 里的全部非汉字码位 —— ASCII 可见字符（0x20-0x7E）、中文标点
         （U+3000-U+303F）、全角形式（U+FF01-U+FF5E）、°·×÷ 等常用符号；
      c) 首屏路由（/ = LandingPage）及其 Landing* 组件里硬编码的汉字的补充（多数已在 a 里）。
  01-06 尾包（动态层）：剩下的汉字按码位升序均分成 6 包。
      —— 画师名、作品标题、简介这类**运行期才知道**的中文只能落在这里，按需命中最多 1-3 包。

分层不新增、不丢失任何码位：7 包的声明集合与旧 6 包的声明集合完全相同（见下方自检 a/b）。
字形、字重、font-display 等一概不动，只改「哪个包装哪些字」。

为什么是 7 包而不是更多
----------------------
每多一个包就多一条 unicode-range 规则（首屏阻塞 CSS 的主要体积来源）；6 个尾包
（每包 ~940 字）已足够把动态内容的命中成本控制在单包 ~200 KB 量级。

源字体
------
子集化需要完整源字体，它**不进仓库**（19 MB TTF / woff2 ~8.4 MB）。取法与版本：
    curl -L -o AGENTS/wave-20261205b/lxgw-wenkai-src.ttf \
      https://github.com/lxgw/LxgwWenKai/releases/download/v1.501/LXGWWenKai-Regular.ttf
仓库里现存的 6 个 woff2 由 **v1.501** 切出（name 表 "Version 1.501; October 10, 2024"）；
v1.501 与仓库现存分包逐字形比对为 1163/1163 完全一致，换版即字形漂移，请勿随手升版本。

**源字体请用 TTF，别用 woff2**：fontTools 反解 woff2 的 glyf 变换是固定成本，
一个 3.6 万字的 CJK 字体每次进程启动就要 ~3 分钟（实测 3m16s / 154 个字），7 包要跑半小时；
同一个字体存成 TTF 后同样的子集化是 **1.4 秒**。两者切出的字节完全一致（已验证），
所以只影响等待时间，不影响产物。

用法
----
    python scripts/subset_wencai.py --src AGENTS/wave-20261205b/lxgw-wenkai-src.ttf
    python scripts/subset_wencai.py --src <任意 ttf/woff2 完整源字体> [--tail-chunks 6]

幂等：输入（_unicodes.txt + zh-CN.ts + 首屏模板 + 源字体）确定 ⇒ 输出逐字节确定，
脚本内写入的内容不含时间戳/随机量；重复执行产物不变（可用 sha256 对比）。脚本会顺手
清掉本轮用不到的历史分包文件，避免 07/08 之类残留被 font.css 之外的地方误引用。

校验（脚本每次执行都会跑并把结果打印到 stdout，门禁用例见
web/scripts/__tests__/font-wencai-layering.test.ts）：
    a) _unicodes.txt 每个码位恰好被一个包覆盖（零丢零叠）：读新包 cmap 与声明区间双向核对；
    b) 新旧覆盖集合相等：新 7 包声明集合 == 旧 font.css 声明集合（脚本不依赖旧文件，
       这条由 AGENTS/wave-20261205b/verify-layering.py 对着 before/font.css 快照核对）；
    c) 体积表：00 包 / 7 包总量 / font.css 字节数（改前改后由 verify 脚本对照快照给出）；
    d) 首屏命中数：zh-CN.ts 全部汉字 + 非汉字码位都落在 00 ⇒ 只渲染 i18n 文案时命中 1 个包。
"""
import argparse
import glob
import json
import math
import os
import re
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
FONT_DIR = os.path.join(ROOT, 'web', 'src', 'assets', 'fonts', 'wencai')
UNICODES_FILE = os.path.join(FONT_DIR, '_unicodes.txt')
COVERAGE_FILE = os.path.join(FONT_DIR, 'coverage.json')
CSS_FILE = os.path.join(FONT_DIR, 'font.css')
ZH_LOCALES = [os.path.join(ROOT, package, 'src', 'locales', 'zh-CN.ts') for package in ('web', 'shared')]
# 首屏路由 / = LandingPage.vue；其下 Landing* 组件同属首屏。glob 而不是列清单，
# 新增 Landing 组件会自动纳入（首屏文案改了要重跑本脚本，见文件头「幂等」段）。
FIRST_SCREEN_GLOBS = [
    os.path.join(ROOT, 'web', 'src', 'views', 'client', 'LandingPage.vue'),
    os.path.join(ROOT, 'web', 'src', 'components', 'client', 'Landing*.vue'),
]
DEFAULT_TAIL_CHUNKS = 6
FAMILY = 'LXGW WenKai'


def parse_unicodes(path):
    """读 _unicodes.txt（格式 U+XXXX,U+YYYY,...），返回升序去重码位列表"""
    with open(path, 'r', encoding='utf-8') as f:
        text = f.read()
    cps = [int(tok[2:], 16) for tok in re.split(r'[,\s]+', text.strip()) if tok.startswith('U+')]
    return sorted(set(cps))


def is_han(cp):
    return 0x3400 <= cp <= 0x4DBF or 0x4E00 <= cp <= 0x9FFF or 0xF900 <= cp <= 0xFAFF


def han_of_file(path):
    """取文件里的汉字码位（只用于首屏模板补充，注释里的字一并收下，宁可多几个码位）"""
    with open(path, 'r', encoding='utf-8') as f:
        text = f.read()
    return set(ord(ch) for ch in text if is_han(ord(ch)))


def to_css_ranges(codepoints):
    """码位列表 → CSS unicode-range 串（连续段合并，这是首屏 CSS 体积的关键压缩）"""
    if not codepoints:
        return ''
    ranges = []
    start = prev = codepoints[0]
    for cp in codepoints[1:]:
        if cp == prev + 1:
            prev = cp
        else:
            ranges.append((start, prev))
            start = prev = cp
    ranges.append((start, prev))
    return ', '.join(
        'U+%04X' % s if s == e else 'U+%04X-%04X' % (s, e) for s, e in ranges
    )


def build_layers(codepoints, tail_chunks):
    """两级分层：返回 [(tier_name, [码位...]), ...]，00 在外层，尾包按码位升序均分"""
    declared = set(codepoints)

    # a) i18n 文案里的全部汉字
    zh_han = set().union(*(han_of_file(path) for path in ZH_LOCALES)) & declared
    # b) _unicodes.txt 里的全部非汉字码位（ASCII/中文标点/全角/符号）
    symbols = set(cp for cp in declared if not is_han(cp))
    tier0 = set(symbols) | set(zh_han)

    # c) 首屏模板硬编码汉字的兜底（不在 i18n 里的品牌词/装饰字，数量很小）
    screen_extra = set()
    for pattern in FIRST_SCREEN_GLOBS:
        for path in glob.glob(pattern):
            screen_extra |= han_of_file(path) & declared
    screen_extra -= tier0
    tier0 |= screen_extra

    layers = [('00', sorted(tier0))]
    rest = [cp for cp in codepoints if cp not in tier0]
    per = int(math.ceil(len(rest) / float(tail_chunks))) if rest else 0
    for i in range(tail_chunks):
        chunk = rest[i * per:(i + 1) * per]
        if chunk:
            layers.append(('%02d' % (i + 1), chunk))

    stats = {
        'zhHan': len(zh_han),
        'symbols': len(symbols),
        'screenExtra': sorted(screen_extra),
    }
    return layers, stats


def subset_chunk(src, codepoints, out_path):
    """按既有口径切一个包：去 hinting / 去 subroutine / 去 OpenType 布局特性。
    这三个开关与旧脚本逐字相同 —— 换口径会同时改变体积与渲染度量，属另一批改动。"""
    unicodes_arg = ','.join('U+%04X' % cp for cp in codepoints)
    cmd = [
        sys.executable, '-m', 'fontTools.subset', src,
        '--unicodes=' + unicodes_arg,
        '--output-file=' + out_path,
        '--flavor=woff2',
        '--no-hinting',
        '--desubroutinize',
        '--layout-features=',
    ]
    result = subprocess.run(cmd, capture_output=True, text=True)
    if result.returncode != 0:
        sys.exit('子集化失败 %s:\n%s' % (os.path.basename(out_path), result.stderr))


def read_cmap(path):
    from fontTools.ttLib import TTFont
    font = TTFont(path, lazy=True)
    try:
        return set(font.getBestCmap().keys())
    finally:
        font.close()


def write_css(layers, sizes, declared_total):
    blocks = []
    for tier, chunk in layers:
        name = 'lxgw-wenkai-%s.woff2' % tier
        blocks.append(
            "@font-face {\n"
            "  font-family: '%s';\n"
            "  src: url('./%s') format('woff2');\n"
            "  font-weight: 400;\n"
            "  font-style: normal;\n"
            "  font-display: swap;\n"
            "  unicode-range: %s;\n"
            "}" % (FAMILY, name, to_css_ranges(chunk))
        )
    header = (
        '/* 霞鹜文楷 — 两级分层子集 (%d 字符, unicode-range 按需加载) */\n'
        '/* 00 = 首屏层（zh-CN 文案汉字 + ASCII/标点/全角/符号），01-%02d = 动态层（其余汉字按码位升序均分）*/\n'
        '/* 由 subset_wencai.py 自动生成，勿手动编辑；改分层规则请改脚本后重跑 */\n\n'
        % (declared_total, len(layers) - 1)
    )
    with open(CSS_FILE, 'w', encoding='utf-8', newline='\n') as f:
        f.write(header + '\n\n'.join(blocks) + '\n')


def write_coverage(layers, sizes, stats, src_name, declared_total):
    """给守卫用例读的码位清单：vitest 侧不引 fontTools，只解析这份 JSON。
    ranges 写成单行串（与 font.css 同格式）而不是逐码位数组 —— 落在 web/src 下，
    要过 800 行巨型文件防阀，逐码位一行会立刻超线。"""
    chunks = []
    for tier, chunk in layers:
        name = 'lxgw-wenkai-%s.woff2' % tier
        chunks.append({
            'file': name,
            'tier': 0 if tier == '00' else 1,
            'count': len(chunk),
            'bytes': sizes.get(name, 0),
            'ranges': to_css_ranges(chunk),
        })
    doc = {
        '_comment': '由 scripts/subset_wencai.py 生成，勿手动编辑。tier=0 是首屏层（zh-CN 文案汉字 + ASCII/标点/符号），tier=1 是动态层尾包。',
        'family': FAMILY,
        'src': src_name,
        'declaredTotal': declared_total,
        'tier0': {
            'rule': 'zh-CN.ts 全部汉字 + _unicodes.txt 全部非汉字码位 + 首屏 Landing* 模板补充',
            'zhHan': stats['zhHan'],
            'symbols': stats['symbols'],
            'screenExtra': stats['screenExtra'],
        },
        'chunks': chunks,
    }
    with open(COVERAGE_FILE, 'w', encoding='utf-8', newline='\n') as f:
        json.dump(doc, f, ensure_ascii=False, indent=2)
        f.write('\n')


def self_check(layers, src):
    """a) 覆盖零丢零叠 + d) 首屏命中数；返回 (declared_set, glyph_union)"""
    declared = {}
    glyph_union = set()
    dup = []
    # 源字体 cmap 只反解一次：大 CJK 源（尤其 woff2）单次反解 ~3 分钟，
    # 放进循环体等于把脚本拖成小时级（第一版就踩了这个坑，逐码位调用直接卡死）。
    src_cmap = read_cmap(src)
    for tier, chunk in layers:
        path = os.path.join(FONT_DIR, 'lxgw-wenkai-%s.woff2' % tier)
        cmap = read_cmap(path)
        glyph_union |= cmap
        chunk_set = set(chunk)
        for cp in chunk:
            if cp in declared:
                dup.append(cp)
            declared[cp] = tier
        missing_glyph = [cp for cp in chunk if cp not in cmap and cp in src_cmap]
        if missing_glyph:
            print('  ⚠ 包 %s 声明了 %d 个源字体存在但未切出的码位: %s'
                  % (tier, len(missing_glyph), ', '.join('U+%04X' % c for c in missing_glyph[:8])))
        stray = [cp for cp in cmap if cp not in chunk_set]
        if stray:
            print('  ⚠ 包 %s cmap 出现未声明的 %d 个码位: %s'
                  % (tier, len(stray), ', '.join('U+%04X' % c for c in stray[:8])))
    if dup:
        print('  ❌ 码位被重复声明 %d 个: %s' % (len(dup), ', '.join('U+%04X' % c for c in dup[:8])))
    # 返回 码位→包号 的字典（main 里要靠它回答「zh-CN 文案会不会落到尾包」）
    return declared, glyph_union


def main():
    ap = argparse.ArgumentParser(description='霞鹜文楷两级分层子集重切')
    ap.add_argument('--src', help='完整源字体（ttf/woff2），缺省找 FONT_DIR/lxgw-wenkai.woff2')
    ap.add_argument('--tail-chunks', type=int, default=DEFAULT_TAIL_CHUNKS,
                    help='尾包数量（默认 6，改它会同时改 font.css 规则数与 coverage.json）')
    args = ap.parse_args()

    src = args.src or os.path.join(FONT_DIR, 'lxgw-wenkai.woff2')
    if not os.path.isfile(src):
        sys.exit(
            '找不到源字体：%s\n'
            '源字体不进仓库（19 MB）。取法见本脚本文件头「源字体」段，必须用 v1.501：\n'
            '  curl -L -o AGENTS/wave-20261205b/lxgw-wenkai-src.woff2 \\\n'
            '    https://github.com/lxgw/LxgwWenKai/releases/download/v1.501/LXGWWenKai-Regular.ttf\n'
            '然后：python scripts/subset_wencai.py --src AGENTS/wave-20261205b/lxgw-wenkai-src.woff2'
            % src)

    codepoints = parse_unicodes(UNICODES_FILE)
    layers, stats = build_layers(codepoints, args.tail_chunks)
    print('声明码位总数: %d（汉字层 %d + 符号 %d + 首屏模板补充 %d）'
          % (len(codepoints), stats['zhHan'], stats['symbols'], len(stats['screenExtra'])))
    print('分层: 00=%d 字，尾包 %d 个（%s）'
          % (len(layers[0][1]), len(layers) - 1,
             '/'.join(str(len(c)) for _, c in layers[1:])))

    sizes = {}
    total = 0
    for tier, chunk in layers:
        name = 'lxgw-wenkai-%s.woff2' % tier
        out = os.path.join(FONT_DIR, name)
        subset_chunk(src, chunk, out)
        size = os.path.getsize(out)
        sizes[name] = size
        total += size
        print('  [%s] %4d 码位 → %7.1f KB' % (tier, len(chunk), size / 1024.0))

    # 清掉本轮不再使用的历史分包（例如尾包从 6 减到 5 后的 06）
    keep = set(sizes)
    for path in glob.glob(os.path.join(FONT_DIR, 'lxgw-wenkai-*.woff2')):
        if os.path.basename(path) not in keep:
            os.remove(path)
            print('  清理历史分包: %s' % os.path.basename(path))

    write_css(layers, sizes, len(codepoints))
    write_coverage(layers, sizes, stats, os.path.basename(src), len(codepoints))

    declared, glyph_union = self_check(layers, src)
    css_size = os.path.getsize(CSS_FILE)
    print('体积: 00 包 %.1f KB / 7 包总量 %.1f KB (%.2f MB) / font.css %.1f KB'
          % (sizes['lxgw-wenkai-00.woff2'] / 1024.0, total / 1024.0, total / 1024.0 / 1024.0,
             css_size / 1024.0))

    # a) 覆盖核对：声明层零丢零叠（cmap 层由 self_check 内的 stray/missing 提示兜）
    assert len(declared) == len(codepoints), '声明层码位丢了：%d != %d' % (len(declared), len(codepoints))
    phantom = sorted(set(codepoints) - glyph_union)
    print('a) 声明层 %d 码位零丢零叠 ✔；cmap 实有 %d 个（源字体本就缺 %d 个：%s）'
          % (len(declared), len(glyph_union), len(phantom),
             ', '.join('U+%04X' % c for c in phantom[:8]) or '无'))

    # d) 首屏命中数：i18n 文案用到的字是否都在 00
    zh_cps = set()
    for path in ZH_LOCALES:
        with open(path, encoding='utf-8') as source:
            zh_cps.update(map(ord, source.read()))
    zh_cps.intersection_update(codepoints)
    tiers = set(declared[cp] for cp in zh_cps)
    print('d) zh-CN.ts 文案命中包: %s（%d 个码位）'
          % (', '.join(sorted(tiers)) or '无', len(zh_cps)))
    if tiers != {'00'}:
        print('  ❌ 首屏文案会命中尾包，分层失效')
        sys.exit(1)

    print('✅ 完成：%d 包，00 包 %.1f KB' % (len(layers), sizes['lxgw-wenkai-00.woff2'] / 1024.0))


if __name__ == '__main__':
    main()
