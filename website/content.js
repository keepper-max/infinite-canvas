// Curated summaries, not a browser-side scraper. Keep sources and reporting dates with every update.
const websiteContent = {
  news: [
  {
    "date": "2026-11-19",
    "category": "模型发布",
    "title": "Google 发布 Gemini 4 Neon，面向复杂编程与知识工作",
    "summary": "Google发布Gemini 4 Neon，支持百万token上下文，面向复杂软件工程、多模态资料分析与科研工作流。模型开始进入付费Gemini API、企业服务及符合条件的Pro、Ultra订阅体验，并提供不同推理等级。",
    "observation": "企业可结合真实长文档、代码库与交付任务评估质量和成本。公告中的速度及基准收益不等同于自身任务表现；本次未调用模型，也不把逐步推出视为所有账号已可用。",
    "source": "Google 官方模型公告",
    "url": "https://blog.google/innovation-and-ai/models-and-research/gemini-models/introducing-gemini-4-neon/"
  },
  {
    "date": "2026-11-19",
    "category": "创作工具",
    "title": "Project Genie 接入 Genie 4，支持实时改写互动世界与原生音频",
    "summary": "Google向符合条件的AI Ultra订阅者推出Genie 4，探索途中可用文字改变环境，并生成随场景变化的原生音频。Project Genie同步增加创作智能体与社区展示，AI Pro用户可加入候补名单。",
    "observation": "创作者可关注可探索场景与交互原型，但世界模型仍有延迟、物理交互及长期场景一致性限制。不能直接将生成世界视为可交付的游戏资产或确定性仿真。",
    "source": "Google 官方产品公告",
    "url": "https://blog.google/innovation-and-ai/models-and-research/google-deepmind/genie-4-now-available-project-genie/"
  },
  {
    "date": "2026-11-19",
    "category": "智能体工程",
    "title": "Stitch Loop 开放候补登记，将代码与产品指标连接成持续改进流程",
    "summary": "Google Labs公布Stitch Loop实验，连接代码库与产品数据，围绕安全、延迟和无障碍等目标提出建议，在隔离环境实现改动并创建GitHub PR。候补登记面向全球开放，符合条件的AI Ultra用户优先。",
    "observation": "小团队可探索上线后的持续维护，但当前是实验及候补阶段。每项合并仍需人员审查，不能理解为已自动接管生产；接入日志、指标和代码前应核对数据与操作权限。",
    "source": "Google Labs 官方公告",
    "url": "https://blog.google/innovation-and-ai/models-and-research/google-labs/stitch-loop/"
  },
  {
    "date": "2026-11-19",
    "category": "开源工具",
    "title": "OpenHands 1.42 完善代码托管选择与自动化Webhook校验",
    "summary": "OpenHands发布1.42.0，云端仓库选择可明确指定已连接的代码托管提供方；修复原生自动化Webhook来源校验，并为Clipboard API不可用时增加复制回退处理。",
    "observation": "连接多个代码托管账号或使用Webhook自动化的团队可优先回归来源匹配与触发链路。发布记录不代表本平台受到同类问题影响，本次未安装或进行安全与可靠性测试。",
    "source": "OpenHands 官方发布记录",
    "url": "https://github.com/OpenHands/OpenHands/releases/tag/v1.42.0"
  },
  {
    "date": "2026-11-18",
    "category": "模型发布",
    "title": "OpenAI 发布 GPT-6.2 Astra 与 Sol，面向专业工作与日常任务",
    "summary": "OpenAI发布GPT-6.2 Astra与Sol，分别面向复杂专业任务和日常工作，强调文档、表格、编程及计算机操作能力。两款模型进入ChatGPT Work、Codex和API，企业与教育工作区需管理员启用；Astra标准API输入和输出单价较前代降低20%。",
    "observation": "企业可用现有任务样本比较交付质量、调用成本与工具兼容性。厂商评测与单价变化不代表每项实际任务同幅降本，本次未调用模型或进行性能测试。",
    "source": "OpenAI 官方模型公告",
    "url": "https://openai.com/index/introducing-gpt-6-2-astra-sol/"
  }
],
  projects: [
    {name:'AI 智能品控审核系统',type:'企业知识库 × 图像辅助审核',image:'quality-concept-v1.png',alt:'品控审核产品概念图：知识文件、包装标签检查和人工复核相互连接',
      intro:'把法规、企业规范与包装图片连接起来，让审核结论能回到具体依据。',
      problem:'包装审核既要读取图片，也要核对不断变化的规范；只给一段模型判断，很难复查依据与历史版本。',
      approach:'知识文件校对发布后参与检索，包装图片进入审核任务；风险项由人员确认、修正和终审，保留所用条款与版本快照。',
      deliverable:'知识依据管理、包装审核、人工终审、案例记忆与数据备份。',
      boundary:'AI 提供辅助审核，最终结论由人员确认。'},
    {name:'工厂运营 Copilot',type:'产品管理 × 运营决策支持',image:'factory-concept-v1.png',alt:'工厂运营产品概念图：产品资料连接定位、竞品和定价决策',
      intro:'从产品资料出发，把定位、竞品与定价整理进同一套运营工作台。',
      problem:'工厂供货信息分散，产品定位、报价与客户需求经常需要重复整理，难以形成可延续的工作过程。',
      approach:'围绕酒店商用日化场景组织产品资料，把产品定位、竞品分析、定价和询盘管理做成可逐步操作的模块。',
      deliverable:'产品管理、定位 Agent、竞品分析与定价策略等模块。',
      boundary:'界面不展示客户资料与经营业绩，外部平台接入按实际权限配置。'},
  ],
  articles: [
    {title:'AI 工具越来越多，企业应该从哪里开始？',paragraphs:[
      '先找一个反复发生、输入资料明确、结果能够检查的任务，而不是先采购一组模型。整理包装规范、归纳询盘、组织创作素材，都可以拆成具体的工作步骤。',
      '把现有流程写清楚：谁提供资料，谁作判断，结果交给谁，出错后怎样恢复。如果输入仍靠人到处寻找，直接加一个聊天窗口通常不能解决整个问题。',
      '第一轮只验证一个环节。用同一批资料比较原有做法和新流程，记录正确性、人工修改量、耗时与调用成本；涉及审核或对外发送的结果，保留人工确认。',
      '验证通过后再扩展权限、数据来源和自动化范围。先让一个小流程稳定工作，比一次上线很多无人检查的能力更值得投入。'
    ]},
    {title:'从想法到流程：一次可验证的 AI 实践',paragraphs:[
      '一个可以验证的原型，首先要说明“完成”是什么。例如包装审核不仅是识别文字，还要能找到依据、指出风险位置，并允许人员修正判断。',
      '我们在品控审核项目中把知识发布、图片审核和人工终审分开。知识未经校对不直接成为正式依据，历史审核保存实际使用的条款快照，避免知识更新后失去追溯线索。',
      '这样的流程允许分别检查每一层：资料是否正确解析，检索是否找对依据，模型是否完整返回，人工操作是否被记录。出现问题时可以定位到具体环节，而不是只重新生成。',
      '原型阶段就应包含失败路径：网络错误不能显示成功，重复提交不能产生重复记录，人工修正不能抹去原始结果。可恢复和可追溯，是实际工作流的一部分。'
    ]},
    {title:'先定义任务，再选择模型与工具',paragraphs:[
      '同一个项目常常需要不同能力。文字归纳、图片识别、视频生成和企业资料检索，不必全部交给同一个模型，也不必让模型处理本来可以确定执行的步骤。',
      '先列出输入格式、输出结构、速度要求、资料权限和可接受成本。需要引用依据的任务，先考虑检索与版本；需要对接业务系统的任务，先确定接口权限与人工审批。',
      '再用真实任务样本比较候选工具。检查常见输入，也检查缺少字段、图片不清、资料互相冲突等边界；不要只保留最漂亮的一次结果。',
      '最后把选型写回流程：哪些步骤可以自动执行，哪些只提供建议，哪些失败后交给人处理。工具会更新，但明确的任务定义和验收方式可以持续复用。'
    ]},
  ],
};
