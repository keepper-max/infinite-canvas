# 官网百度站点验证

官网首页 `<head>` 添加百度站点验证标签 `codeva-uyPU8ZqTwD`，代码提交 `29d31991`。

- 在官网边缘静态入口原子更新 `/var/www/shoumiren-site/releases/20261201-cut-entry/index.html`，保留页面其余内容；未调整 Nginx 配置或应用容器。
- 备份：`/root/shoumiren-baidu-20261201T082601Z/index.before`；同目录保留 `homepage.before`。回滚时将首页备份复制为同目录临时文件，设为 644 后原子替换 `index.html`，并恢复资讯发布基线中的首页哈希。
- 首页 SHA256：`84566cb81bc2f3ceb35b26ff4db099761bc62152ff9d68ee89f84d7cd999d55c`；snippet 未变化，已同步资讯发布基线。
- 根域名与 `https://www.shoumiren.online/` 公网请求均返回 200，www 跳转到根域名；最终 HTML 哈希与候选完全一致，标签在 head 内且仅出现一次。
- TODO 无对应待办需移动，待验证记录已更新。静态标签变更无需构建，未执行主画布构建或测试；百度平台最终验证待用户点击。
