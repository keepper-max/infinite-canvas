# 天罡完整生成模型目录

已部署 `tiangang-all-fa9cb084fc6d`，目录共57个具名型号（原有1个，本轮新增56个）。工作区范围构建，未提交或推送；没有将其他任务改动打入发布包。

## 范围与行为

- 用户确认仅图片、视频、聊天；向量与重排不扩展。仅系列标签、缺少具体ID的三类条目不伪造模型ID。
- 26个公开费率型号默认启用：20个聊天、5个Seedance、1个MiniMax H3；31个文档具名但公开市场缺报价型号默认停用并标待核价（22旧聊天、5图片、4万相）。已有管理员启停选择不因刷新重置。
- 7种协议独立适配：标准Chat、Seedance原生、Seedream同步图片、通用异步图片、通用异步视频、MiniMax、Wan3；新异步任务ID持久化协议路由，旧Seedance任务ID保持原样。未暴露文档以外的模型名称，未扩大到H3再生成、Context-IR或Wan文件/网页工作流界面。
- Chat使用文档标准地址api.tiangangaitp.com，多媒体使用api-ml.tiangangaitp.com；服务端可通过TIANGANG_CHAT_API_BASE_URL覆盖Chat地址。现有服务端密钥引用沿用，不写入源码。
- 公开直客费率快照支持Seedance型号/分辨率/参考视频分档、聊天上下文档位/分时/缓存以及H3实际输出秒数/输入视频秒数/图片数计量。费用仍是公开费率计算成本，不冒充供应商账户实际扣款；缺用量、无法归属的显式缓存写入或精度下非零费用继续待核账。
- 保留既有5/10秒生成选项；Wan2.2按文档仅保留5秒。未新增运行时超时、重试、请求大小或并发上限；未沿用网宿30MiB/参考图Base64策略。非Ark任务无文档取消接口，不臆造DELETE，使用既有本地取消和账单核验。

## 验证

本地与候选API/Worker各134项相关检查通过，覆盖57目录/参数编译、默认停用与管理员覆盖保留、协议派发和Worker重启后查询、失败/未知状态、文本/图片结果、费率计算和原网宿/火山稳定流程；API/Web类型及构建通过。生产100表备份恢复哈希一致；隔离数据库目录试写确认其他供应商和活动渠道未变，26启用路线可编译，旧Seedance价格保持。

生产后台实读57个、启用26个，公开模型为20聊天/6视频；新异步图片、MiniMax、Wan3查询不存在任务均返回100100并由适配器明确拒绝，不无限排队。双域新HTML/健康、紫微候选/公网路由、部署文件哈希与回滚预检通过，Agent/AutoCut镜像保持。本轮无付费生成；真实模型权限、结果、参数组合与供应商账户扣款由用户验收。

证据目录：H:/CodexStorage/deployments/tiangang-all-models。公开市场原始详情、费率、文档、模型清单、构建与回归、部署/live-verification.json均留存；生产私有配置和备份受保护，凭据不进入仓库。

## 型号清单

### 已核价默认启用

- `doubao-seedance-2-5-260628` — video / seedance
- `doubao-seedance-2-5-flash-261115` — video / seedance
- `doubao-seedance-2-0-mini-260615` — video / seedance
- `doubao-seedance-2-0-fast-260128` — video / seedance
- `doubao-seedance-2-0-260128` — video / seedance
- `MiniMax-H3` — video / minimax
- `deepseek-v4.1-flash-1017` — text / chat
- `glm-5.3` — text / chat
- `qwen4-max` — text / chat
- `kimi-k3.1-pro-highspeed` — text / chat
- `kimi-k3.1-pro` — text / chat
- `deepseek-v4.1-flash` — text / chat
- `glm-5.3-flash` — text / chat
- `qwen3.8-27b` — text / chat
- `deepseek-v4-pro-0813` — text / chat
- `deepseek-v4-pro` — text / chat
- `qwen3.8-max` — text / chat
- `deepseek-v4-flash-0731` — text / chat
- `kimi-k3` — text / chat
- `glm-5.2` — text / chat
- `kimi-k2.7-code` — text / chat
- `qwen3.7-plus` — text / chat
- `qwen3.7-max` — text / chat
- `deepseek-v4-flash` — text / chat
- `kimi-k2.6` — text / chat
- `minimax-m2.5` — text / chat

### 待核价默认停用

- `wan3.0-video` — video / wan3
- `wan3.0-video-prime` — video / wan3
- `Wan2.2-T2V-A14B` — video / async-video
- `Wan2.2-I2V-A14B` — video / async-video
- `doubao-seedream-5-0-pro-260628` — image / image
- `doubao-seedream-5-0-flash-260915` — image / image
- `Qwen-Image` — image / async-image
- `Qwen-Image-Edit-2509` — image / async-image
- `Z-Image-Turbo` — image / async-image
- `Qwen2.5-7B-Instruct` — text / chat
- `Qwen2.5-32B-Instruct` — text / chat
- `Qwen2.5-72B-Instruct` — text / chat
- `Qwen2.5-VL-7B-Instruct` — text / chat
- `Qwen2.5-VL-32B-Instruct` — text / chat
- `Qwen2.5-VL-72B-Instruct` — text / chat
- `Qwen3-14B` — text / chat
- `Qwen3-32B` — text / chat
- `Qwen3-235B-A22B` — text / chat
- `Qwen3-235B-A22B-Instruct-2507` — text / chat
- `Qwen3-Coder` — text / chat
- `QwQ-32B` — text / chat
- `DeepSeek-v3` — text / chat
- `DeepSeek-V3-Fast` — text / chat
- `DeepSeek-R1` — text / chat
- `DeepSeek-R1-0528` — text / chat
- `DeepSeek-Prover-V2` — text / chat
- `Kimi-K2` — text / chat
- `Kimi-K2-0905` — text / chat
- `GLM-4.5` — text / chat
- `GLM-4.5V` — text / chat
- `GLM-4.6` — text / chat

