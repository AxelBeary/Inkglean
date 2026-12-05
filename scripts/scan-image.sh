#!/usr/bin/env bash
# ============================================
# 拾绘 Inkglean · 镜像漏洞扫描 / 门禁
# 用法：bash scripts/scan-image.sh [镜像]        默认 ${INKGLEAN_IMAGE:-commission-web:latest}
#       bash scripts/scan-image.sh --no-gate    只出报告，不因 critical 失败
# 退出码：0 通过 / 2 有"可修复的 critical"（门禁不过） / 1 环境问题
# ============================================
# 为什么用 docker scout 而不是 trivy：
#   1) Docker Desktop 自带、与 GUI 里那个"Vulnerabilities (126)"同一个引擎，数字不会两套口径；
#   2) 免登录（本机已 docker login 过 Docker Hub），CI 侧要账号才跑得动，故门禁默认落在本机/运维机。
# 判读纪律（别只看总数）：
#   · --only-fixed：滤掉上游没有修复版本的，剩下的才是"今天能动手"的；
#   · --only-base：只算基础镜像的账，用来分清"该换 base"还是"该升应用依赖"；
#   · 纯计数没有意义——镜像内 npm CLI 这类运行期不执行的包会灌水（2026-12-05 实测 46/126 属此类）。
set -uo pipefail

GATE=1
IMG=""
for a in "$@"; do
  case "$a" in
    --no-gate) GATE=0 ;;
    -h|--help) sed -n '2,12p' "$0"; exit 0 ;;
    *) IMG="$a" ;;
  esac
done
IMG="${IMG:-${INKGLEAN_IMAGE:-commission-web:latest}}"
OUT_DIR="${SCAN_OUT_DIR:-AGENTS/temp/scout}"
mkdir -p "$OUT_DIR"

command -v docker >/dev/null 2>&1 || { echo "✗ 找不到 docker"; exit 1; }
docker image inspect "$IMG" >/dev/null 2>&1 || { echo "✗ 本机没有镜像 $IMG（先 build 或 pull）"; exit 1; }
docker scout version >/dev/null 2>&1 || { echo "✗ docker scout 不可用（Docker Desktop 自带；CLI 版需另装）"; exit 1; }

STAMP=$(date +%Y%m%d-%H%M%S)
SAFE_NAME=$(echo "$IMG" | tr '/:' '__')

echo "══ 镜像漏洞扫描：$IMG ══"
echo
echo "── 1) 全貌（含基础镜像对照与 policy） ──"
docker scout quickview "$IMG" || true
echo
echo "── 2) 可动作清单：有修复版本的 critical / high ──"
docker scout cves --only-fixed --only-severity critical,high "$IMG" || true
echo
echo "── 3) 存档（机器可读，便于前后 diff） ──"
SARIF="$OUT_DIR/${SAFE_NAME}-${STAMP}.sarif"
if docker scout cves --format sarif --output "$SARIF" "$IMG" >/dev/null 2>&1; then
  echo "  ✓ $SARIF"
else
  echo "  ⚠ sarif 导出失败（不影响门禁结论）"
fi
echo

if [ "$GATE" = 0 ]; then
  echo "结论：--no-gate，只出报告。"
  exit 0
fi

echo "── 4) 门禁：只拦「有修复版本的 critical」 ──"
if docker scout cves --exit-code --only-fixed --only-severity critical "$IMG" >/dev/null 2>&1; then
  echo "  ✓ PASS：没有可修复的 critical"
  exit 0
else
  echo "  ✗ FAIL：存在可修复的 critical —— 先刷新基础镜像（docker build --pull）或升依赖，再复扫"
  echo "    （未修复项不在门禁内：拦了也修不了，只会逼人绕过门禁）"
  exit 2
fi
