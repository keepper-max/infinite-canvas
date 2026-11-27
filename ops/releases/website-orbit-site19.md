# 官网太空漫游去除开源署名

## 发布内容

- 新静态目录 `/var/www/shoumiren-site/releases/20261113-site19-orbit`，`/etc/nginx/snippets/shoumiren-homepage.conf` 的首页根、资讯别名、`/orbit/` 根与 `/orbit-section.css` 四处路径切到 site19，其余配置未改。
- `/orbit/` 顶栏移除 GitHub 源码入口（连同 `.github-link` 样式与手机端“更多”面板搬运项）；署名弹窗改为「三维可视化代码按 Apache-2.0 许可使用，许可与修改说明」。
- `/orbit/` 品牌由 ORBIT 改为「太空漫游 / 三维宇宙探索」，加载页字标、设置弹窗眉题（PREFERENCES）、`meta description` 一并去掉 ORBIT。
- 首页太空漫游板块去掉「基于开源项目 ORBIT」署名与 ORBIT 字样：kicker 改为 `EXPLORE THE UNIVERSE`，仅保留「天体比例、轨道及部分场景为科普示意」，封面 alt 改为「太空漫游三维宇宙界面预览」。
- 板块封面图 `orbit/cover.jpg` 换为新版界面截图（旧图仍带 ORBIT 字标与旧顶栏）。

## 验证

- 云助手命令 `t-qd072zm3ilxxnuo`（staging）与 `t-qd072zm4m3vmvi8`（激活）均为 Success；staging 校验归档 10 项、8 个公开文件哈希与旧 snippet/主配置哈希后才解包。
- 激活脚本自带失败回滚（snippet 还原 + reload）；`nginx -t` 主配置与测试配置均通过，reload 后按哈希逐项回读：首页、`/orbit-section.css`、`/orbit/`、LICENSE、NOTICE、CREDITS.md、THREE-LICENSE.txt、cover.jpg。
- 线上检查：首页与 `/orbit/` 不再含 `ORBIT`、`github-link`、`基于开源项目`；`/website-news/current.js` 与激活前逐字节一致；`/learn/`、`/ai-courses/`、`/lab/polytech-tree/`、`/laboratory/` 正常；`/orbit/src/app.js`、`/orbit/package.json`、`/orbit/public-files.json` 仍 404，`/ai-cases/` 仍 401，紫微源码 404 与无效请求 422 通过。
- 封面更新命令 `t-qd072zmfut9ea68`：哈希校验后安装，线上 `/orbit/cover.jpg` 回读为新哈希。
- 1920×1080 与 1440 宽截图核对品牌、顶栏、板块文案与新封面；证据在 `H:/CodexStorage/deployments/orbit-site19/`。

## 回滚

- 备份 `/root/shoumiren-orbit-site19/`：`homepage.before`、`main.before`、`homepage.next`、`manifest.json`、`release.tgz`，以及 `index.before`、`news.before`；封面旧图在 `/root/shoumiren-orbit-site19-cover/cover.before`。
- 手工回滚：先 `cmp` 当前 snippet 与 `homepage.after`（在 `/root/shoumiren-orbit-site19/homepage.after`），确认无后续改动；恢复 `homepage.before`，`nginx -t` 后 reload，site19 目录保留不删。资讯继续由 `news-current.js` 提供，回滚不迁移资讯。

## 说明

- 只移除界面署名与外链，`LICENSE`、`NOTICE`、`CREDITS.md`（含纹理 CC BY 4.0）仍随 `/orbit/` 发布，属 Apache-2.0 的合规要求，不能一并删除。
- `window.ORBIT`、`window.ORBIT_ASSETS` 等 JS 全局名保留，仅存在于脚本，不出现在页面文案；如需彻底改名需同步源码与测试。
