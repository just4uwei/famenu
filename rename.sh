#!/usr/bin/env bash
#
# rename.sh - 把模板占位符批量改成新工程的名字。拷贝模板后第一件事就是跑它。
#
# 用法（在新工程根目录）：
#   bash rename.sh <name> [显示名] [端口]
#
# 例：
#   bash rename.sh crm 客户管理 8082
#
# 替换规则：
#   myapp     -> <name>          （二级地址名/服务名/用户名/目录名/库名，全靠它派生）
#   MYAPP     -> <NAME>          （环境变量前缀，如 MYAPP_DATA -> CRM_DATA）
#   我的系统  -> <显示名>
#   端口      -> project.json 的 service.port / gateway.prefix / env.PORT 同步更新
#
# 跑完请自查 `grep -rn myapp .`（应无残留），然后 npm run selftest。
#
set -euo pipefail

NEW_NAME="${1:-}"
NEW_DISPLAY="${2:-}"
NEW_PORT="${3:-}"

if [[ -z "$NEW_NAME" ]]; then
    echo "用法: bash rename.sh <name> [显示名] [端口]" >&2
    echo "  name 规则：小写字母开头，只含小写字母/数字/连字符，2-31 字符，全机唯一" >&2
    exit 1
fi
if ! [[ "$NEW_NAME" =~ ^[a-z][a-z0-9-]{1,30}$ ]]; then
    echo "name 非法：'$NEW_NAME'。须小写字母开头、只含小写字母/数字/连字符、2-31 字符。" >&2
    exit 1
fi
if [[ "$NEW_NAME" == "myapp" ]]; then
    echo "别用 myapp，那是占位符本身。" >&2
    exit 1
fi
[[ -z "$NEW_DISPLAY" ]] && NEW_DISPLAY="$NEW_NAME"
# MYAPP_DATA -> CRM_DATA：大写并把连字符换成下划线（环境变量名不能带连字符）
NEW_UPPER="$(echo "$NEW_NAME" | tr 'a-z-' 'A-Z_')"

if [[ ! -f project.json ]]; then
    echo "当前目录没有 project.json，请在新工程根目录运行。" >&2
    exit 1
fi

echo "==> myapp -> $NEW_NAME ｜ MYAPP -> $NEW_UPPER ｜ 我的系统 -> $NEW_DISPLAY"

# 待替换的文本文件（排除 .git / data / 本脚本自身）
FILES="$(find . -type f \
    ! -path './.git/*' ! -path './data/*' ! -path './node_modules/*' \
    ! -name 'rename.sh' \
    \( -name '*.js' -o -name '*.json' -o -name '*.md' -o -name '*.sh' -o -name '*.html' -o -name '*.css' \))"

for f in $FILES; do
    sed -i \
        -e "s/myapp/$NEW_NAME/g" \
        -e "s/MYAPP/$NEW_UPPER/g" \
        -e "s/我的系统/$NEW_DISPLAY/g" \
        "$f"
done

if [[ -n "$NEW_PORT" ]]; then
    if ! [[ "$NEW_PORT" =~ ^80[8-9][0-9]$ ]] || (( NEW_PORT < 8081 || NEW_PORT > 8099 )); then
        echo "端口 $NEW_PORT 不在约定段 8081-8099" >&2
        exit 1
    fi
    echo "==> 端口 8082 -> $NEW_PORT"
    sed -i -e "s/8082/$NEW_PORT/g" project.json
fi

echo "==> 完成。自查："
if grep -rn --exclude=rename.sh -e myapp -e MYAPP -e 我的系统 . 2>/dev/null | grep -v '^\./\.git/'; then
    echo "    ^ 上面还有占位符残留，手工处理" >&2
else
    echo "    无占位符残留 ✓"
fi
PORT_NOW="$(node -e "process.stdout.write(String(require('./project.json').service.port))" 2>/dev/null || echo 8082)"
cat <<EOF

下一步：
  1. 改 project.json 的 version / description，确认 service.port=$PORT_NOW 未与他人冲突
     （台账：ssh root@47.96.140.240 'ls /etc/nginx/apps/'）
  2. npm run selftest        # 骨架自检
  3. npm start               # 本地跑起来，浏览 http://127.0.0.1:$PORT_NOW/api/health
  4. 写业务：src/http/routes/ 加路由，src/store/ 加数据层，selftest.js 补断言
  5. 删掉示例：src/http/routes/example.js、src/store/items.js 及对应挂载与文档
  6. 上线：见 deploy/README.md
EOF
