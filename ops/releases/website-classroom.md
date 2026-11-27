# 守密人在线课堂发布

## 结果

- 公开课堂：https://classroom.shoumiren.online/ 。主页“让技术在真实场景中发挥价值”板块下保留一个在线课堂入口；`/classroom/` 同样跳转。
- Piik固定提交 `e79e658d5f2430e2b40534b1dfe20b2d20d344b0`，源码工作区 `H:/CodexStorage/Piik-classroom`；可重建补丁与新增文件在 `integrations/classroom/`。MIT和依赖许可保留，界面Logo、页签、加载、帮助、导出及多语言品牌替换为守密人；本次提供浏览器授课入口，隐藏原生App下载入口。
- 主页发布基于实时线上版本，保留提示词工作台与知识图谱脚本。主页目录 `/var/www/shoumiren-site/releases/20261127-classroom`，只切换精确首页root并追加课堂CSS与跳转；资讯继续使用原site21目录，内容逐字节不变。发布基线已更新。

## 运行

- 应用服务器通过规定的 `shoumiren-production` SSH入口访问；新增容器 `shoumiren-classroom`，`127.0.0.1:3168`；原站所有已有容器ID保持。
- 独立反向隧道 `shoumiren-classroom-tunnel.service` 将边缘机 `127.0.0.1:19168` 接到应用服务器3168；不改动原有画布或管理隧道。容器和隧道设置开机恢复。
- 应用持久目录 `/opt/infinite-canvas-releases/classroom-20261127/data`；静态二进制在同级 `classroom-server`，SHA256 `05c675d6a5e3af876f0da6f1bc1120dea7d4e273ccfb6c8af4ac551885a87700`。MIT许可与Go依赖说明随二进制保存。
- 环境：`PIIK_ENV=production`、`PUBLIC_BASE_URL=https://classroom.shoumiren.online`、`STUN_URLS=stun:stun.cloudflare.com:3478`、SQLite持久化。沿用上游每间最多20名观看者，不新增超时或容量策略；未设置站点公共密码，原房间邀请/密码策略保留。没有接入画布账号或计费。
- 新DNS A记录 `classroom` 指向现有边缘入口，记录ID `2126141808358123520`；独立HTTPS配置 `/etc/nginx/sites-available/shoumiren-classroom`，证书由现有certbot维护。只代理HTTP/信令，媒体走P2P；未启用SFU。

## 验证

- 前端构建与类型检查通过；现有翻译、页签标题与媒体路由回归共99项通过。
- 公网HTTPS、健康检查、Logo加载、课堂创建201、邀请同源检查、学生课堂页WebSocket「服务器已连接」通过；来源选择面板可达，没有代替用户操作浏览器屏幕/麦克风权限。
- 1440附近桌面及390宽手机页面无横向溢出；老师/学生页面可见文案无Piik。证据目录 `H:/CodexStorage/deployments/classroom-20261127/`。
- 原学习中心、AI学院、科技树、实验室、太空漫游、提示词工作台、紫微页面正常；案例库仍401、紫微源码仍404、无效命盘422及 `ZIWEI_INVALID_CHART` 正常；画布health正常，资讯未变化。
- 尚未验证真实屏幕采集、麦克风/课件音频、跨设备跨网络媒体和20人并发。校园网或禁用UDP的网络可能无法建立P2P媒体，需要实测后决定SFU部署；不能以信令已连接代替音视频已验证。

## 备份与回滚

边缘备份 `/root/shoumiren-classroom-20261127/` 包含 `homepage.before`、`main.before`、`index.before`、`homepage.after`、新旧课堂配置与证书续期配置备份。主页上线哈希 `a8af22f7a6e7e1f045fb334f820638a72bbc35387912041d3eb50d2a3debfaca`；snippet哈希 `e53f1c77f8587d40d91a103bc1885c3f49c43edce58bc2854a5dc765e2270642`。

回滚首页前，先比较当前snippet与`homepage.after`一致，再原子恢复`homepage.before`，执行`nginx -t`及reload；资讯目录未迁移。课堂可单独停止新容器及新隧道、移除新增课堂站点的enabled符号链接后检查并reload，保留证书、发布目录和SQLite数据。DNS仅操作本次新增记录，勿改其他记录。未执行回滚。

未commit、push、建分支；其他工作区改动保留。检查TODO并记录实际待人工验收的音视频部分。

## 入口位置调整

按用户截图，将在线课堂收敛为项目实践板块下的一条独立通道（现有项目卡片之后、企业案例库入口之前）；移除此前导航、首屏及页脚的重复课堂入口，撤下独立大板块，课堂服务不变。首屏次按钮恢复“联系合作”。

仅发布首页HTML和课堂入口CSS至 `/var/www/shoumiren-site/releases/20261127-classroom-entry`，资讯路径与其他路由不改。当前首页SHA256 `213f8ab236a0a1147c6219577eae3fab43b10d12861921d0742ceff3ec301259`；snippet SHA256 `25e7d903e492415722cffdb8ca41243ec6c7ec28ff73801b5c45adae928ad88f`。备份在边缘 `/root/shoumiren-classroom-entry-move-20261127/`；回滚前比较`homepage.after`，再恢复`homepage.before`并执行Nginx检查与reload，保留新目录。首次切换因目录权限返回404时自动恢复，修正目录755后已重新切换并通过公网文件哈希检查。

## 紫微同款项目卡片

按用户截图进一步调整为与紫微排盘相同的 `project-card`，插入紫微卡片之后；桌面两列下位于紫微右侧，窄屏按现有项目卡片规则堆叠。复用原卡片样式，包含课堂实际界面、分类、标题、简介、使用方式、已有能力、体验说明和进入课堂链接；移除下方横条入口与CSS引用。独立 `website/classroom-card.js` 在原主页脚本后执行，保留原主页脚本及所有已有项目卡片。截图素材为本轮已验收的真实课堂界面，压缩为 `website/assets/classroom/cover.webp`。

静态发布目录 `/var/www/shoumiren-site/releases/20261127-classroom-card`，仅新增脚本、封面与首页；首页SHA256 `cbb1693ad51f18a0ff3740272414713b38a7a5ada76c1be346dcdf7b95a73185`，snippet SHA256 `250eac63203fcc2c5a0655458711bc607edcf2d4cac6d9fc8349a5239646f359`。边缘备份 `/root/shoumiren-classroom-card-20261127/`，回滚前对比当前snippet与`homepage.after`，恢复`homepage.before`后检查并reload。资讯、课堂服务和其他路由不改；旧横条CSS资源保留以支持回滚。
