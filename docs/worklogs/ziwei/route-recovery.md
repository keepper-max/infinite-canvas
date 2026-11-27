# 官网紫微解读路由恢复

## 根因与范围

公网 POST `/api/website/ziwei/interpret` 返回普通平台API的404 / NOT_FOUND / 接口不存在。物理服务器的紫微容器仍在运行，内部healthz正常；最近部署的 `infinite-canvas-web:wangsu-size-dc5085e568ac` 缺少专用Nginx路由，官网请求落入通用 `/api/`。仓库nginx.conf已有该路由，但增量镜像继承了旧Web配置，因此普通健康检查没有发现功能丢失。

## 修复

- 先从当前运行容器备份配置，只插入紫微exact路由，nginx测试/reload后公网无效命盘返回预期422，不消耗次数。
- 以当前网宿Web镜像为基础，仅替换Nginx配置生成 `infinite-canvas-web:ziwei-route-20261124`；备份生产canonical后仅修改web镜像并重建Web，正式运行配置同步为新镜像。API、Worker、Agent、AutoCut和紫微服务容器ID均未变化。
- 添加 `ops/check-website-ziwei-route.sh`：候选镜像必须包含专用转发；公网无效命盘必须返回ZIWEI_INVALID_CHART/422。前者接入生产部署切换前，后者接入健康检查（存在紫微容器时启用，包括已停止的容器），增量发布也需执行，规则已记入AGENTS。
- 密钥、IP HMAC、Redis记录、24小时2次策略及模型均未改变，没有重置访客额度、修改数据库或重启任务服务。

## 验证

- 旧网宿Web镜像被新镜像检查正确拒绝，新镜像通过；公网路由在Web真正重建后仍返回预期422。
- Nginx实际配置测试、Web健康、原API readiness通过；新镜像固定配置SHA256为 `1764c8b9acc89dd80447cb8ef34f188a15c36790aac9d3af173c3e82d4d44c98`。
- 浏览器从真实官网生成示例命盘并调用一次 `deepseek-v4.1-flash-1017`，返回2316字、测试出口尚余1次；同请求重发结果复用，保存刷新恢复正常，无跳转或pageerror。未执行第二次新的模型调用。
- 无应用业务代码变更，未执行整套应用构建/全量测试；只构建包含Nginx改动的镜像，并完成负向/正向路由检查与实际业务验证。没有再次做24小时限额耗尽测试，计次实现未改变。

## 备份与维护

生产备份位于 `/opt/infinite-canvas-releases/ziwei-route-fix-20261124`。`web.before`为故障时配置，`web.next`为修复配置；`canonical.before.private.json`是切换前运行配置，含私有环境信息，禁止打印或公开。持久化脚本保留原镜像并校验配置归属，失败恢复原Web后重新应用修复路由。当前canonical SHA256为 `6a113a0da55d1afcad10da36e64e44a8bbbfc2111aa58e60411f36045958073c`。

本地证据位于 `H:/CodexStorage/deployments/ziwei-repair-20261124/`，浏览器结果位于其browser目录。原网宿补丁回滚有配置归属检查，会拒绝覆盖此次新canonical；如需回退该补丁，须先核对当前Web镜像与紫微路由，不能跳过检查盲覆旧配置。

未commit、push或建分支；未修改官网静态发布基线和工作区其他任务。TODO已核对，本修复无新增未完成事项。
