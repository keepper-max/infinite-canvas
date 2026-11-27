# 官网首页移除案例库来源提示

## 发布内容

- 新静态目录 `/var/www/shoumiren-site/releases/20261116-site23-case-credit`，仅含 `index.html`；`/etc/nginx/snippets/shoumiren-homepage.conf` 中首页 `location = /` 的 root 由 site22 切到 site23，其余 location 未改。
- 首页「让技术在真实场景中发挥价值」板块删除 `<small>公开来源研究资料，非我们的客户名单；案例库沿用原有访问保护。</small>`，保留「也想了解更多行业如何应用 AI？」文案与「查阅企业 AI 案例库」入口。
- 源文件 `website/index.html` 同步删除；`/ai-cases/` 访问保护未改。

## 验证

- 激活（云助手 `t-qd073afvli1f6kg`）：新文件 sha256 `05ede0f08102fc2df7c220a2d52adf1ba8bfb52d98b3612ad60efbf0d8499ca0`（23684 字节，删除 105 字节），与工作区 `website/index.html` 一致；`nginx -t` 通过后 reload；回读 `https://shoumiren.online/` 哈希一致。
- 公网独立回读：首页哈希 `05ede0f0…9ca0`，不含「公开来源研究资料」「非我们的客户名单」「非商用教育分享」，保留「查阅企业 AI 案例库」与实验室板块。
- 路由：`/ai-cases/` 401，`/laboratory/`、`/demos/`、`/learn/`、`/ziwei/`、`/orbit/` 均 200。

## 回滚

- 备份在 `/root/shoumiren-case-credit-removal/`：`homepage.before`、`homepage.next`、`homepage.after`、`index.before`、`activation.html`。
- 回滚：`cmp` 当前 snippet 与 `homepage.after` 确认无后续改动，恢复 `homepage.before`，`nginx -t` 后 reload；site22 目录保留原样。
