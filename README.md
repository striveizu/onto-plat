# 澄川银行产品本体工作台

本机试点以 P03「标准信用卡年费与减免」验证领域建模七步及应用构建。运行环境为 React + Vite、Spring Boot 2.7.18 / Zulu JDK 8、独立 MySQL 8.4 容器和本机 Python AgentScope 2.0.5。数据源接口封装于 KnowledgeSource 和 WeKnora。

## 启动

其他电脑使用容器部署时，先按 [部署与使用手册](deploy/handbook.html)生成 `.env`，填写自己的 DeepSeek API Key，再执行 `docker compose -f compose.portable.yaml up -d --build`。MySQL 与工作台数据由 Docker 数据卷持久化。容器版默认调用 `deepseek-v4-flash`，通过 `http://host.docker.internal:8080` 访问宿主机上的 WeKnora。

### 本机开发模式

在此目录执行 `./start.sh`，打开 [本机工作台](http://127.0.0.1:15174/)。脚本首次运行生成本机数据库凭证及应用加密密钥，保存在权限受限的 `.local/env`。MySQL 使用本机 13306 和独立持久卷。Spring、Python、Vite 分别使用 18081、18082、15174，监听本机回环地址。服务 PID 和日志在 `.local`。

准备 Java 8、Maven、Node.js 22 和 Python 3.12。Python 环境需安装 `deploy/requirements.txt`，可用 `BANK_AGENT_PYTHON` 指向该解释器。开发模式可使用本机 AgentScope 的凭证引用，也可在 `.local/env` 填写 `BANK_DEEPSEEK_API_KEY` 直连 DeepSeek。

## 联调

1. 在 WeKnora 上传 17 份产品资料，等待目标库和 P03 解析完成。
2. 在工作台「数据源配置」点击「新增连接」，测试并保存 WeKnora 连接。默认地址为 `http://127.0.0.1:8080`。在页面输入可读目标库的 API Key，或从启动环境注入 `WEKNORA_API_KEY`。
3. 选择库并建立领域项目，上传试点目录中的 02 需求书 TXT，选择 P03，运行候选生成、语义提取及确认、质检。审核人员核对证据后批准。运行调试题，通过后进入「本体实例化」，启动全库抽取，查看实例图谱，再发布。
4. 创建使用发布版本的产品问答应用。先问“白金卡刷六次能不能免次年年费”，然后补充“标准白金精英版主卡”。结果应展示标准年费 288 元、六次达标及 P03-01。

四个业务角色均由本机 AgentScope 2.0.5 执行。通过 `.local/env` 的 `BANK_AGENTSCOPE_USER`、`BANK_AGENTSCOPE_AGENT` 和 `BANK_AGENTSCOPE_SESSION` 引用本机 AgentScope 已配置会话。每次任务从 AgentScope 的本地 Redis 只读加载该会话的对话模型配置和凭证，沿用配置的模型 API，并以 AgentScope 结构化输出校验结果。API Key 保留在 AgentScope 的凭证存储内。需求书与所选文档的所有切片按批交给候选本体生成角色。构建记录保存文档与切片计数、调用批次及模型名。

固定工作台模型时，在 `.local/env` 中同时设置 `BANK_AGENTSCOPE_CREDENTIAL`（已保存的 AgentScope 凭证 ID）和 `BANK_AGENTSCOPE_MODEL`（例如 `gemini-3.5-flash-lite`）。固定配置优先于会话模型，并应用于建模、质检、问答及 MCP 实例化。更改后需重启工作台的 AgentScope 进程。

候选本体生成先按批读资料，再按领域类型统一归并。画布使用实体类型、属性字段和类型关系。问答样本规则在规则页查看。构建、语义和质检预览显示各自的执行摘要、可核对的依据及结构化输出。旧草稿重新生成时会保留旧实体和关系的下载副本。

质检清单提供修改位置、建议、原文依据与变更前后值。支持自动修改的建议可一键采纳，服务端校验并保存新修订。忽略项保留处理记录。所有问题处理完后可以提交专家复检，专家可查看 AI 质检修订、最终修订及逐条处理记录。无问题时直接进入专家复检。

专家复检页展示当前修订的实体、关系、已确认术语、规则及质检处理记录。质检、复检和调试阶段可打开「本体调试 · 专家对话」。AgentScope 从实体、关系、词典、规则和审查流程的 MCP 工具中选择并生成提案。确认应用时 Spring 按草稿版本验证提案，保存变更差异。修改本体会开启新修订并返回质检。批准和退回需要审核人及审核意见。已发布项目可通过「创建下一版修订」开始新的审查。

实例化服务可读取 `GET /api/releases/{id}/schema` 获取发布版抽取定义，或通过 `GET /api/projects/{id}/schema` 检查草稿。`vertex` 包含类型 `label`、`code`、`primaryKey` 和 `fields`，`edge` 包含 `label`、`code`、`from`、`to`、`cardinality` 和 `fields`。`from`、`to` 对应 `vertex.label`。页面提供两种版本的 JSON 下载。

### 本体实例化

调试通过后，Spring 从修订绑定的知识库读取完整文档列表及全部切片，按文档标题与切片索引建立快照。库内存在未解析文档时，先完成解析再启动。AgentScope 通过 stdio MCP 调用 `extract_slice`，逐片按当前 Schema 抽取。MCP 只接收必要的 Schema、来源切片和指代上下文。工具可独立运行 `python agent/extract_mcp.py`，需要 AgentScope 运行环境和相同模型配置。

抽取器校验类型、属性白名单、关系方向、点边闭包及逐字原文依据。融合按类型与规范实体名去重，再按关系类型与端点去重。不同取值并存并保留各自证据切片。逐片检查点、输入快照和最终 `graph.json` 保存在 `.local/instances/<项目ID>/<修订号>/`，中断可从已保存的切片继续。实例页面提供搜索、实体类型筛选、缩放和来源详情。任务状态及成品分别可用 `GET /api/projects/{id}/instances` 与 `GET /api/projects/{id}/instances/graph` 读取。

专家审批及发布由 Spring 管理。发布会冻结本体、语义词典、知识库绑定和实例化结果索引，并检查同一修订的智能体质检、专家审批、智能体调试和全库实例化。应用可选择启用的查询动作，发布前后均调用产品问答角色。一般问答从绑定库检索并回读引用，信用卡年费规则可额外按已审定事实执行。历史本地规则草稿可回到第 1 步重新生成。

`checks/smoke.py` 使用隔离的 18083 测试后端及 WeKnora 协议夹具验证流程。夹具读取真实整理后的 P03 文本，模拟 WeKnora 的鉴权、检索和切片接口。生产试跑与夹具验收分别记录。

首版结构化规则执行覆盖 P03 信用卡年费与次年减免。其他银行产品可从应用调用带原文依据的知识库问答。
