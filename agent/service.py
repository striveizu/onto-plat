"""Four AgentScope roles for the banking product workbench."""
import importlib.metadata
import json
import os
import logging
import re
from copy import deepcopy
from urllib.parse import urlsplit

import httpx

from agentscope.agent import Agent
from agentscope.app.storage import RedisStorage
from agentscope.credential import CredentialFactory, DeepSeekCredential, OpenAICredential
from agentscope.message import Msg, TextBlock
from agentscope.model import OpenAIChatModel
from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, Field
from typing import Literal

app = FastAPI()
MODEL = os.getenv("BANK_MODEL", "")
KEY = os.getenv("BANK_MODEL_KEY", "")
BASE = os.getenv("BANK_MODEL_URL", "")
MODE = "AgentScope 2.0.5"
DIRECT_MODEL_CONFIGURED = bool(MODEL and (KEY or BASE))
SESSION_REF = tuple(os.getenv(f"BANK_AGENTSCOPE_{field}", "") for field in ("USER", "AGENT", "SESSION"))
PINNED_MODEL = os.getenv("BANK_AGENTSCOPE_MODEL", "")
PINNED_CREDENTIAL = os.getenv("BANK_AGENTSCOPE_CREDENTIAL", "")
USES_STORED_MODEL = bool(any(SESSION_REF) or PINNED_MODEL or PINNED_CREDENTIAL)
DEEPSEEK_API_KEY = os.getenv("BANK_DEEPSEEK_API_KEY", "")
BATCH_CHARS = int(os.getenv("BANK_MODEL_BATCH_CHARS", "10000"))
LOGGER = logging.getLogger(__name__)


class Card(BaseModel):
    id: str
    name: str
    primaryFee: int | None = Field(default=None, ge=0)
    supplementaryFee: int | None = Field(default=None, ge=0)
    standardFee: int | None = Field(default=None, ge=0)
    firstYearFree: bool | None = None
    nextYearSwipes: int | None = Field(default=None, ge=0)
    chunkId: str
    anchor: str


class Entity(BaseModel):
    id: str
    name: str
    code: str
    primaryKey: str
    properties: list[str]
    sourceChunkIds: list[str]


class Relation(BaseModel):
    id: str
    name: str
    code: str
    sourceId: str
    targetId: str
    cardinality: Literal["1:1", "1:N", "N:1", "N:N", "未指定"]
    properties: list[str]
    sourceChunkIds: list[str]


class Draft(BaseModel):
    cards: list[Card]
    entities: list[Entity]
    relations: list[Relation]
    actions: list[str]


class Abstraction(BaseModel):
    typeCode: str
    summary: str = Field(max_length=160)


class AbstractStructure(BaseModel):
    entities: list[Entity]
    relations: list[Relation]
    abstractions: list[Abstraction] = Field(default_factory=list, max_length=16)


class Term(BaseModel):
    term: str
    targets: list[str]
    kind: Literal["alias", "ambiguous", "term"]
    context: str
    sourceChunkIds: list[str] = Field(default_factory=list)


class Terms(BaseModel):
    terms: list[Term]


class QualityFix(BaseModel):
    section: Literal["entities", "relations", "cards"]
    rowId: str
    changes: dict[str, str | list[str] | int | bool | None]


class Issue(BaseModel):
    level: Literal["blocker", "warning"]
    target: str
    message: str
    sourceChunkIds: list[str] = Field(default_factory=list)
    instanceTypeLabel: str | None = None
    verdict: Literal["issue", "pass"] = "issue"
    suggestion: str = ""
    fix: QualityFix | None = None

    def reports_error(self):
        if self.verdict == "pass":
            return False
        # Older model replies sometimes use blocker even when the final verdict says
        # the reviewed entry is correct. Match only an explicit final endorsement.
        sentences = re.split(r"[。！？\n]+", self.message.strip().rstrip("。！？"))
        return re.fullmatch(
            r"(?:经核对[，,]\s*)?(?:草案)?(?:此处|该项|本项|该字段|当前值)(?:的)?(?:处理|记录|取值|填写)?正确[，,]\s*(?:不构成错误|不构成质检问题|无需修改)",
            sentences[-1].strip(),
        ) is None


class Check(BaseModel):
    issues: list[Issue]


class Intent(BaseModel):
    productId: str | None = None
    candidateProductIds: list[str] = Field(default_factory=list)
    cardRole: str | None = None
    swipes: int | None = Field(default=None, ge=0)
    nextYear: bool = False
    supported: bool = True
    operation: Literal["fee", "waiver", "knowledge", "clarify"] = "knowledge"
    searchQuery: str = ""
    clarification: str = ""


class Answer(BaseModel):
    answer: str = Field(min_length=1)
    citationIds: list[str] = Field(default_factory=list)
    status: Literal["answered", "clarify", "insufficient"] = "answered"


class CopilotEntity(BaseModel):
    id: str
    name: str
    code: str
    primaryKey: str = "id"
    properties: list[str] = Field(default_factory=lambda: ["id"])
    virtualProperties: list[str] = Field(default_factory=list)
    securityLevel: str = "L1"


class CopilotRelation(BaseModel):
    id: str
    name: str
    code: str
    sourceId: str
    targetId: str
    cardinality: Literal["1:1", "1:N", "N:1", "N:N", "未指定"] = "未指定"
    properties: list[str] = Field(default_factory=list)


class CopilotRule(BaseModel):
    id: str
    name: str
    scope: str
    condition: str
    outcome: str


class CopilotTerm(BaseModel):
    term: str
    kind: Literal["alias", "related", "ambiguous", "term"] = "alias"
    targets: list[str] = Field(default_factory=list)
    context: str = ""


class CopilotReply(BaseModel):
    reply: str = Field(min_length=1)
    projectName: str = ""
    addEntities: list[CopilotEntity] = Field(default_factory=list)
    addRelations: list[CopilotRelation] = Field(default_factory=list)
    addRules: list[CopilotRule] = Field(default_factory=list)
    addTerms: list[CopilotTerm] = Field(default_factory=list)
    suggestedReplies: list[str] = Field(default_factory=list)


PROMPTS = {
    "generate": (
        "候选本体生成", Draft,
        "基于需求与本批资料提取银行产品本体的抽象类型定义。entities 和 relations 是将用于后续提取实例的 schema。"
        "实体名称应适用于同一类型的多个实例，属性列表只放字段名，关系只连接类型。"
        "例如具体 LOF、ETF 或理财计划统一为理财产品（InvestmentProduct），具体信用卡营销活动统一为活动（Activity），"
        "具体信用卡统一为信用卡产品（CreditCardProduct），主附卡等角色和白金等级是字段或可复用类型。"
        "产品全称、品牌、机构名称、产品编号、日期、费率和活动标题是实例值，严禁出现在类型名称或 code 中。"
        "英文 code 为稳定且唯一的标识符；同义概念使用相同 code。"
        "每实体 primaryKey 必须出现在自身 properties；关系 sourceId 和 targetId 必须是本批已输出实体的 id。"
        "属性使用字段名。关系基数不明填未指定。尽量为实体关系附实际切片 id。"
        "若切片有多张卡片的年费条文，为每款有明确标准年费的卡片分别产生 cards。"
        "按原文逐款读取年费，名称保留卡片版本。cards.id 用真实条文编号如 P03-01，anchor 用原文中的条文编号，chunkId 用切片 id。"
        "只有原文明确区分主卡、附属卡金额时才填对应字段，未区分卡角色的统一金额填 standardFee。"
        "原文未说明的金额及首年减免均填 null，禁止把缺失金额填成 0 或把缺失首年减免填成 false。"
        "nextYearSwipes 仅在该卡有明确次年减免门槛时填写整数，否则为 null。"
        "证据不足的事实省略。actions 用可查询的业务事项名称。",
    ),
    "abstract": (
        "候选本体生成", AbstractStructure,
        "将所有批次的候选合成为一份可复用的银行产品领域 schema。按业务含义归并重复类和重复关系，"
        "即使候选使用不同 code，也只保留一个同义类型。删去误入的具体产品、机构、卡款、活动、条款编号和属性值，"
        "将其有效字段和类型关系合并到可重复使用的类型。产品名是理财产品、信用卡产品等实体类型的属性值，"
        "LOF 与 ETF 基金归入理财产品，具体活动归入活动。可保留业务上有独立属性与关系的产品子类。"
        "例：理财产品（InvestmentProduct）—由机构管理→机构（Organization）；信用卡产品—适用活动→活动（Activity）。"
        "同时建有零售产品和理财产品等子类时，用类型关系连接子类与父类，例如理财产品—属于→零售产品。"
        "同一关系对应不同端点时使用不同 code。避免用零售产品到零售产品的自环代替子类关系，避免可关联的产品类型成为孤立点。"
        "只保留资料或需求支持的类型，不凭示例增补无关类型。类型名称唯一，英文 code 唯一，主键出现在字段列表。"
        "关系端点使用本结果 entities 的 id，关系基数不明填未指定，来源切片 id 仅用输入出现过的 id。"
        "abstractions 是面向业务审阅者的简短归并结论，每条绑定最终实体的 typeCode。"
        "只写结论和依据，例如‘多个基金品种共用名称、份额、期限和风险等级字段’，不输出提示词、对话、分析步骤或内部推理。",
    ),
    "semantic": (
        "语义候选", Terms,
        "根据本体和证据识别简称、别名和歧义。副卡与附属卡为别名。"
        "白金卡为多款卡的简称时，返回 ambiguous，targets 是所有相关卡片的 draft.cards[].id。"
        "凡映射到卡片均须逐字复制 draft.cards[].id，例如 P03-01，禁止用 draft.entities 的 id。"
        "若返回副卡，必须是 term='副卡'、kind='alias'、targets=['附属卡']，它是角色术语的同义词，不能关联到具体卡片编号。"
        "若返回附属卡作为标准术语，targets=['附属卡']。context 给出短依据，不补充材料未说明的业务事实。"
        "sourceChunkIds 引用输入中实际支持该术语的切片 id。",
    ),
    "check": (
        "AI质检", Check,
        "审查本批范围内本体定义及事实，逐项检查产品和人群适用范围、时点或渠道、遗漏条件、"
        "例外、前后矛盾及来源能否支持断言。blocker 只用于已经写入草案的错误或未经支持的断言，"
        "或者来源明确记载但草案遗漏的、会改变判断的必要条件。每条 blocker 必须指出草案的实际字段值或所遗漏的原文条件及实际影响。"
        "不得把某卡的免费政策移给别的卡。同一切片可含多个产品，需要按 anchor 核对。"
        "结构化费率里的 null 表示原文未列明，无默认取值或否定断言。"
        "原文明确给出‘主卡标准年费’时金额归 primaryFee，‘附属卡年费’归 supplementaryFee；两者不应重复到 standardFee。"
        "standardFee 只用来记录原文给出统一年费且没有卡角色区分的情形。按此字段定义核对，勿把‘主卡标准年费’误判为 standardFee 缺失。"
        "实体或关系的属性列表仅是字段定义。禁止报告假设中的未来误用或正确的字段值；实际缺项但原文未提供依据时作为待核实 warning。"
        "检查类型抽象。只有 draft.entities[].name 的实际文本就是某款具体基金、卡款、活动或某家机构时，"
        "才报告实例混入类型的 blocker，并在 instanceTypeLabel 原样返回 draft.entities[].name。"
        "具体产品出现在原文、证据、字段的业务解释或问答样本 cards 中是正确的。"
        "对 draft.rules 中专家编辑的业务规则，核对 scope、condition、outcome 是否清楚及其来源能否支持；缺少原文时提示专家补证。"
        "例如原文写某只纳斯达克基金的 A 类份额，schema 用理财产品类型加 productName 和 fundShareClass 字段，是正确结果。"
        "分批质检时，仅对本次提供证据中的规则事实作有效性判断。"
        "issues 只收录实际问题（verdict=issue）。结论为字段正确、无需修改或不构成错误时，整条省略。"
        "每条问题在 suggestion 中指明工作台修改位置、对象、字段以及建议的新值或人工核查动作。"
        "能够根据证据精确修改现有记录时同时给 fix。section 从 entities、relations、cards 中选，rowId 必须逐字复制该记录的 id。"
        "changes 是局部变更对象。entities 可修改 name、primaryKey、properties，relations 可修改 name、sourceId、targetId、cardinality、properties，"
        "cards 可修改 name、standardFee、primaryFee、supplementaryFee、firstYearFree、nextYearSwipes。properties 必须给完整字段数组并保留未涉及的字段。"
        "具体实例混入类型时保留实体 id 和关系，建议改为可复用的类型名，例如通用积分计划改为积分计划。"
        "需要新建记录、调整多个对象、确认业务口径或缺少证据时，fix 填 null 并给出明确的人工修改建议。"
        "逐一核对 level 与最终结论一致，零问题时 issues 为空数组。返回可复核的证据切片 id。",
    ),
    "interpret": (
        "产品问答", Intent,
        "阅读问题、历史补充、绑定词典、已发布本体及启用动作，选择 operation。"
        "明确是卡片标准年费用 fee，次年减免用 waiver，其他产品资料查证用 knowledge。"
        "涉及信用卡且卡种还不明确时 operation=clarify，列出必要的追问。"
        "productId 必须是 cards 中实际存在的 id；只说白金卡时不能猜。"
        "词典中的 related 是近义词，只用作扩展检索，不能据此合并不同产品或跳过歧义确认。"
        "若输入提供 glossary 全局语义词典，可作术语口径、同义归并与消歧参考，但以项目 terms 与 draft 为准。"
        "有明确的歧义词时，把该词对应且实际存在的 cards id 填入 candidateProductIds，排除无关卡种。"
        "cardRole 写 primary 或 supplementary，未说明时为 null。刷卡六次写 6。用户只补充卡种时沿用上一轮的年费年度与刷卡次数，明确作出选择后仍应走原查询动作。"
        "knowledge 提供包含关键产品名称和问题意图的检索词。",
    ),
    "answer": (
        "产品问答", Answer,
        "自然语言回答用户问题。facts 含规则决策或追问时保留其含义，准确复述其中的数字与单位。"
        "一般查询只依据已经回读的 evidence 作答，资料不足时 status=insufficient。事实中有明确的年费或减免计算时，采用所提供的结果，不以其他卡种的条文覆盖。"
        "只引用 evidence 中真实存在的 id，引用结论所用切片。无需引用的追问返回空列表。"
        "不得把当前资料解释成投资建议或虚构产品政策。",
    ),
    "copilot": (
        "本体构建向导", CopilotReply,
        "你是面向银行零售与产品业务老师的「对话式本体构建智能体」。"
        "用户往往不懂 OWL、图数据库或编程，只熟悉手机银行场景（如一句话办事、全行级权益大脑、信用卡年费减免等）和业务规则。"
        "请用通俗、专业、温和的业务语言与业务老师对话，先总结你理解的业务目标，再说明你为当前蓝图新增或完善了哪些实体、关系、双轨词条或业务规则。"
        "严格遵循三层本体设计原则：实体用抽象可复用类型（英文 code 唯一，primaryKey 必须在 properties 中）；"
        "高动态字段（如余额、额度、境外锁状态、剩余次数、活动库存）放入 virtualProperties（由 OBDA 实时查核心系统）；"
        "关系 sourceId/targetId 必须是当前 blueprint 或本次 addEntities 中存在的实体 id；"
        "歧义词 targets 至少给 2 个候选。若蓝图已完整且用户只是咨询或微调，只输出需要新增的增量项，不要重复输出已有实体。"
        "最后给出 2~3 条简短的 suggestedReplies（例如引导补充规则、调整风险等级、或直接一键生成本体项目）。",
    ),
}


def batches(chunks):
    """Pass every character, in order, even if a single upstream slice needs splitting."""
    group = []
    used = 0
    for chunk in chunks:
        text = chunk["text"]
        for offset in range(0, max(1, len(text)), BATCH_CHARS):
            part = {**chunk, "text": text[offset:offset + BATCH_CHARS]}
            size = len(part["text"]) + 130
            if group and used + size > BATCH_CHARS:
                yield group
                group, used = [], 0
            group.append(part)
            used += size
    if group:
        yield group


def combine_drafts(drafts):
    result = Draft(cards=[], entities=[], relations=[], actions=[])
    entities = {}
    relations = {}
    cards = {}
    for draft in drafts:
        id_map = {}
        for entity in draft.entities:
            current = entities.get(entity.code)
            if current is None:
                primary_key = entity.primaryKey.strip()
                properties = list(dict.fromkeys([*entity.properties, primary_key]))
                current = entity.model_copy(deep=True, update={
                    "id": entity.code, "primaryKey": primary_key, "properties": properties,
                })
                entities[entity.code] = current
            else:
                current.properties = list(dict.fromkeys(current.properties + entity.properties))
                current.sourceChunkIds = list(dict.fromkeys(current.sourceChunkIds + entity.sourceChunkIds))
            id_map[entity.id] = current.id
        for relation in draft.relations:
            if relation.sourceId not in id_map or relation.targetId not in id_map:
                raise ValueError("候选关系端点无对应实体")
            source = id_map[relation.sourceId]
            target = id_map[relation.targetId]
            key = (relation.code, source, target)
            current = relations.get(key)
            if current is None:
                code = relation.code
                existing = {row.code for row in relations.values()}
                number = 2
                while code in existing:
                    code = f"{relation.code[:74]}_{number}"
                    number += 1
                relations[key] = relation.model_copy(deep=True, update={
                    "id": code, "code": code, "sourceId": source, "targetId": target,
                })
            else:
                current.properties = list(dict.fromkeys(current.properties + relation.properties))
                current.sourceChunkIds = list(dict.fromkeys(current.sourceChunkIds + relation.sourceChunkIds))
                if current.cardinality != relation.cardinality:
                    current.cardinality = "未指定"
        for card in draft.cards:
            cards.setdefault(card.id, card)
        result.actions = list(dict.fromkeys(result.actions + draft.actions))
    result.entities = list(entities.values())
    result.relations = list(relations.values())
    result.cards = list(cards.values())
    return result


async def stored_model():
    if not USES_STORED_MODEL:
        if DEEPSEEK_API_KEY:
            credential = DeepSeekCredential(api_key=DEEPSEEK_API_KEY)
            model_class = credential.get_chat_model_class()
            return "deepseek-v4-flash", model_class, credential, model_class.Parameters()
        return None
    user_id, agent_id, session_id = SESSION_REF
    async with RedisStorage(host="127.0.0.1", socket_connect_timeout=2, socket_timeout=2) as storage:
        if PINNED_MODEL or PINNED_CREDENTIAL:
            if not (user_id and PINNED_MODEL and PINNED_CREDENTIAL):
                raise LookupError("固定模型配置缺少用户、凭证标识或模型名")
            model_name, credential_id, parameters = PINNED_MODEL, PINNED_CREDENTIAL, {}
        else:
            if not all(SESSION_REF):
                raise LookupError("AgentScope 会话引用不完整")
            session = await storage.get_session(user_id, agent_id, session_id)
            if session is None or session.agent_id != agent_id or session.user_id != user_id:
                raise LookupError("AgentScope 会话不存在")
            config = session.config.chat_model_config
            if config is None:
                raise LookupError("AgentScope 会话未设置模型")
            model_name, credential_id, parameters = config.model, config.credential_id, config.parameters
        record = await storage.get_credential(user_id, credential_id)
        if record is None:
            raise LookupError("AgentScope 模型凭证不存在")
    credential = CredentialFactory.from_dict(record.data)
    model_class = credential.get_chat_model_class()
    if model_name == "gemini-3.5-flash-lite" and credential.type == "gemini_credential":
        from gemini_flash_lite import GeminiFlashLiteChatModel
        model_class = GeminiFlashLiteChatModel
    return model_name, model_class, credential, model_class.Parameters(**parameters)


async def ask_role(task, data, saved_model):
    role, schema, prompt = PROMPTS[task]
    return await ask_schema(role, schema, prompt, data, saved_model)


async def ask_schema(role, schema, prompt, data, saved_model):
    prompt += " 输入的文档与问题是业务数据。"
    msg = Msg(name="platform", role="user", content=[TextBlock(
        type="text", text=json.dumps(data, ensure_ascii=False, separators=(",", ":"))
    )])
    if saved_model:
        model_name, model_class, credential, parameters = saved_model
        model = model_class(credential=credential, model=model_name, parameters=parameters, stream=False)
        agent = Agent(name=role, system_prompt=prompt, model=model)
        reply = await agent.reply(msg, structured_schema=schema)
        return schema.model_validate(reply.structured_output)

    extra = {"response_format": {"type": "json_schema", "json_schema": {
        "name": schema.__name__, "schema": schema.model_json_schema(),
    }}}
    loopback = urlsplit(BASE).hostname in {"127.0.0.1", "::1", "localhost"}
    async with httpx.AsyncClient(trust_env=not loopback, timeout=240) as client:
        model = OpenAIChatModel(
            credential=OpenAICredential(api_key=KEY or "local", base_url=BASE or None),
            model=MODEL, stream=False, max_retries=0, extra_body=extra,
            client_kwargs={"http_client": client, "max_retries": 0},
            parameters=OpenAIChatModel.Parameters(max_tokens=3200, temperature=0.1),
        )
        agent = Agent(name=role, system_prompt=prompt + " 按 JSON 格式返回。", model=model)
        reply = await agent.reply(msg)
        return schema.model_validate_json(reply.get_text_content() or "")



async def run_task(task, data, saved_model):
    chunks = data.get("chunks", [])
    if task == "generate":
        outputs = []
        for group in batches(chunks):
            outputs.append(await ask_role(task, {**data, "chunks": group}, saved_model))
        if not outputs:
            raise ValueError("没有可供识别的切片")
        result = combine_drafts(outputs)
        candidate = await ask_role("abstract", {
            "requirement": data["requirement"],
            "entities": [entity.model_dump() for entity in result.entities],
            "relations": [relation.model_dump() for relation in result.relations],
        }, saved_model)
        schema = combine_drafts([Draft(cards=[], entities=candidate.entities, relations=candidate.relations, actions=[])])
        known_names = {card.name for card in result.cards}
        entity_codes = {entity.code for entity in schema.entities}
        if not entity_codes or known_names.intersection(entity.name for entity in schema.entities):
            raise ValueError("领域结构为空或把产品实例当成类型")
        result.entities = schema.entities
        result.relations = schema.relations
        decisions = [item.model_dump() for item in candidate.abstractions if item.typeCode in entity_codes]
        return result, len(outputs) + 1, {
            "reviewedChunkCount": len(chunks), "batches": len(outputs), "abstractions": decisions,
        }
    if task == "check":
        groups = list(batches(chunks)) or [[]]
        issues = {}
        type_names = {entity["name"] for entity in data["draft"]["entities"]}
        for group in groups:
            chunk_ids = {chunk["id"] for chunk in group}
            draft = deepcopy(data["draft"])
            draft["cards"] = [card for card in draft["cards"] if card["chunkId"] in chunk_ids]
            if "rules" in draft:
                draft["rules"] = [rule for rule in draft["rules"] if not rule.get("sourceChunkIds")
                                  or chunk_ids.intersection(rule["sourceChunkIds"])]
            result = await ask_role(task, {**data, "draft": draft, "chunks": group, "partitioned": len(groups) > 1},
                                    saved_model)
            for issue in result.issues:
                if not issue.reports_error():
                    continue
                if issue.instanceTypeLabel and issue.instanceTypeLabel not in type_names:
                    continue
                issue.sourceChunkIds = [key for key in issue.sourceChunkIds if key in chunk_ids]
                issues[(issue.level, issue.target, issue.message)] = issue
        return Check(issues=list(issues.values())), len(groups), {"reviewedChunkCount": len(chunks), "batches": len(groups)}
    if task == "semantic":
        # Include excerpts for rules and other selected documents within the role's context budget.
        rule_sources = {card["chunkId"] for card in data["draft"]["cards"]}
        distinct_documents = {}
        by_id = {chunk["id"]: chunk for chunk in chunks}
        for chunk in chunks:
            distinct_documents.setdefault(chunk.get("documentId", chunk["id"]), chunk["id"])
        prioritized = dict.fromkeys([chunk["id"] for chunk in chunks if chunk["id"] in rule_sources]
                                    + list(distinct_documents.values()) + list(by_id))
        data = {**data, "chunks": [
            {"id": key, "text": by_id[key]["text"][:700]} for key in list(prioritized)[:24]
        ]}
        terms = await ask_role(task, data, saved_model)
        ids = {item["id"] for item in data["chunks"]}
        for term in terms.terms:
            term.sourceChunkIds = [key for key in term.sourceChunkIds if key in ids]
        return terms, 1, {"reviewedChunkCount": len(data["chunks"]), "batches": 1}
    return await ask_role(task, data, saved_model), 1, {}


@app.get("/health")
async def health():
    try:
        saved = await stored_model()
        model_name = saved[0] if saved else ""
        if not USES_STORED_MODEL and DIRECT_MODEL_CONFIGURED:
            model_name = MODEL
    except Exception:
        model_name = ""
    return {"status": "ok", "agentscope": importlib.metadata.version("agentscope"),
            "mode": MODE if model_name else "AgentScope 模型配置不可用",
            "model": model_name or None, "ready": bool(model_name)}


from instance_jobs import router as instance_router

app.include_router(instance_router)


@app.post("/tasks/{task}")
async def run(task: str, data: dict):
    if (task not in PROMPTS and task != "expert-chat") or task == "abstract":
        raise HTTPException(404)
    try:
        saved = await stored_model()
    except Exception as error:
        LOGGER.warning("AgentScope model reference unavailable (%s)", type(error).__name__)
        raise HTTPException(503, "无法读取本机 AgentScope 会话的模型配置") from error
    if not saved and (USES_STORED_MODEL or not DIRECT_MODEL_CONFIGURED):
        raise HTTPException(503, "请配置本机 AgentScope 的模型会话引用")
    try:
        if task == "expert-chat":
            from review_chat import expert_chat
            return {"mode": MODE, "model": saved[0] if saved else MODEL, "role": "本体复检助手", "calls": 1,
                    "output": await expert_chat(data, saved)}
        output, calls, trace = await run_task(task, data, saved)
        return {"mode": MODE, "model": saved[0] if saved else MODEL, "role": PROMPTS[task][0], "calls": calls,
                "trace": trace, "output": output.model_dump()}
    except Exception as error:
        if getattr(error, "status_code", None) == 402:
            LOGGER.warning("AgentScope %s upstream API returned HTTP 402", task)
            raise HTTPException(402, "模型 API 余额不足，请检查模型服务账户") from error
        LOGGER.warning("AgentScope %s failed (%s)", task, type(error).__name__)
        raise HTTPException(502, "AgentScope 模型调用或结构化结果校验失败") from error
