# 网宿参考图 Base64 直传

本记录为初始直传补丁，现已由 `wangsu-size-dc5085e568ac` 替代；当前实际网关上限为30MiB并启用像素一致的无损压缩，详见 `wangsu-size-lossless.md`。以下64MB等内容仅记录初始阶段，不能作为当前网宿配置依据。

## 方案

用户取消 OSS，选择无需新云服务的参考图直传方案；原 OSS 暂存实现、配置和测试已撤下，未创建云资源。用户接受完整请求 64MB 上限；超限在调用模型前拒绝，不自动压缩或回退原公网下载。

JobExecutor 在项目/素材权限与型号校验后调用 WangsuProvider.prepare，再进入供应商 dispatching 状态。准备阶段仅将实际使用的存储图片转换为 Data URL，保留角色、顺序与原内容；同次准备只读取一次相同存储键。移除副本引用的 storageKey，避免原生适配器重签回 MinIO；不改持久化原请求或原始资产。视频、音频和外部引用沿用既有行为。

完整原生请求通过同一个 videoRequestBody 构造器生成并按 UTF-8 检查；已知图片大小明显超限时先取消内部下载，避免无谓分配大缓冲。准备失败或取消在派发前结束，不盲重发、不冒充已被供应商接受；已生成/失败旧任务和账本记录保持原状态。供应商回显的 Data URL 从错误详情中脱敏。

## 验证与部署状态

- 用户上线后自行生成的 `b2ecf4b5-f6dd-4932-bb6f-251677805ac6` 被网宿 HTTP 400 拒绝：`read request body failed:http: request body too large`，没有供应商任务号。40.8MB请求虽低于原生64MB文档上限，网宿实际网关仍拒绝；实际网关上限尚未核实，不能声称直传已经可用，也不能将失败判为免费。
- 画布三个 loading 视频节点分别仍引用旧任务 `095a05dd-7cf9-4ed9-9963-d754ef928712`、`e6ca3564-bdac-49d5-b55d-ca72591065c5`、`b2ecf4b5-f6dd-4932-bb6f-251677805ac6`，三笔后台均failed且node_key均为原节点，副本没有新生成任务。复制/粘贴目前会继承全部metadata，而实时事件只按原nodeId更新，解释了副本持续转圈。此轮只读排查，未回写生产节点或重发任务。

- 113 项本地隔离回归、API typecheck 与隔离构建通过；覆盖图片内容一致性、角色顺序、重复读取、原图不变、超限及 UTF-8 计算、未提交失败/取消、错误脱敏、图片/视频/计费既有回归。
- 发布制品位于 `H:/CodexStorage/deployments/wangsu-inline`，以实际源码内容哈希标识，基于当前已提交源和本次六个模块构建；不携带其他工作区变更，没有新增迁移或运行依赖。代码尚未提交或推送。
- 已部署 `wangsu-inline-e4bdb63858d1`：API/Worker 镜像各113项Linux回归通过，切换前无活跃任务，Worker ready、两个生产域名 readiness 均200，容器零重启、无OOM；Web、Agent、AutoCut和原素材存储未替换，无新增迁移。
- 最近13图失败任务只做本地请求准备：13张全部为Data URL，完整JSON 40,794,913字节、准备耗时1,223ms，保持10秒/480p/16:9参数，未向网宿提交。
- 生产备份 `/opt/infinite-canvas-backups/wangsu-inline-20261120T145520Z`：dump 39,585,853字节，SHA-256 `98d01255ec46b407932514470be3119b115aa1489ef3e01436b12102fb687ceb`；100表隔离恢复内容哈希一致，恢复容器已停止，保留备份。
- 回滚预检已通过：`python3 /opt/infinite-canvas-releases/wangsu-inline-upload/activate.py --rollback`。脚本先校验当前配置与镜像仍属于本次变更，仅恢复原API/Worker和配置，不回滚数据库或删除资产。
- 用户选择先部署、自行生成验证；本轮收费模型调用0次，不宣称网宿真实生成已通过。旧失败任务及待核费状态不回写，用户应新建生成任务验收。

参考：https://docs.volcengine.com/docs/ark/create-video-generation-task-api?lang=zh
