package local.bank;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.time.Instant;
import java.util.Arrays;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;
import static org.springframework.http.HttpStatus.*;

@RestController
@RequestMapping("/api/dictionary")
class Dictionary {
    private static final String KIND_TERM = "dict-term";
    private static final String KIND_BASE_CONCEPT = "dict-base-concept";
    private static final String KIND_SYNONYM = "dict-synonym";
    private static final String KIND_DOMAIN_CONCEPT = "dict-domain-concept";
    private static final String KIND_ACTION = "dict-action";
    private static final String KIND_RULE = "dict-rule";
    private static final String SEED_ID = "dictionary-seed-v1";
    private static final String SEED_EA_ID = "dictionary-ea-seed-v2";

    private final Store store;
    private final ObjectMapper json;
    private volatile boolean seeded = false;

    Dictionary(Store store, ObjectMapper json) {
        this.store = store;
        this.json = json;
    }

    @GetMapping
    ObjectNode overview() {
        ensureSeeded();
        ArrayNode terms = store.list(KIND_TERM);
        ArrayNode baseConcepts = store.list(KIND_BASE_CONCEPT);
        ArrayNode globalSynonyms = store.list(KIND_SYNONYM);
        ArrayNode manualDomainConcepts = store.list(KIND_DOMAIN_CONCEPT);
        ArrayNode standardActions = store.list(KIND_ACTION);
        ArrayNode commonRules = store.list(KIND_RULE);
        ArrayNode projects = store.list("project");

        Set<String> baseNames = new HashSet<>();
        Set<String> baseCodes = new HashSet<>();
        Map<String, String> codeToName = new HashMap<>();
        for (JsonNode bc : baseConcepts) {
            String name = bc.path("name").asText();
            String code = bc.path("code").asText();
            baseNames.add(name);
            baseCodes.add(code);
            codeToName.put(code, name);
        }

        // Enrich terms with linked conceptName
        for (JsonNode t : terms) {
            ObjectNode tn = (ObjectNode) t;
            String cc = tn.path("conceptCode").asText("");
            if (!cc.isEmpty() && codeToName.containsKey(cc)) {
                tn.put("conceptName", codeToName.get(cc));
            }
        }

        // Count definitional rules linked to each base concept
        Map<String, Integer> defRuleCounts = new HashMap<>();
        for (JsonNode rule : commonRules) {
            if (!"definitional".equals(rule.path("ruleKind").asText())) continue;
            String tc = rule.path("targetConcept").asText("");
            if (!tc.isEmpty()) {
                defRuleCounts.put(tc, defRuleCounts.getOrDefault(tc, 0) + 1);
            }
        }

        Set<String> globalSynonymTerms = new HashSet<>();
        ArrayNode synonyms = json.createArrayNode();
        for (JsonNode row : globalSynonyms) {
            ObjectNode item = ((ObjectNode) row).deepCopy();
            item.put("source", "global");
            globalSynonymTerms.add(item.path("term").asText());
            synonyms.add(item);
        }

        ArrayNode domainConcepts = json.createArrayNode();
        Map<String, Integer> baseRefs = new HashMap<>();

        for (JsonNode projectNode : projects) {
            ObjectNode project = ((ObjectNode) projectNode).deepCopy();
            DraftStructure.upgrade(project);
            String projectId = project.path("id").asText();
            String projectName = project.path("name").asText();
            String collectionName = project.path("collectionName").asText();
            int revision = project.path("revision").asInt();
            int stage = project.path("stage").asInt(1);

            for (JsonNode term : project.path("confirmedTerms")) {
                String kind = term.path("kind").asText();
                if (!Arrays.asList("alias", "related", "ambiguous").contains(kind)) continue;
                ObjectNode item = json.createObjectNode();
                item.put("id", "proj-" + projectId + "-" + term.path("term").asText());
                item.put("term", term.path("term").asText());
                item.put("kind", kind);
                item.set("targets", term.path("targets").deepCopy());
                item.put("context", term.path("context").asText(""));
                item.put("tag", projectName);
                item.put("source", "project");
                item.put("projectId", projectId);
                item.put("projectName", projectName);
                item.put("revision", revision);
                item.put("stage", stage);
                item.put("adopted", globalSynonymTerms.contains(term.path("term").asText()));
                synonyms.add(item);
            }

            for (JsonNode entity : project.path("draft").path("entities")) {
                String name = entity.path("name").asText();
                String code = entity.path("code").asText();
                boolean promoted = baseNames.contains(name) || baseCodes.contains(code);
                String parent = promoted ? name : guessParentConcept(name, code, baseNames);
                if (!parent.isEmpty()) baseRefs.put(parent, baseRefs.getOrDefault(parent, 0) + 1);

                ObjectNode item = json.createObjectNode();
                item.put("id", "proj-" + projectId + "-" + entity.path("id").asText());
                item.put("entityId", entity.path("id").asText());
                item.put("name", name);
                item.put("code", code);
                item.put("primaryKey", entity.path("primaryKey").asText("id"));
                item.set("properties", entity.path("properties").isArray() ? entity.path("properties").deepCopy() : json.createArrayNode());
                item.put("parentConcept", parent);
                item.put("definition", "来源领域项目「" + projectName + "」（修订 " + revision + "）的实体类型定义");
                item.put("status", promoted ? "已晋升" : (stage == 7 ? "已发布" : "构建中"));
                item.put("promoted", promoted);
                item.put("source", "project");
                item.put("projectId", projectId);
                item.put("projectName", projectName);
                item.put("collectionName", collectionName);
                item.put("revision", revision);
                item.put("stage", stage);
                domainConcepts.add(item);
            }
        }

        for (JsonNode row : manualDomainConcepts) {
            ObjectNode item = ((ObjectNode) row).deepCopy();
            String name = item.path("name").asText();
            String code = item.path("code").asText();
            boolean promoted = baseNames.contains(name) || baseCodes.contains(code);
            String parent = item.path("parentConcept").asText("");
            if (!parent.isEmpty()) baseRefs.put(parent, baseRefs.getOrDefault(parent, 0) + 1);
            item.put("source", "manual");
            item.put("promoted", promoted);
            if (promoted) item.put("status", "已晋升");
            domainConcepts.add(item);
        }

        for (JsonNode bc : baseConcepts) {
            ObjectNode node = (ObjectNode) bc;
            String name = node.path("name").asText();
            String code = node.path("code").asText();
            node.put("refCount", baseRefs.getOrDefault(name, 0));
            node.put("definitionalRuleCount",
                defRuleCounts.getOrDefault(name, 0) + defRuleCounts.getOrDefault(code, 0));
        }

        ObjectNode result = json.createObjectNode();
        result.set("terms", terms);
        result.set("baseConcepts", baseConcepts);
        result.set("synonyms", synonyms);
        result.set("domainConcepts", domainConcepts);
        result.set("standardActions", standardActions);
        result.set("commonRules", commonRules);
        return result;
    }

    @PostMapping("/{section}")
    ObjectNode create(@PathVariable String section, @RequestBody ObjectNode body) {
        ensureSeeded();
        String kind = kindOf(section);
        ObjectNode item = validateAndNormalize(section, body, null);
        item.put("id", nextId(section)).put("version", 1).put("updatedAt", Instant.now().toString());
        store.insert(kind, item);
        return overview();
    }

    @PutMapping("/{section}/{id}")
    ObjectNode update(@PathVariable String section, @PathVariable String id, @RequestBody ObjectNode body) {
        ensureSeeded();
        String kind = kindOf(section);
        ObjectNode existing = store.get(kind, id);
        int expectedVersion = body.has("version") ? body.path("version").asInt() : existing.path("version").asInt(1);
        ObjectNode updated = validateAndNormalize(section, body, id);
        updated.put("id", id).put("version", expectedVersion).put("updatedAt", Instant.now().toString());
        store.update(kind, updated, expectedVersion);
        return overview();
    }

    @DeleteMapping("/{section}/{id}")
    ObjectNode remove(@PathVariable String section, @PathVariable String id) {
        ensureSeeded();
        store.delete(kindOf(section), id);
        return overview();
    }

    @PostMapping("/domain-concepts/promote")
    ObjectNode promoteDomainConcept(@RequestBody ObjectNode body) {
        ensureSeeded();
        String name = requiredText(body, "name", 100);
        String code = requiredCode(body, "code");
        String category = optionalText(body, "category", 60, "领域晋升");
        String standardRef = optionalText(body, "standardRef", 120, "");
        String definition = optionalText(body, "definition", 500, "由领域概念晋升为全行基础概念");
        ArrayNode properties = normalizeStringArray(body.path("properties"));

        checkUniqueBaseConcept(name, code, null);
        ObjectNode base = json.createObjectNode()
            .put("id", nextId("base-concepts"))
            .put("version", 1)
            .put("eaId", "")
            .put("origin", "领域晋升")
            .put("name", name)
            .put("code", code)
            .put("standardRef", standardRef)
            .put("category", category)
            .put("definition", definition)
            .put("updatedAt", Instant.now().toString());
        base.set("properties", properties);
        store.insert(KIND_BASE_CONCEPT, base);

        String manualId = body.path("manualId").asText("").trim();
        if (!manualId.isEmpty() && store.exists(KIND_DOMAIN_CONCEPT, manualId)) {
            ObjectNode manual = store.get(KIND_DOMAIN_CONCEPT, manualId);
            int expected = manual.path("version").asInt(1);
            manual.put("status", "已晋升").put("parentConcept", name).put("updatedAt", Instant.now().toString());
            store.update(KIND_DOMAIN_CONCEPT, manual, expected);
        }
        return overview();
    }

    @PostMapping("/synonyms/adopt")
    ObjectNode adoptProjectSynonym(@RequestBody ObjectNode body) {
        ensureSeeded();
        ObjectNode item = validateAndNormalize("synonyms", body, null);
        item.put("id", nextId("synonyms")).put("version", 1).put("updatedAt", Instant.now().toString());
        store.insert(KIND_SYNONYM, item);
        return overview();
    }

    Map<String, String> globalAliases() {
        ensureSeeded();
        Map<String, String> aliases = new LinkedHashMap<>();
        for (JsonNode row : store.list(KIND_SYNONYM)) {
            if (!"alias".equals(row.path("kind").asText()) || row.path("targets").size() != 1) continue;
            String term = row.path("term").asText().trim();
            String target = row.path("targets").get(0).asText().trim();
            if (!term.isEmpty() && !target.isEmpty()) aliases.put(term, target);
        }
        return aliases;
    }

    ArrayNode commonRulesList() {
        ensureSeeded();
        return store.list(KIND_RULE);
    }

    ObjectNode runtimeGlossary() {
        ensureSeeded();
        ObjectNode glossary = json.createObjectNode();
        ArrayNode terms = glossary.putArray("terms");
        for (JsonNode row : store.list(KIND_TERM)) {
            terms.addObject()
                .put("name", row.path("name").asText())
                .put("matchType", row.path("matchType").asText("文本"))
                .put("target", row.path("target").asText())
                .put("conceptCode", row.path("conceptCode").asText(""))
                .put("definition", row.path("definition").asText());
        }
        ArrayNode synonyms = glossary.putArray("synonyms");
        for (JsonNode row : store.list(KIND_SYNONYM)) {
            ObjectNode item = synonyms.addObject()
                .put("term", row.path("term").asText())
                .put("kind", row.path("kind").asText())
                .put("context", row.path("context").asText(""));
            item.set("targets", row.path("targets").deepCopy());
        }
        return glossary;
    }

    private ObjectNode validateAndNormalize(String section, ObjectNode body, String excludeId) {
        ObjectNode item = json.createObjectNode();
        switch (section) {
            case "terms": {
                String name = requiredText(body, "name", 100);
                String matchType = optionalText(body, "matchType", 20, "文本");
                if (!Arrays.asList("文本", "正则").contains(matchType)) throw bad("匹配方式仅支持「文本」或「正则」");
                String target = requiredText(body, "target", 200);
                String definition = requiredText(body, "definition", 500);
                String tag = optionalText(body, "tag", 40, "通用标准");
                String conceptCode = optionalText(body, "conceptCode", 80, "");
                String eaId = optionalText(body, "eaId", 60, "");
                for (JsonNode existing : store.list(KIND_TERM)) {
                    if (excludeId != null && excludeId.equals(existing.path("id").asText())) continue;
                    if (name.equals(existing.path("name").asText())) throw conflict("基础业务术语「" + name + "」已存在");
                }
                item.put("name", name).put("matchType", matchType).put("target", target)
                    .put("definition", definition).put("tag", tag)
                    .put("conceptCode", conceptCode).put("eaId", eaId);
                return item;
            }
            case "base-concepts": {
                String name = requiredText(body, "name", 100);
                String code = requiredCode(body, "code");
                String standardRef = optionalText(body, "standardRef", 120, "");
                String category = optionalText(body, "category", 60, "通用基类");
                String definition = requiredText(body, "definition", 500);
                String eaId = optionalText(body, "eaId", 60, "");
                String origin = optionalText(body, "origin", 40, eaId.isEmpty() ? "平台维护" : "EA_STANDARD");
                ArrayNode properties = normalizeStringArray(body.path("properties"));
                checkUniqueBaseConcept(name, code, excludeId);
                item.put("name", name).put("code", code).put("standardRef", standardRef)
                    .put("category", category).put("definition", definition)
                    .put("eaId", eaId).put("origin", origin);
                item.set("properties", properties);
                return item;
            }
            case "synonyms": {
                String term = requiredText(body, "term", 100);
                String kind = requiredText(body, "kind", 20);
                if (!Arrays.asList("alias", "related", "ambiguous").contains(kind)) {
                    throw bad("词条类型仅支持同义词(alias)、近义词(related)或歧义词(ambiguous)");
                }
                ArrayNode targets = normalizeStringArray(body.path("targets"));
                if (targets.isEmpty()) throw bad("请至少填写一个标准目标词");
                if ("ambiguous".equals(kind) && targets.size() < 2) throw bad("歧义词至少需要两个候选消歧目标");
                String context = optionalText(body, "context", 500, "");
                String tag = optionalText(body, "tag", 40, "业务通用");
                for (JsonNode existing : store.list(KIND_SYNONYM)) {
                    if (excludeId != null && excludeId.equals(existing.path("id").asText())) continue;
                    if (term.equals(existing.path("term").asText())) throw conflict("全局词条「" + term + "」已存在");
                }
                item.put("term", term).put("kind", kind).put("context", context).put("tag", tag);
                item.set("targets", targets);
                return item;
            }
            case "domain-concepts": {
                String name = requiredText(body, "name", 100);
                String code = requiredCode(body, "code");
                String parentConcept = optionalText(body, "parentConcept", 100, "");
                String primaryKey = optionalText(body, "primaryKey", 80, "id");
                ArrayNode properties = normalizeStringArray(body.path("properties"));
                if (properties.isEmpty()) properties.add(primaryKey);
                String definition = optionalText(body, "definition", 500, "");
                String status = optionalText(body, "status", 20, "标准草案");
                if (!Arrays.asList("标准草案", "待晋升", "已发布", "已晋升").contains(status)) {
                    throw bad("领域概念状态无效");
                }
                for (JsonNode existing : store.list(KIND_DOMAIN_CONCEPT)) {
                    if (excludeId != null && excludeId.equals(existing.path("id").asText())) continue;
                    if (name.equals(existing.path("name").asText()) || code.equals(existing.path("code").asText())) {
                        throw conflict("领域概念「" + name + "」或标识「" + code + "」已存在");
                    }
                }
                item.put("name", name).put("code", code).put("parentConcept", parentConcept)
                    .put("primaryKey", primaryKey).put("definition", definition).put("status", status);
                item.set("properties", properties);
                return item;
            }
            case "standard-actions": {
                String actionId = requiredCode(body, "actionId");
                String displayName = requiredText(body, "displayName", 120);
                String eaId = optionalText(body, "eaId", 60, "");
                String domain = optionalText(body, "domain", 60, "全行通用");
                String targetConcept = optionalText(body, "targetConcept", 100, "银行产品");
                String riskLevel = optionalText(body, "riskLevel", 40, "L1_LOW_WRITE");
                if (!Arrays.asList("L0_READ_ONLY", "L1_LOW_WRITE", "L2_MEDIUM_SECURITY", "L3_HIGH_FINANCIAL").contains(riskLevel)) {
                    throw bad("风险等级须为 L0~L3 标准分级");
                }
                String authMethod = optionalText(body, "authMethod", 60,
                    "L0_READ_ONLY".equals(riskLevel) ? "AUTO_EXECUTE"
                    : ("L2_MEDIUM_SECURITY".equals(riskLevel) ? "NATIVE_BIOMETRIC_OR_SMS_OTP"
                    : ("L3_HIGH_FINANCIAL".equals(riskLevel) ? "NATIVE_TX_PAGE_HANDOFF" : "IN_CARD_ONE_TAP")));
                ArrayNode hooks = normalizeStringArray(body.path("harnessPreHooks"));
                String description = optionalText(body, "description", 500, "");
                String origin = optionalText(body, "origin", 40, eaId.isEmpty() ? "平台自定义" : "EA_STANDARD");
                for (JsonNode existing : store.list(KIND_ACTION)) {
                    if (excludeId != null && excludeId.equals(existing.path("id").asText())) continue;
                    if (actionId.equals(existing.path("actionId").asText())) {
                        throw conflict("标准动作编码「" + actionId + "」已存在");
                    }
                }
                item.put("actionId", actionId).put("displayName", displayName).put("eaId", eaId)
                    .put("domain", domain).put("targetConcept", targetConcept)
                    .put("riskLevel", riskLevel).put("authMethod", authMethod)
                    .put("description", description).put("origin", origin);
                item.set("harnessPreHooks", hooks);
                return item;
            }
            case "common-rules": {
                String ruleId = optionalText(body, "ruleId", 80, "");
                String name = requiredText(body, "name", 120);
                String ruleKind = requiredText(body, "ruleKind", 30);
                if (!Arrays.asList("definitional", "business").contains(ruleKind)) {
                    throw bad("规则类型仅支持定义性规则(definitional)或通用业务规则(business)");
                }
                String ruleCategory = optionalText(body, "ruleCategory", 30, "");
                if (!Arrays.asList("definitional", "constraint", "derivation", "conflict", "action_guard").contains(ruleCategory)) {
                    ruleCategory = inferCommonRuleCategory(ruleKind, name, body.path("expression").asText(""), body.path("description").asText(""));
                }
                String eaId = optionalText(body, "eaId", 60, "");
                String domain = optionalText(body, "domain", 60, "全行通用");
                String targetConcept = optionalText(body, "targetConcept", 100, "");
                String expression = requiredText(body, "expression", 500);
                String description = requiredText(body, "description", 500);
                boolean hardConstraint = body.path("hardConstraint").asBoolean("definitional".equals(ruleKind));
                String origin = optionalText(body, "origin", 40, eaId.isEmpty() ? "条线沉淀" : "EA_STANDARD");
                if (ruleId.isEmpty()) ruleId = ("definitional".equals(ruleKind) ? "EA_DR_" : "EA_BR_") + UUID.randomUUID().toString().substring(0, 6).toUpperCase();
                for (JsonNode existing : store.list(KIND_RULE)) {
                    if (excludeId != null && excludeId.equals(existing.path("id").asText())) continue;
                    if (ruleId.equals(existing.path("ruleId").asText())) {
                        throw conflict("通用规则编码「" + ruleId + "」已存在");
                    }
                }
                item.put("ruleId", ruleId).put("name", name).put("ruleKind", ruleKind).put("ruleCategory", ruleCategory).put("eaId", eaId)
                    .put("domain", domain).put("targetConcept", targetConcept).put("expression", expression)
                    .put("description", description).put("hardConstraint", hardConstraint).put("origin", origin);
                return item;
            }
            default:
                throw new ResponseStatusException(NOT_FOUND, "未知的标准资产分类");
        }
    }

    private void checkUniqueBaseConcept(String name, String code, String excludeId) {
        for (JsonNode existing : store.list(KIND_BASE_CONCEPT)) {
            if (excludeId != null && excludeId.equals(existing.path("id").asText())) continue;
            if (name.equals(existing.path("name").asText()) || code.equals(existing.path("code").asText())) {
                throw conflict("基础概念「" + name + "」或英文标识「" + code + "」已存在");
            }
        }
    }

    private String guessParentConcept(String name, String code, Set<String> baseNames) {
        if (baseNames.contains("银行产品") && (name.contains("产品") || name.contains("卡") || name.contains("基金") || name.contains("理财") || name.contains("贷款") || name.contains("存款") || name.contains("保险"))) {
            return "银行产品";
        }
        if (baseNames.contains("收费项") && (name.contains("费") || name.contains("利率") || code.toLowerCase().contains("fee"))) {
            return "收费项";
        }
        if (baseNames.contains("减免与权益条件") && (name.contains("减免") || name.contains("权益") || name.contains("条件") || name.contains("活动"))) {
            return "减免与权益条件";
        }
        if (baseNames.contains("相关机构") && (name.contains("机构") || name.contains("银行") || name.contains("公司") || name.contains("企业"))) {
            return "相关机构";
        }
        if (baseNames.contains("客户与参与人") && (name.contains("客户") || name.contains("人") || name.contains("角色"))) {
            return "客户与参与人";
        }
        return "";
    }

    private synchronized void ensureSeeded() {
        if (seeded && store.exists("meta", SEED_EA_ID)) return;
        String now = Instant.now().toString();

        if (!store.exists("meta", SEED_ID)) {
            insertTerm("BT-01", "标准年费", "文本", "FeeItem.standardFee / primaryFee",
                "信用卡在未享受优惠减免前按年度收取的基准年费金额，按条款区分主卡与附属卡或统一标准", "费用口径", "FeeItem", "EA-TERM-001", now);
            insertTerm("BT-02", "次年免年费", "文本", "WaiverCondition.nextYearSwipes",
                "持卡人在计费年度内满足刷卡次数或消费金额门槛后免除下一年度标准年费", "优惠减免", "WaiverCondition", "EA-TERM-002", now);
            insertTerm("BT-03", "首年免年费", "文本", "CardVariant.firstYearFree",
                "新核发信用卡首个计费年度免收标准年费，通常自核卡或卡片激活之日起计算", "优惠减免", "WaiverCondition", "EA-TERM-003", now);
            insertTerm("BT-04", "附属卡", "文本", "CardRole = supplementary",
                "由主卡持卡人申请为其直系亲属核发、与主卡共享授信额度的信用卡角色", "信用卡角色", "CustomerParty", "EA-TERM-004", now);
            insertTerm("BT-05", "持有天数", "文本", "HoldingPeriod.days",
                "基金或理财自确认份额日起至赎回申请日的自然日天数，用于匹配赎回费率档位", "基金理财", "BankProduct", "EA-TERM-005", now);
            insertTerm("BT-06", "存续期服务", "文本", "ProductStatus = servicing_only",
                "产品停售或暂停新增办理后，面向已持有客户继续提供的赎回、还款、续期、理赔等约定服务", "产品状态", "BankProduct", "EA-TERM-006", now);
            insertTerm("BT-07", "提前还款通知期", "文本", "PrepaymentRule.noticeDays",
                "住房贷款借款人申请部分提前还款或全部结清前须提前通知银行的最少天数", "信贷规则", "WaiverCondition", "EA-TERM-007", now);

            insertBaseConcept("BC-01", "银行产品", "BankProduct", "fibo:FinancialProduct", "产品基类",
                "银行自营或代销的存款、信用卡、贷款、理财、基金、保险等金融产品的顶层抽象类型",
                Arrays.asList("productId", "productName", "category", "currency", "status"), "EA-CON-001", "EA_STANDARD", now);
            insertBaseConcept("BC-02", "收费项", "FeeItem", "fibo:Fee", "定价与费用",
                "产品在申请、持有、交易、赎回或违约等环节向客户收取的标准费用与费率项目",
                Arrays.asList("feeCode", "feeType", "amount", "rate", "billingPeriod"), "EA-CON-002", "EA_STANDARD", now);
            insertBaseConcept("BC-03", "减免与权益条件", "WaiverCondition", "fibo:ConditionPrecedent", "规则与条件",
                "费用减免、利率优惠或产品权益生效所需满足的次数、金额、持有期、渠道及例外条款",
                Arrays.asList("conditionCode", "threshold", "channel", "validPeriod"), "EA-CON-003", "EA_STANDARD", now);
            insertBaseConcept("BC-04", "客户与参与人", "CustomerParty", "fibo:Customer", "参与人",
                "涉及产品办理与存续服务的自然人或机构角色，如主卡人、附属卡人、借款人、投保人",
                Arrays.asList("partyRole", "customerSegment", "eligibility"), "EA-CON-004", "EA_STANDARD", now);
            insertBaseConcept("BC-05", "相关机构", "Organization", "fibo:FinancialInstitution", "机构职责",
                "承担发行、管理、代销、托管、承保、理赔及贷后服务职责的本行与合作机构",
                Arrays.asList("orgCode", "orgName", "roleType"), "EA-CON-005", "EA_STANDARD", now);
            insertBaseConcept("BC-06", "来源条款与依据", "SourceClause", "fibo:ContractualElement", "合规溯源",
                "支撑产品属性与业务规则的产品说明书、收费价目表、合同条款及活动公告切片",
                Arrays.asList("documentId", "clauseAnchor", "effectiveDate"), "EA-CON-006", "EA_STANDARD", now);

            insertSynonym("DS-01", "副卡", "alias", Arrays.asList("附属卡"),
                "客户咨询与一线话术中对「附属卡」的常用简称，检索、实例化与问答自动归一化至标准角色词", "信用卡", now);
            insertSynonym("DS-02", "主卡人", "alias", Arrays.asList("主卡持卡人"),
                "信用卡主卡申请与账单责任主体的口语简称", "信用卡", now);
            insertSynonym("DS-03", "刷卡次数", "related", Arrays.asList("消费笔数", "有效交易次数"),
                "用于年费减免门槛的近义召回扩展，具体是否限定计积分消费仍须回查条款原文", "优惠减免", now);
            insertSynonym("DS-04", "白金卡", "ambiguous", Arrays.asList("标准白金精英版", "标准白金高端版"),
                "简称对应多款不同年费与次年减免政策的白金信用卡品种，问答遇到时须先澄清具体卡种", "卡种消歧", now);
            insertSynonym("DS-05", "提前还贷", "ambiguous", Arrays.asList("部分提前还款", "全部提前结清"),
                "不同提前还款方式在通知期限、手续费与利息重算上口径不同，需引导客户明确办理类型", "信贷消歧", now);

            insertDomainConcept("DC-01", "信用卡产品", "CreditCardProduct", "银行产品", "productId",
                Arrays.asList("productId", "cardName", "cardTier", "primaryFee", "supplementaryFee", "firstYearFree"),
                "零售信用卡产品领域概念，承载卡等级、主附卡年费与次年减免等业务属性", "标准草案", now);
            insertDomainConcept("DC-02", "理财与基金产品", "InvestmentProduct", "银行产品", "productCode",
                Arrays.asList("productCode", "productName", "shareClass", "riskLevel", "holdingPeriod"),
                "本行代销及自营理财、公募基金（LOF/ETF 等）的统一领域概念", "标准草案", now);
            insertDomainConcept("DC-03", "住房贷款产品", "HousingLoanProduct", "银行产品", "loanProductId",
                Arrays.asList("loanProductId", "loanPurpose", "rateBenchmark", "prepaymentNoticeDays"),
                "个人住房贷款领域概念，涵盖利率定价基准、加减点与提前还款规则", "待晋升", now);

            store.insert("meta", json.createObjectNode().put("id", SEED_ID).put("version", 1).put("seededAt", now));
        }

        if (!store.exists("meta", SEED_EA_ID)) {
            // Backfill EA linkage metadata onto existing v1 seed terms & base concepts without overwriting user edits
            backfillEaLinkage();

            // Add EA-aligned financial terms (DTI / LTV / 连三累六)
            insertTerm("BT-08", "收入负债比 (DTI)", "文本", "metric:total_monthly_debt / monthly_income",
                "借款人月均负债支出占月均税后收入的比例，属于全行零售信贷核心风控定义指标", "风控指标", "CustomerParty", "EA-TERM-008", now);
            insertTerm("BT-09", "抵质押率 (LTV)", "文本", "CollateralAsset.loan_principal / appraised_value",
                "贷款本金与押品评估价值的比率，住宅类押品标准上限 70%", "押品指标", "BankProduct", "EA-TERM-009", now);
            insertTerm("BT-10", "连三累六", "文本", "credit_overdue_consec >= 3 || credit_overdue_total >= 6",
                "近 24 个月个人征信连续 3 期或累计 6 期逾期的全行授信禁入定义口径", "征信口径", "CustomerParty", "EA-TERM-010", now);

            // Seed EA Standard Action Concepts (动作概念 + Harness L0~L3契约)
            insertAction("SA-01", "EA-ACT-001", "ACT_GET_CUST_BENEFITS", "查询客户权益余量与临期状态", "手机银行 / 权益", "减免与权益条件",
                "L0_READ_ONLY", "AUTO_EXECUTE", Arrays.asList("INJECT_SESSION_CUST_ID", "MASK_L3_FIELDS"),
                "对接行内权益中台实时查询客户名下权益余量、报名状态与到期倒计时", "EA_STANDARD", now);
            insertAction("SA-02", "EA-ACT-002", "ACT_SOLVE_OPTIMAL_BENEFIT_PLAN", "确定性求解最优用卡与叠加权益方案", "手机银行 / 权益", "减免与权益条件",
                "L0_READ_ONLY", "AUTO_EXECUTE", Arrays.asList("INJECT_SESSION_CUST_ID", "ENFORCE_DETERMINISTIC_SOLVER_ONLY"),
                "基于权益冲突图最大权重独立集求解器输出可解释的最省钱组合方案", "EA_STANDARD", now);
            insertAction("SA-03", "EA-ACT-003", "ACT_ENROLL_BENEFIT", "报名权益活动 / 领券", "手机银行 / 权益", "减免与权益条件",
                "L1_LOW_WRITE", "IN_CARD_ONE_TAP", Arrays.asList("VERIFY_CARD_OWNERSHIP", "CHECK_GLOBAL_QUOTA_GT_ZERO", "GENERATE_IDEMPOTENCY_KEY"),
                "低危写入类动作，校验持卡归属与实时库存后支持一键幂等报名", "EA_STANDARD", now);
            insertAction("SA-04", "EA-ACT-004", "ACT_SET_OVERSEAS_SWITCH", "修改银行卡境外交易通道开关", "卡务安全", "银行产品",
                "L2_MEDIUM_SECURITY", "NATIVE_BIOMETRIC_OR_SMS_OTP", Arrays.asList("VERIFY_CARD_OWNERSHIP", "CHECK_CARD_STATUS_NORMAL", "CHECK_ANTI_FRAUD_NOT_RESTRICTED"),
                "中危安全控制动作，强拉起手机银行生物识别或短信 OTP 验签", "EA_STANDARD", now);
            insertAction("SA-05", "EA-ACT-005", "ACT_FX_PREFILL_ORDER", "购汇交易预填并跳转原生确认页", "外汇与动账", "银行产品",
                "L3_HIGH_FINANCIAL", "NATIVE_TX_PAGE_HANDOFF", Arrays.asList("CHECK_ANNUAL_FX_QUOTA_50K_USD", "CHECK_DEBIT_BALANCE_SUFFICIENT"),
                "高危动账动作，严禁 Agent 直接扣款，仅加密预填参数并跳转原生交易页", "EA_STANDARD", now);
            insertAction("SA-06", "EA-ACT-006", "ACT_EVAL_CREDIT_ELIGIBILITY", "零售信贷准入资格与红线校验", "零售信贷", "客户与参与人",
                "L0_READ_ONLY", "AUTO_EXECUTE", Arrays.asList("INJECT_SESSION_CUST_ID", "ENFORCE_HARD_REDLINE_RULES"),
                "执行年龄+期限、DTI、征信连三累六与抵押率确定性规则评估并输出反事实建议", "EA_STANDARD", now);
            insertAction("SA-07", "EA-ACT-007", "ACT_TRACE_GUARANTEE_RISK", "对公多跳担保圈与产业链风险穿透", "对公授信", "相关机构",
                "L0_READ_ONLY", "AUTO_EXECUTE", Arrays.asList("VERIFY_CORP_ROLE_PERMISSION", "LIMIT_MAX_HOPS_3"),
                "沿股权、上下游供应与担保边做 2~3 跳图谱穿透，输出风险传导路径与授信机会", "EA_STANDARD", now);
            insertAction("SA-08", "EA-ACT-008", "ACT_CREATE_VISIT_TASK", "生成客户经理产业链拓客拜访任务", "对公授信", "相关机构",
                "L1_LOW_WRITE", "IN_CARD_ONE_TAP", Arrays.asList("VERIFY_RM_PORTFOLIO_SCOPE", "GENERATE_IDEMPOTENCY_KEY"),
                "将图谱识别出的高潜力链属企业一键推送至 CRM 客户经理待办", "EA_STANDARD", now);

            // Seed EA Definitional Rules (定义性规则)
            insertRule("CR-01", "EA-DR-001", "DR_SUPP_CARD_DEPENDS_PRIMARY", "附属卡依附主卡定义规则", "definitional",
                "信用卡", "银行产品", "supplementary_card.primary_card_id != null && primary_card.status == 'NORMAL'",
                "【定义性结构约束】任何附属卡实例必须依附于同一主卡人名下的有效主卡，不得脱离主卡独立存在", true, "EA_STANDARD", now);
            insertRule("CR-02", "EA-DR-002", "DR_DTI_FORMULA", "收入负债比 (DTI) 派生计算定义", "definitional",
                "零售信贷", "客户与参与人", "customer.dti = (customer.monthly_existing_debt + loan.monthly_payment) / customer.monthly_after_tax_income",
                "【定义性派生公式】全行统一 DTI 指标定义，由系统确定性计算，严禁大模型自行估算", true, "EA_STANDARD", now);
            insertRule("CR-03", "EA-DR-003", "DR_LTV_FORMULA", "押品抵质押率 (LTV) 派生计算定义", "definitional",
                "零售信贷", "银行产品", "collateral.ltv = loan.principal_amount / collateral.appraised_value",
                "【定义性派生公式】贷款本金与押品评估价值的比率定义，作为押品风控审批的统一口径", true, "EA_STANDARD", now);
            insertRule("CR-04", "EA-DR-004", "DR_OVERDUE_3_6_DEF", "征信「连三累六」不良定义规则", "definitional",
                "全行通用", "客户与参与人", "credit.is_severe_overdue = (credit.max_consec_overdue_24m >= 3) || (credit.total_overdue_24m >= 6)",
                "【定义性分类规则】近 24 个月连续逾期≥3期或累计逾期≥6期即自动归类为严重逾期客群", true, "EA_STANDARD", now);
            insertRule("CR-05", "EA-DR-005", "DR_MUTEX_SYMMETRIC", "权益互斥边对称性定义规则", "definitional",
                "手机银行 / 权益", "减免与权益条件", "forall (a, b): MUTUALLY_EXCLUSIVE_WITH(a, b) <=> MUTUALLY_EXCLUSIVE_WITH(b, a) && cardinality == 'N:N'",
                "【定义性图谱约束】权益互斥关系必须为对称 N:N 边，建模质检阶段自动校验", true, "EA_STANDARD", now);

            // Seed EA Common Business Rules (通用业务规则库)
            insertRule("CR-06", "EA-BR-001", "BR_SESSION_CUST_INJECTION", "客户身份 Session 强注入安全红线", "business",
                "全行通用", "客户与参与人", "action.harnessPreHooks contains 'INJECT_SESSION_CUST_ID' && neverExposeToLlm contains ['full_card_no', 'id_card_no']",
                "【全行硬红线】涉及个人客户数据的查询/办理动作必须从登录态强注入 ecif_cust_id，严禁采信 LLM 传入客户号", true, "EA_STANDARD", now);
            insertRule("CR-07", "EA-BR-002", "BR_L2_L3_AUTH_GUARD", "L2/L3 风险动作强鉴权与原生页隔离红线", "business",
                "全行通用", "银行产品", "(riskLevel == 'L2_MEDIUM_SECURITY' => auth == 'BIOMETRIC_OR_OTP') && (riskLevel == 'L3_HIGH_FINANCIAL' => auth == 'NATIVE_HANDOFF')",
                "【全行硬红线】修改安全开关须生物识别/短信验签，高危动账须跳转手机银行原生确认页", true, "EA_STANDARD", now);
            insertRule("CR-08", "EA-BR-003", "BR_RETAIL_LOAN_AGE_70", "零售贷款「借款人年龄 + 贷款期限 ≤ 70 年」红线", "business",
                "零售信贷", "客户与参与人", "customer.age + loan.term_years <= 70",
                "【信贷硬红线】自然人消费贷/房贷年龄与期限之和不得超过 70 岁，超限自动拦截并输出最大可贷期限反事实建议", true, "EA_STANDARD", now);
            insertRule("CR-09", "EA-BR-004", "BR_CONSUMER_LOAN_TERM_BRANCH", "消费贷期限条件分支规则（抵押 ≤ 20 年 / 纯信用 ≤ 10 年）", "business",
                "零售信贷", "银行产品", "(loan.has_mortgage ? loan.term_years <= 20 : loan.term_years <= 10) && collateral.ltv <= 0.70",
                "【领域通用规则】解决跨制度期限冲突：有住宅抵押最长 20 年且 LTV≤70%，纯信用消费贷最长 10 年", false, "EA_STANDARD", now);
            insertRule("CR-10", "EA-BR-005", "BR_FX_ANNUAL_50K_USD", "个人年度便利化结售汇 5 万美元额度红线", "business",
                "外汇与动账", "银行产品", "customer.fx_used_usd_ytd + order.amount_usd <= 50000",
                "【监管硬红线】境内个人购汇/结汇须受国家外汇管理局年度等值 5 万美元便利化额度约束", true, "EA_STANDARD", now);
            insertRule("CR-11", "EA-BR-006", "BR_CORP_GUARANTEE_RING_WARN", "对公 2 跳担保圈关联风险传导预警规则", "business",
                "对公授信", "相关机构", "exists path(corp -[GUARANTEES*1..2]-> target) where target.risk_level in ['WATCH', 'DEFAULT']",
                "【领域通用规则】对公授信前自动穿透 2 跳担保链路，命中关注/违约主体立即触发风险传导提示", false, "条线沉淀", now);

            store.insert("meta", json.createObjectNode().put("id", SEED_EA_ID).put("version", 1).put("seededAt", now));
        }

        // Ensure all existing EA common rules carry explicit ruleCategory
        for (JsonNode rowNode : store.list(KIND_RULE)) {
            if (!(rowNode instanceof ObjectNode)) continue;
            ObjectNode row = (ObjectNode) rowNode;
            if (row.path("ruleCategory").asText("").isEmpty()) {
                int v = row.path("version").asInt(1);
                row.put("ruleCategory", inferCommonRuleCategory(
                    row.path("ruleKind").asText(""),
                    row.path("name").asText(""),
                    row.path("expression").asText(""),
                    row.path("description").asText("")));
                store.update(KIND_RULE, row, v);
            }
        }

        seeded = true;
    }

    private void backfillEaLinkage() {
        Map<String, String[]> termMap = new HashMap<>();
        termMap.put("BT-01", new String[]{"FeeItem", "EA-TERM-001"});
        termMap.put("BT-02", new String[]{"WaiverCondition", "EA-TERM-002"});
        termMap.put("BT-03", new String[]{"WaiverCondition", "EA-TERM-003"});
        termMap.put("BT-04", new String[]{"CustomerParty", "EA-TERM-004"});
        termMap.put("BT-05", new String[]{"BankProduct", "EA-TERM-005"});
        termMap.put("BT-06", new String[]{"BankProduct", "EA-TERM-006"});
        termMap.put("BT-07", new String[]{"WaiverCondition", "EA-TERM-007"});
        for (Map.Entry<String, String[]> e : termMap.entrySet()) {
            if (!store.exists(KIND_TERM, e.getKey())) continue;
            ObjectNode row = store.get(KIND_TERM, e.getKey());
            if (row.path("eaId").asText("").isEmpty()) {
                int v = row.path("version").asInt(1);
                row.put("conceptCode", e.getValue()[0]).put("eaId", e.getValue()[1]);
                store.update(KIND_TERM, row, v);
            }
        }
        Map<String, String> bcMap = new HashMap<>();
        bcMap.put("BC-01", "EA-CON-001");
        bcMap.put("BC-02", "EA-CON-002");
        bcMap.put("BC-03", "EA-CON-003");
        bcMap.put("BC-04", "EA-CON-004");
        bcMap.put("BC-05", "EA-CON-005");
        bcMap.put("BC-06", "EA-CON-006");
        for (Map.Entry<String, String> e : bcMap.entrySet()) {
            if (!store.exists(KIND_BASE_CONCEPT, e.getKey())) continue;
            ObjectNode row = store.get(KIND_BASE_CONCEPT, e.getKey());
            if (row.path("eaId").asText("").isEmpty()) {
                int v = row.path("version").asInt(1);
                row.put("eaId", e.getValue()).put("origin", "EA_STANDARD");
                store.update(KIND_BASE_CONCEPT, row, v);
            }
        }
        // Backfill ruleCategory on all common rules
        for (JsonNode rowNode : store.list(KIND_RULE)) {
            if (!(rowNode instanceof ObjectNode)) continue;
            ObjectNode row = (ObjectNode) rowNode;
            if (row.path("ruleCategory").asText("").isEmpty()) {
                int v = row.path("version").asInt(1);
                row.put("ruleCategory", inferCommonRuleCategory(
                    row.path("ruleKind").asText(""),
                    row.path("name").asText(""),
                    row.path("expression").asText(""),
                    row.path("description").asText("")));
                store.update(KIND_RULE, row, v);
            }
        }
    }

    private String inferCommonRuleCategory(String ruleKind, String name, String expr, String desc) {
        if ("definitional".equals(ruleKind)) return "definitional";
        String hay = (name + " " + expr + " " + desc).toLowerCase(java.util.Locale.ROOT);
        if (hay.contains("session") || hay.contains("prehook") || hay.contains("鉴权") || hay.contains("验签") || hay.contains("原生页") || hay.contains("守卫")) {
            return "action_guard";
        }
        if (hay.contains("互斥") || hay.contains("叠加") || hay.contains("冲突") || hay.contains("覆盖")) {
            return "conflict";
        }
        if (hay.contains("传导") || hay.contains("分支") || hay.contains("预警") || hay.contains("穿透") || hay.contains("推导")) {
            return "derivation";
        }
        if (hay.contains("公式") || hay.contains("定义") || hay.contains("口径")) {
            return "definitional";
        }
        return "constraint";
    }

    private void insertTerm(String id, String name, String matchType, String target, String definition, String tag,
                            String conceptCode, String eaId, String now) {
        if (store.exists(KIND_TERM, id)) return;
        store.insert(KIND_TERM, json.createObjectNode().put("id", id).put("version", 1)
            .put("name", name).put("matchType", matchType).put("target", target)
            .put("definition", definition).put("tag", tag)
            .put("conceptCode", conceptCode).put("eaId", eaId).put("updatedAt", now));
    }

    private void insertBaseConcept(String id, String name, String code, String standardRef, String category,
                                   String definition, List<String> props, String eaId, String origin, String now) {
        if (store.exists(KIND_BASE_CONCEPT, id)) return;
        ObjectNode node = json.createObjectNode().put("id", id).put("version", 1)
            .put("name", name).put("code", code).put("standardRef", standardRef)
            .put("category", category).put("definition", definition)
            .put("eaId", eaId).put("origin", origin).put("updatedAt", now);
        ArrayNode arr = node.putArray("properties");
        props.forEach(arr::add);
        store.insert(KIND_BASE_CONCEPT, node);
    }

    private void insertSynonym(String id, String term, String kind, List<String> targets, String context, String tag, String now) {
        if (store.exists(KIND_SYNONYM, id)) return;
        ObjectNode node = json.createObjectNode().put("id", id).put("version", 1)
            .put("term", term).put("kind", kind).put("context", context).put("tag", tag).put("updatedAt", now);
        ArrayNode arr = node.putArray("targets");
        targets.forEach(arr::add);
        store.insert(KIND_SYNONYM, node);
    }

    private void insertDomainConcept(String id, String name, String code, String parentConcept, String primaryKey,
                                     List<String> props, String definition, String status, String now) {
        if (store.exists(KIND_DOMAIN_CONCEPT, id)) return;
        ObjectNode node = json.createObjectNode().put("id", id).put("version", 1)
            .put("name", name).put("code", code).put("parentConcept", parentConcept)
            .put("primaryKey", primaryKey).put("definition", definition).put("status", status).put("updatedAt", now);
        ArrayNode arr = node.putArray("properties");
        props.forEach(arr::add);
        store.insert(KIND_DOMAIN_CONCEPT, node);
    }

    private void insertAction(String id, String eaId, String actionId, String displayName, String domain, String targetConcept,
                              String riskLevel, String authMethod, List<String> hooks, String description, String origin, String now) {
        if (store.exists(KIND_ACTION, id)) return;
        ObjectNode node = json.createObjectNode().put("id", id).put("version", 1)
            .put("eaId", eaId).put("actionId", actionId).put("displayName", displayName)
            .put("domain", domain).put("targetConcept", targetConcept)
            .put("riskLevel", riskLevel).put("authMethod", authMethod)
            .put("description", description).put("origin", origin).put("updatedAt", now);
        ArrayNode arr = node.putArray("harnessPreHooks");
        hooks.forEach(arr::add);
        store.insert(KIND_ACTION, node);
    }

    private void insertRule(String id, String eaId, String ruleId, String name, String ruleKind, String domain,
                            String targetConcept, String expression, String description, boolean hardConstraint, String origin, String now) {
        if (store.exists(KIND_RULE, id)) return;
        String ruleCategory = inferCommonRuleCategory(ruleKind, name, expression, description);
        store.insert(KIND_RULE, json.createObjectNode().put("id", id).put("version", 1)
            .put("eaId", eaId).put("ruleId", ruleId).put("name", name).put("ruleKind", ruleKind).put("ruleCategory", ruleCategory)
            .put("domain", domain).put("targetConcept", targetConcept).put("expression", expression)
            .put("description", description).put("hardConstraint", hardConstraint)
            .put("origin", origin).put("updatedAt", now));
    }

    private String kindOf(String section) {
        switch (section) {
            case "terms": return KIND_TERM;
            case "base-concepts": return KIND_BASE_CONCEPT;
            case "synonyms": return KIND_SYNONYM;
            case "domain-concepts": return KIND_DOMAIN_CONCEPT;
            case "standard-actions": return KIND_ACTION;
            case "common-rules": return KIND_RULE;
            default: throw new ResponseStatusException(NOT_FOUND, "未知的标准资产分类");
        }
    }

    private String nextId(String section) {
        String prefix;
        switch (section) {
            case "terms": prefix = "BT-"; break;
            case "base-concepts": prefix = "BC-"; break;
            case "synonyms": prefix = "DS-"; break;
            case "standard-actions": prefix = "SA-"; break;
            case "common-rules": prefix = "CR-"; break;
            default: prefix = "DC-"; break;
        }
        return prefix + UUID.randomUUID().toString().substring(0, 8).toUpperCase();
    }

    private String requiredText(JsonNode body, String field, int maxLen) {
        String value = body.path(field).asText("").trim();
        if (value.isEmpty() || value.length() > maxLen) throw bad("请填写有效的 " + field + "（1~" + maxLen + " 字符）");
        return value;
    }

    private String optionalText(JsonNode body, String field, int maxLen, String fallback) {
        String value = body.path(field).asText("").trim();
        if (value.isEmpty()) return fallback;
        if (value.length() > maxLen) throw bad(field + " 不能超过 " + maxLen + " 字符");
        return value;
    }

    private String requiredCode(JsonNode body, String field) {
        String code = body.path(field).asText("").trim();
        if (!code.matches("[a-zA-Z_][a-zA-Z0-9_]{0,79}")) throw bad("英文标识须为字母或下划线开头的字母数字组合");
        return code;
    }

    private ArrayNode normalizeStringArray(JsonNode node) {
        Set<String> items = new LinkedHashSet<>();
        if (node.isArray()) {
            for (JsonNode el : node) {
                String v = el.asText("").trim();
                if (!v.isEmpty() && v.length() <= 100) items.add(v);
            }
        } else if (node.isTextual()) {
            for (String part : node.asText().split("[,，、;；\\n]+")) {
                String v = part.trim();
                if (!v.isEmpty() && v.length() <= 100) items.add(v);
            }
        }
        ArrayNode result = json.createArrayNode();
        items.forEach(result::add);
        return result;
    }

    private ResponseStatusException bad(String reason) { return new ResponseStatusException(BAD_REQUEST, reason); }
    private ResponseStatusException conflict(String reason) { return new ResponseStatusException(CONFLICT, reason); }

    @ExceptionHandler(ResponseStatusException.class)
    @ResponseBody
    org.springframework.http.ResponseEntity<ObjectNode> handle(ResponseStatusException error) {
        return org.springframework.http.ResponseEntity.status(error.getStatus())
            .body(json.createObjectNode().put("message", error.getReason()));
    }
}
