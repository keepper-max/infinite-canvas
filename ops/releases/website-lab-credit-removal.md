# 官网首页移除实验室来源与许可提示

## 发布内容

- 新静态目录 `/var/www/shoumiren-site/releases/20261116-site22-lab-credit`，仅含 `index.html`；`/etc/nginx/snippets/shoumiren-homepage.conf` 中首页 `location = /` 的 root 由 `20261113-site21-orbit-textures` 切到 site22，其余 location 未改（`/orbit/`、`/website-news/current.js`、`/laboratory/` 等仍指向原目录）。
- 首页实验室板块删除整段 `<small>非商用教育分享。课件来源：铜匠实验室 / 铜匠十点睡觉，CC BY-NC 4.0；守密人提供栏目整理与播放入口。来源与许可</small>`，保留「进入实验室 · 浏览全部 54 个课件」入口与三张课件卡片。
- 源文件 `website/index.html` 同步删除；`/laboratory/` 页面与 `/laboratory/credits.html` 内容未改。

## 验证

- 只读预检（云助手 `t-qd073aep9aqesjk`）：site21 `index.html` sha256 `55900de5…6063e` 校验通过；snippet 目标 root 块唯一；待删片段在文件中唯一（207 字节）。
- 激活（云助手 `t-qd073aeqbpjp7nk`）：新文件 sha256 `828ff29826217d3df311b7b07b5176ecdcc3d7e1a6e2261fceb65ffa5283cd8f`（23789 字节），与工作区 `website/index.html` 一致；`nginx -t` 通过后 reload；回读 `https://shoumiren.online/` 哈希一致。
- 公网独立回读：首页哈希 `828ff298…cd8f`，不含「非商用教育分享」「铜匠」，保留「进入实验室」与 `#space-roaming`。
- 路由：`/laboratory/`、`/laboratory/credits.html`、`/orbit/`、`/demos/`、`/learn/`、`/ziwei/` 均 200，`/ai-cases/` 仍 401。
- `canvas.shoumiren.online/api/health/ready` 返回 404，属历史激活脚本中的过时路径；`/api/health` 返回 200、画布根域 307 正常，与本次发布无关。

## 回滚

- 备份在 `/root/shoumiren-lab-credit-removal/`：`homepage.before`、`homepage.next`、`homepage.after`、`index.before`、`activation.html`。
- 回滚：先 `cmp` 当前 snippet 与 `homepage.after` 确认无后续改动，恢复 `homepage.before`，`nginx -t` 后 `systemctl reload nginx`；site21 目录未改动，可原样恢复。

## 说明

- 首页不再显示 CC BY-NC 4.0 署名提示，`/laboratory/credits.html` 仍在线但首页不再链接；按用户明确要求执行。
- 部署脚本、预检与激活命令留在 `H:/CodexStorage/deployments/lab-credit-removal/`。
