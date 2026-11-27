# 验证进度

- 生产只读网络探测完成：3 轮 /6 个接口请求，无推理费用。
- 真实续跑 HTTP 200，原 Run completed，未创建新 Run；短时会话 finally 撤销。
- 未进行任何部署、生产配置更改或数据库结构修改。
- 35 项专项测试通过：7 连接、7 时钟、18 流边界、1 SDK 协议、2 账单；TLS 用例包含新连接复用及错误主机证书拒绝。
- 3 项真实 PostgreSQL/HTTP 集成通过：10 类预检/推理场景、断流核查、JobService/Executor/积分；全部为本地测试替身，无真实供应商调用。
- 后端构建成功，制品在 H:/CodexStorage/shoushou-ds-stability/candidate-dist；未改写生产运行文件。
- Linux 生产 Node22 的独立合成连接测试通过 6 项、TLS 证书用例跳过；本地 Node24 的 TLS 测试确实执行且通过。原 HEAD 同用例为 [false,false,false] 失败，候选为 [false,true,true] 通过。
- 精确费用核验：本轮唯一真实推理 Job252efa58…，3105/247 Token，供应商 USD0.00005600、CNY0.00038080、平台1积分；唯一账单，预留释放。原 Run 总计2积分包含先前的1积分。
- 额外只读工具验收在创建会话前发现账号已有新的未结束 Run，因此拒绝发起；未取消用户任务，未新增该测试的推理费用。
- 新 Run08ef545c…（非本轮测试脚本创建）已查到唯一原账单：quota14、1209/203 Token、供应商 use_time2秒；网站流收至60秒仍无完整结束/用量帧。保留12积分预留，无自动核销、重发或退款。
- 所有新增测试会话均在 finally 撤销；外部 H 盘 private 文件不入库。

## 再次线上只读复测

- 使用实际运行的 Node22 Worker 模块，连续3轮并行价格/账单预检均通过：3511ms、9877ms、15002ms，全部HTTP200，未调整配置或替换运行源码。
- 第二轮账单响应头到达后仍约5.4秒才读完；第三轮价格约15秒完成。短时可用性改善，仍有波动，不能作为完整流或长期稳定性验收。
- 本次新增推理0次、费用0；原专用账号仍有08ef545c… awaiting_manual_review、12积分预留，未关闭、重发或更改其账单。完整付费复测尚未进行。
- 测试元数据：H:/CodexStorage/shoushou-ds-stability/artifacts/retest-20261027.log。工作区另有自动剪辑改动，全部保留，本次未提交、推送或部署。

## 明确授权后的完整付费验收

- 用户批准结束旧待核查任务08ef545c…，保留消息、账单及12积分预留后继续一次验收。
- 操作前完成一致性只读备份：private/before-acceptance-20261027.json，数据SHA256为5a4ecb2617ef841fea9e1666e27e8aee3efa51a9b77ab40e95e5d70df08aff32；已核验13节点/9边及原任务作用域。
- 正式HTTP取消成功，旧任务cancelled；原消息与Job完整哈希未变，取消前后积分账户相同，旧manual_review账单与12积分预留保留。审计已记录明确授权、备份哈希和本轮预算。
- 新Run8988ddf3…，稳定operationId为ac52cafc-7d5b-459d-b071-b571a5692826，仅一次启动；单Run90积分预算约束本轮费用，总供应商预算仍¥1。短时认证会话finally撤销。
- 意图轮635/165 Token、完整finish/usage/DONE、实际费用¥0.00012240、1积分；第二轮4194/24 Token、完整tool_calls/usage/DONE、实际费用¥0.00039440、1积分。
- get_canvas_state真实完成一次，读取revision15、13节点、9边；未执行其他工具。
- 第三轮准备生成最终答复时，价格预检约21.48秒失败，账单预检已完成；未提交第三次推理，Job rejected，0 Token/0费用，预留释放。Run暂停为AGENT_PREFLIGHT_FAILED；按失败先核查规则停止，没有自动重试、续跑或新建第二任务。
- 本次供应商合计¥0.00051680、平台2积分；加此前受控实测¥0.00038080，累计¥0.00089760，小于¥1。每Job唯一usage记录，全部已结算/释放，新Run预留0；旧任务12积分预留不混同于新测试费用。
- 画布canvas/nodes/edges完整数据哈希前后均为002ca7e69a47166ffcad028614fea84adac0f1d39c1b86d06efd508d2451477c，不只核对数量。
- 结论：真实推理、只读工具及精确账单部分通过；完整“读取后最终回答”与稳定性未通过。测试使用实际现网代码，未部署本地TLS补丁，不宣称本地补丁效果已经生产验证。
- 完整元数据见artifacts/acceptance-20261027.log、monitor-acceptance-20261027.log和final-audit-20261027.log；备份含原文，仅存private，不入库。

## 结束全部旧核查任务后再次测试

- 用户明确要求结束全部核查任务并再启动一次；作用域为本轮专用验收账号，不操作其他用户。核查时旧awaiting_manual_review任务已结束，唯一未结束项是8988ddf3…暂停测试。
- 操作前备份private/before-retest2.json，SHA256 aeca57693328a3cfa4c355a5edbef0843946b3c5bc38b86db582f8e2e537f2f4。首次备份查询误按model_jobs不存在的id排序，报错后停止，修正只读排序后备份成功；失败尝试未执行生产写入。
- 正式API结束8988ddf3…，确认未结束核查任务为0；历史Job/消息哈希及积分账户完全一致。既有08ef545c…等已取消任务的manual_review账单与预留仍保留，不伪造核销。
- 新测试Run5d77739f…，operationId774da870-4d44-4b29-a274-87707d8da792，仅一次启动；专用session bba396ec…，90积分预算、原¥1总供应商预算不变，短时认证会话已撤销。
- 意图轮价格/账单预检约13.8秒通过，提交后43.7秒才收到响应头；60秒取消时仅2019字节、6事件、17字符，没有完整finish/usage/DONE。没有执行工具或写画布，新Run进入awaiting_manual_review。
- 按原requestId精确只读查到唯一供应商账单：quota8，635输入/118输出Token，供应商use_time2秒；不能凭账单补出丢失正文或伪造成功。平台本次未结算扣分，12积分预留保留，Job unknown/manual_review，usage记录0。
- 最终审计：原任务均cancelled，旧预留不变；新任务只新增12积分预留，余额未变；画布完整哈希仍为002ca7e69a47166ffcad028614fea84adac0f1d39c1b86d06efd508d2451477c，13节点/9边/revision15不变。
- 再测试结果失败，已停止，不重发、不再次续跑、不为让界面通过而清除新核查状态。生产源码/配置、预算和工作区其他修改保持不变。
- 证据：artifacts/acceptance-retest2.log、monitor-retest2.log、inspect-retest2.log、audit-retest2.json、cost-retest2.log。

## 供应商告知可能修复后的再次验收

- 按用户最新授权，结束验收账号全部现存待核查任务；唯一目标5d77739f…经正式API取消，原消息/Job哈希、账户及12积分预留保持，其他用户不受影响。操作前备份private/before-retest3.json，SHA256 69b2f7d4fa0a73d466074520a69bb115b7f533b88d3d8a572a8251d9c8d3b29b。
- 新Run511b32f9…、operationId7a779738-1450-411c-9bb3-9eac51993606、session cfdf203f…（DS修复后只读验收），仅一次启动，原¥1总供应商预算保持；短时会话已撤销。
- 本次供应商通信通过：四轮价格与账单预检均成功、四轮响应均完整finish/usage/DONE，全部Job resolved/completed、账单settled、预留released，无未知提交。首轮预检约680ms，其余约100–230ms，模型提交至完整响应约3–4.5秒。
- 真实get_canvas_state完成一次，读到revision15、13节点、9边；第三轮已持久化正确回答，第四轮也明确重申无写入计划。无业务写入，画布完整数据哈希仍002ca7e69a47166ffcad028614fea84adac0f1d39c1b86d06efd508d2451477c。
- 发现不同于此前网络中断的新问题：意图轮将“只读调用…不创建或改动”分类为action/canvas，auto交互遂提升至execute；空工具调用在executeTools进入reviewOrSeal，纯查询答复后仍尝试补写入计划，最终AGENT_NO_EXECUTABLE_PLAN暂停。不是供应商断流，不能继续套用“通信失败”诊断。
- 本次实际4次推理，供应商费用¥0.00146880、平台4积分，每Job唯一usage；计入此前已结算及精确供应商账单，累计约¥0.00247520，低于原¥1。新Run预留0，旧未结12积分预留保留。
- 通信/真实只读调用/账单本次通过；Agent自动意图与只读收尾整体未通过。已停止，不再新建付费任务，未擅自标记完成或修改现网逻辑。下一步应修正只读意图授权与收尾，保留真实写入任务无计划时的安全门禁。
- 原始证据：artifacts/acceptance-retest3.log、monitor-retest3.log、result-retest3.log、audit-retest3.log。此次没有提交、推送、部署或改动其他工作区功能。
