package local.bank;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.time.Instant;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;
import static org.springframework.http.HttpStatus.*;

@RestController
@RequestMapping("/api/market")
class ToolMarket {
    private final Store store;
    private final ObjectMapper json;

    ToolMarket(Store store, ObjectMapper json) {
        this.store = store;
        this.json = json;
    }

    @GetMapping
    ObjectNode overview() {
        ObjectNode out = json.createObjectNode();
        out.set("mcpTools", mergeCatalog(builtInMcpCatalog(), store.list("market-mcp")));
        out.set("skills", mergeCatalog(builtInSkillCatalog(), store.list("market-skill")));
        out.set("kbLibraries", buildKbLibraries());
        return out;
    }

    @PostMapping("/mcp/toggle")
    ObjectNode toggleMcp(@RequestBody ObjectNode body) {
        String id = body.path("id").asText("").trim();
        if (id.isEmpty()) throw new ResponseStatusException(BAD_REQUEST, "缺少 MCP 工具 ID");
        boolean installed = body.path("installed").asBoolean(true);
        upsertInstallState("market-mcp", id, installed, builtInMcpCatalog());
        return overview();
    }

    @PostMapping("/mcp/custom")
    ObjectNode registerCustomMcp(@RequestBody ObjectNode body) {
        String name = req(body, "name");
        String endpoint = req(body, "endpoint");
        String toolName = body.path("toolName").asText("").trim();
        ObjectNode item = json.createObjectNode()
            .put("id", "mcp-custom-" + UUID.randomUUID().toString().substring(0, 8))
            .put("version", 1)
            .put("created", Instant.now().toString())
            .put("name", name)
            .put("serverName", body.path("serverName").asText("自定义 MCP 服务").trim())
            .put("toolName", toolName.isEmpty() ? name : toolName)
            .put("endpoint", endpoint)
            .put("domain", body.path("domain").asText("通用").trim())
            .put("riskHint", body.path("riskHint").asText("L1_LOW_WRITE").trim())
            .put("description", body.path("description").asText("用户自定义接入的 MCP 工具").trim())
            .put("inputSchema", body.path("inputSchema").asText("cust_id, params").trim())
            .put("installed", true)
            .put("custom", true);
        store.insert("market-mcp", item);
        return overview();
    }

    @DeleteMapping("/mcp/{id}")
    ObjectNode deleteCustomMcp(@PathVariable String id) {
        if (store.exists("market-mcp", id)) {
            store.delete("market-mcp", id);
        }
        return overview();
    }

    @PostMapping("/skills/toggle")
    ObjectNode toggleSkill(@RequestBody ObjectNode body) {
        String id = body.path("id").asText("").trim();
        if (id.isEmpty()) throw new ResponseStatusException(BAD_REQUEST, "缺少 Skill ID");
        boolean installed = body.path("installed").asBoolean(true);
        upsertInstallState("market-skill", id, installed, builtInSkillCatalog());
        return overview();
    }

    @PostMapping("/skills/custom")
    ObjectNode registerCustomSkill(@RequestBody ObjectNode body) {
        String name = req(body, "name");
        String skillUri = req(body, "skillUri");
        ObjectNode item = json.createObjectNode()
            .put("id", "skill-custom-" + UUID.randomUUID().toString().substring(0, 8))
            .put("version", 1)
            .put("created", Instant.now().toString())
            .put("name", name)
            .put("skillUri", skillUri)
            .put("domain", body.path("domain").asText("通用").trim())
            .put("category", body.path("category").asText("自定义编排技能").trim())
            .put("description", body.path("description").asText("业务/技术团队自定义登记的 Agent Skill").trim())
            .put("stepsSummary", body.path("stepsSummary").asText("读取本体上下文 → 执行规则校验 → 生成结构化产物").trim())
            .put("installed", true)
            .put("custom", true);
        store.insert("market-skill", item);
        return overview();
    }

    @DeleteMapping("/skills/{id}")
    ObjectNode deleteCustomSkill(@PathVariable String id) {
        if (store.exists("market-skill", id)) {
            store.delete("market-skill", id);
        }
        return overview();
    }

    private void upsertInstallState(String kind, String id, boolean installed, List<ObjectNode> builtins) {
        if (store.exists(kind, id)) {
            ObjectNode existing = store.get(kind, id);
            existing.put("installed", installed);
            store.update(kind, existing, existing.path("version").asInt());
            return;
        }
        for (ObjectNode b : builtins) {
            if (id.equals(b.path("id").asText())) {
                ObjectNode copy = b.deepCopy();
                copy.put("version", 1).put("installed", installed).put("created", Instant.now().toString());
                store.insert(kind, copy);
                return;
            }
        }
        throw new ResponseStatusException(NOT_FOUND, "未找到对应的市场条目");
    }

    private ArrayNode mergeCatalog(List<ObjectNode> builtins, ArrayNode stored) {
        Map<String, ObjectNode> byId = new LinkedHashMap<>();
        for (ObjectNode b : builtins) {
            byId.put(b.path("id").asText(), b.deepCopy());
        }
        for (JsonNode row : stored) {
            if (!(row instanceof ObjectNode)) continue;
            ObjectNode obj = ((ObjectNode) row).deepCopy();
            String id = obj.path("id").asText();
            if (byId.containsKey(id)) {
                byId.get(id).put("installed", obj.path("installed").asBoolean(true));
            } else {
                byId.put(id, obj);
            }
        }
        ArrayNode arr = json.createArrayNode();
        byId.values().forEach(arr::add);
        return arr;
    }

    private ArrayNode buildKbLibraries() {
        ArrayNode libs = json.createArrayNode();
        addKb(libs, "kb-retail-card-rules", "全行信用卡与权益产品条款知识库", "知识工程 · 零售产品",
            "HYBRID_GRAPHRAG", 6, 0.72, "覆盖各卡种标准年费、首年减免、境外返现细则与贵宾厅使用条款，支持条款原文精准溯源。");
        addKb(libs, "kb-retail-credit-policy", "零售信贷准入与合规风控制度库", "知识工程 · 风险内控",
            "HYBRID", 5, 0.75, "收录个人消费贷/房抵贷管理办法、年龄+期限红线、DTI/LTV 口径与征信「连三累六」审查指引。");
        addKb(libs, "kb-corp-energy-industry", "新能源与储能产业链行研及授信指引库", "知识工程 · 对公行业",
            "GRAPHRAG", 8, 0.70, "沉淀储能锂盐/电芯/PCS 产业链上下游图谱解读、核心企业白名单及反向保理准入作业手册。");
        addKb(libs, "kb-grc-compliance", "监管外规与全行内控合规制度库", "知识工程 · 审计内控",
            "HYBRID", 6, 0.74, "聚合银保监/人行监管发文、外规内化控制矩阵与审计整改核验标准。");

        // Also include connected WeKnora sources so users can reference real connected knowledge bases
        for (JsonNode src : store.list("source")) {
            String sid = src.path("id").asText("");
            String sname = src.path("name").asText("WeKnora 知识库");
            if (!sid.isEmpty()) {
                addKb(libs, "weknora-src-" + sid, sname + "（已接入 WeKnora 实例）", "WeKnora 实时连接",
                    "HYBRID", 5, 0.72, "直接检索已配置的 WeKnora 知识库服务（" + src.path("url").asText("") + "）中的解析切片。");
            }
        }
        return libs;
    }

    private void addKb(ArrayNode arr, String id, String name, String category, String mode, int topK, double threshold, String desc) {
        arr.addObject()
            .put("id", id)
            .put("name", name)
            .put("category", category)
            .put("defaultMode", mode)
            .put("defaultTopK", topK)
            .put("defaultThreshold", threshold)
            .put("description", desc);
    }

    private List<ObjectNode> builtInMcpCatalog() {
        return Arrays.asList(
            mcp("mcp-rights-query", "客户权益与贵宾厅余量查询", "权益营销 MCP 服务", "query_cust_benefits",
                "mcp://rights-center-mcp/query_cust_benefits", "零售", "L0_READ_ONLY", true,
                "按 Session 强注入客户号实时查询名下贵宾厅、免费险与活动临期余量。",
                "ecif_cust_id(Session), benefit_category"),
            mcp("mcp-rights-enroll", "权益活动报名与免费险领取", "权益营销 MCP 服务", "enroll_or_claim_benefit",
                "mcp://rights-center-mcp/enroll_or_claim_benefit", "零售", "L1_LOW_WRITE", true,
                "支持返现活动一键报名、满减领券与附带保险领取，内置幂等防重与库存校验。",
                "ecif_cust_id(Session), card_acct_id, benefit_id, idempotency_key"),
            mcp("mcp-card-overseas", "银行卡境外交易通道开关控制", "核心卡务 MCP 服务", "set_overseas_switch",
                "mcp://card-core-mcp/set_overseas_switch", "零售", "L2_MEDIUM_SECURITY", true,
                "修改银行卡境外无卡/POS 通道开关，调用前需经生物识别或短信验签。",
                "ecif_cust_id(Session), card_acct_id, target_state, auth_token"),
            mcp("mcp-fx-prefill", "结售汇参数预填与原生页跳转", "外汇总控 MCP 服务", "prefill_fx_order",
                "mcp://fx-trade-mcp/prefill_fx_order", "财管", "L3_HIGH_FINANCIAL", true,
                "校验 5 万美元年度购汇便利化额度并生成加密跳转参数，拉起手机银行原生交易确认页。",
                "ecif_cust_id(Session), currency, amount"),
            mcp("mcp-pboc-credit", "零贷准入红线与人行征信核验", "零售风控 MCP 服务", "eval_credit_redline",
                "mcp://credit-bureau-mcp/eval_credit_redline", "风险", "L0_READ_ONLY", true,
                "实时读取人行征信摘要与押品估价，确定性校验年龄+期限≤70、DTI/LTV 与连三累六红线。",
                "ecif_cust_id(Session), loan_id, term_years, has_mortgage"),
            mcp("mcp-loan-approval", "零贷补件通知与信审结论落账", "信贷审批流 MCP 服务", "submit_credit_decision",
                "mcp://loan-workflow-mcp/submit_credit_decision", "风险", "L2_MEDIUM_SECURITY", true,
                "支持向客户经理发送缺件补录清单或经双人复核提交最终信审结论并写不可篡改审计日志。",
                "reviewer_emp_id(Session), loan_id, decision, audit_note"),
            mcp("mcp-corp-guarantee", "对公 2 跳担保圈风险图谱穿透", "对公图谱风控 MCP 服务", "trace_2hop_guarantee",
                "mcp://corp-graph-mcp/trace_2hop_guarantee", "对公", "L0_READ_ONLY", true,
                "基于企业股权与担保图谱执行 1~3 跳风险传导穿透，识别关联关注/违约主体。",
                "org_code, max_hops"),
            mcp("mcp-corp-crm", "对公 CRM 拓客派单与反保预审", "对公营销 CRM MCP 服务", "dispatch_crm_and_scf",
                "mcp://corp-crm-mcp/dispatch_crm_and_scf", "对公", "L1_LOW_WRITE", true,
                "自动查重跨支行撞单，生成客户经理拜访任务或发起核心企业确权反向保理预授信立项。",
                "rm_user_id(Session), branch_id(Session), org_code, pre_limit_wan"),
            mcp("mcp-aml-screen", "反洗钱与制裁名单实时筛查", "内控合规 MCP 服务", "aml_sanction_screen",
                "mcp://compliance-mcp/aml_sanction_screen", "内控", "L0_READ_ONLY", false,
                "实时比对境内外高风险主体、PEP 与制裁名单，返回合规拦截建议（市场一键接入）。",
                "subject_name, id_or_org_code"),
            mcp("mcp-wealth-suitability", "私行理财适当性与双录核验", "财富管理 MCP 服务", "verify_suitability_and_dual_rec",
                "mcp://wealth-mcp/verify_suitability_and_dual_rec", "财管", "L1_LOW_WRITE", false,
                "校验客户风险测评有效期与产品风险等级匹配度，自动触发高风险产品双录留痕（市场一键接入）。",
                "ecif_cust_id(Session), product_code, risk_grade")
        );
    }

    private List<ObjectNode> builtInSkillCatalog() {
        return Arrays.asList(
            skill("skill-benefit-optimizer", "权益冲突图最优组合求解 Skill", "skill://benefit-conflict-solver",
                "零售", "确定性求解与讲解", true,
                "基于 STACKABLE_WITH 与 MUTUALLY_EXCLUSIVE_WITH 冲突图执行最大权重独立集求解，并输出透明省钱算式。",
                "1. 读取客户卡档与实时额度 → 2. 过滤硬资格 → 3. 冲突图求解最优组合 → 4. 生成 SDUI 对比卡"),
            skill("skill-credit-memo", "零贷结构化信审意见书生成 Skill", "skill://retail-credit-memo-writer",
                "风险", "报告与文档生成", true,
                "汇聚借款人事实快照、人行征信指标与命中的 EA 红线条款，自动生成带条款溯源的规范信审意见书。",
                "1. 脱敏组装借款人/押品/征信事实 → 2. 挂载 EA-BR/DR 条款 → 3. 生成结构化审批意见"),
            skill("skill-counterfactual", "拒件反事实可批方案测算 Skill", "skill://credit-counterfactual-advisor",
                "风险", "决策优化技能", true,
                "当信贷申请触发年龄+期限或 DTI/LTV 硬红线时，自动计算最小改动即可达标的可批反事实方案。",
                "1. 识别触发红线与偏差量 → 2. 枚举降期限/增共借/调额路径 → 3. 确定性复验全部红线"),
            skill("skill-scf-prelimit", "储能链反保预授信测算与拜访话术 Skill", "skill://energy-storage-scf-calculator",
                "对公", "产业拓客编排", true,
                "结合核心企业确权应收账款、2 跳担保风险扫描结果与产品目录，测算反向保理额度并生成客户经理拜访方案。",
                "1. 剔除 2 跳高危主体 → 2. 按 85% 折算预授信 → 3. 校验 CRM 撞单 → 4. 生成拜访策略"),
            skill("skill-kb-clause-qa", "知识工程制度条款检索与溯源问答 Skill", "skill://kb-clause-grounding-qa",
                "通用", "知识检索增强", true,
                "结合统一语义词典改写口语问法，调用知识工程混合检索召回制度切片，输出逐条带出处依据的精准答复。",
                "1. 统一语义同义/歧义归一化 → 2. Hybrid/GraphRAG 检索 → 3. 条款核验与溯源作答"),
            skill("skill-audit-gap", "外规内化缺口比对与整改建议 Skill", "skill://grc-regulation-gap-analyzer",
                "审计", "合规审计技能", false,
                "自动将新发监管条款与行内内控控制点库进行语义比对，识别未覆盖缺口并生成整改工单草案（市场一键引入）。",
                "1. 拆解外规强制要求 → 2. 检索内控矩阵 → 3. 标红控制缺口 → 4. 生成整改建议"),
            skill("skill-wm-portfolio", "私行大类资产配置诊断报告 Skill", "skill://private-bank-allocation-report",
                "财管", "财富顾问技能", false,
                "基于客户实时 AUM、持仓集中度与适当性风险等级，生成合规的大类资产再平衡建议报告（市场一键引入）。",
                "1. 拉取实时持仓与风评 → 2. 校验适当性红线 → 3. 测算分散化组合 → 4. 输出投顾报告")
        );
    }

    private ObjectNode mcp(String id, String name, String serverName, String toolName, String endpoint,
                           String domain, String riskHint, boolean installed, String desc, String inputSchema) {
        return json.createObjectNode()
            .put("id", id)
            .put("name", name)
            .put("serverName", serverName)
            .put("toolName", toolName)
            .put("endpoint", endpoint)
            .put("domain", domain)
            .put("riskHint", riskHint)
            .put("installed", installed)
            .put("custom", false)
            .put("description", desc)
            .put("inputSchema", inputSchema);
    }

    private ObjectNode skill(String id, String name, String skillUri, String domain, String category,
                             boolean installed, String desc, String stepsSummary) {
        return json.createObjectNode()
            .put("id", id)
            .put("name", name)
            .put("skillUri", skillUri)
            .put("domain", domain)
            .put("category", category)
            .put("installed", installed)
            .put("custom", false)
            .put("description", desc)
            .put("stepsSummary", stepsSummary);
    }

    private String req(JsonNode body, String key) {
        String v = body.path(key).asText("").trim();
        if (v.isEmpty()) throw new ResponseStatusException(BAD_REQUEST, "请填写 " + key);
        return v;
    }
}
