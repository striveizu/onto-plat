package local.bank;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.net.URI;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;
import org.springframework.web.server.ResponseStatusException;
import static org.springframework.http.HttpStatus.*;

@RestController
@RequestMapping("/api")
class Workflow {
    private static final String AGENT_MODE = "AgentScope 2.0.5";
    private static final String PRODUCT_LOOKUP = "查询产品资料";
    private static final String FEE_LOOKUP = "查询标准年费";
    private static final String FEE_WAIVER = "判断次年减免资格";
    private final Store store;
    private final Map<String, KnowledgeSource> providers;
    private final Secrets secrets;
    private final ObjectMapper json;
    private final Remote remote;
    private final String agent;
    private final TransactionTemplate transactions;
    private final Dictionary dictionary;
    private final ScenarioCopilot copilot;

    Workflow(Store store, Map<String, KnowledgeSource> providers, Secrets secrets, ObjectMapper json, Remote remote, PlatformTransactionManager manager,
             Dictionary dictionary, ScenarioCopilot copilot,
             @Value("${BANK_AGENT_URL:http://127.0.0.1:18082}") String agent) {
        this.store = store;
        this.providers = providers;
        this.secrets = secrets;
        this.json = json;
        this.remote = remote;
        this.agent = agent;
        this.transactions = new TransactionTemplate(manager);
        this.dictionary = dictionary;
        this.copilot = copilot;
    }

    @GetMapping("/health")
    JsonNode health() {
        return remote.request(agent + "/health", "", "", null, "AgentScope");
    }

    @GetMapping("/sources")
    ArrayNode sources() {
        ArrayNode sources = store.list("source");
        sources.forEach(s -> showCredentialStatus((ObjectNode) s));
        return sources;
    }

    @PostMapping("/sources")
    ObjectNode connect(@RequestBody ObjectNode body) {
        String url = required(body, "url").replaceAll("/+$", "");
        boolean allowDockerHost = "true".equalsIgnoreCase(System.getenv("BANK_ALLOW_DOCKER_HOST"));
        URI uri;
        try {
            uri = URI.create(url);
            String host = uri.getHost();
            boolean dockerHost = "host.docker.internal".equals(host) && allowDockerHost;
            if (!"http".equals(uri.getScheme()) || !("127.0.0.1".equals(host) || "localhost".equals(host) || dockerHost)
                || uri.getUserInfo() != null || !uri.getPath().isEmpty() || uri.getQuery() != null || uri.getFragment() != null) {
                throw new IllegalArgumentException();
            }
        } catch (IllegalArgumentException e) {
            throw error(BAD_REQUEST, allowDockerHost
                ? "请输入本机 WeKnora 后端地址，如 http://host.docker.internal:8080 或 http://127.0.0.1:8080"
                : "请输入本机 WeKnora 后端地址，如 http://127.0.0.1:8080");
        }
        String credential = body.path("apiKey").asText().trim();
        if (credential.contains("\r") || credential.contains("\n") || credential.length() > 8192) {
            throw error(BAD_REQUEST, "凭证格式无效");
        }
        ObjectNode source = asset().put("name", required(body, "name")).put("url", url)
            .put("type", "weknora").put("credential", secrets.seal(credential));
        ArrayNode collections;
        try {
            collections = provider(source).collections(source);
        } catch (ResponseStatusException e) {
            boolean isLoopback = "127.0.0.1".equals(uri.getHost()) || "localhost".equals(uri.getHost());
            if (!allowDockerHost || !isLoopback || e.getStatus() != BAD_GATEWAY
                || e.getReason() == null || !e.getReason().contains("不可达")) {
                throw e;
            }
            String dockerUrl = uri.getScheme() + "://host.docker.internal" + (uri.getPort() > 0 ? ":" + uri.getPort() : "");
            source.put("url", dockerUrl);
            collections = provider(source).collections(source);
        }
        store.insert("source", source);
        showCredentialStatus(source);
        source.set("collections", collections);
        return source;
    }

    private void showCredentialStatus(ObjectNode source) {
        JsonNode encrypted = source.remove("credential");
        if (encrypted != null && !encrypted.asText().isEmpty()) {
            source.put("credentialStatus", "saved");
        } else {
            source.put("credentialStatus", System.getenv().getOrDefault("WEKNORA_API_KEY", "").isEmpty()
                ? "unconfigured" : "environment");
        }
    }

    @GetMapping("/sources/{id}/collections")
    ArrayNode collections(@PathVariable String id) {
        ObjectNode source = store.get("source", id);
        return provider(source).collections(source);
    }

    @GetMapping("/sources/{id}/collections/{collection}/documents")
    ArrayNode documents(@PathVariable String id, @PathVariable String collection) {
        ObjectNode source = store.get("source", id);
        return provider(source).documents(source, collection);
    }

    @PostMapping("/sources/{id}/collections/{collection}/search")
    ArrayNode search(@PathVariable String id, @PathVariable String collection, @RequestBody ObjectNode body) {
        ObjectNode source = store.get("source", id);
        ArrayNode results = json.createArrayNode();
        for (JsonNode hit : provider(source).search(source, collection, required(body, "query"))) {
            ObjectNode reviewed = provider(source).chunk(source, collection, hit.path("id").asText());
            if (!hit.path("title").asText().isEmpty()) reviewed.put("title", hit.path("title").asText());
            results.add(reviewed);
        }
        return results;
    }

    @GetMapping("/projects")
    ArrayNode projects() {
        ArrayNode rows = store.list("project");
        rows.forEach(p -> ((ObjectNode) p).remove("chunks"));
        return rows;
    }

    @PostMapping("/projects")
    ObjectNode create(@RequestBody ObjectNode body) {
        String templateId = body.path("templateId").asText("").trim();
        String background = body.path("background").asText("").trim();
        JsonNode domains = body.path("domains");
        JsonNode enabledLayers = body.path("enabledLayers");
        if (!templateId.isEmpty()) {
            return copilot.createFromTemplate(body.path("name").asText(""), templateId, background, domains, enabledLayers);
        }
        String source = body.path("sourceId").asText("").trim();
        String collection = body.path("collectionId").asText("").trim();
        if (source.isEmpty() && collection.isEmpty()) {
            return copilot.createBlankCustom(required(body, "name"), background, domains, enabledLayers);
        }
        if (source.isEmpty() || collection.isEmpty()) {
            throw error(BAD_REQUEST, "请选择当前连接可读取的知识库");
        }
        for (JsonNode row : collections(source)) {
            if (collection.equals(row.path("id").asText())) {
                ObjectNode project = asset().put("stage", 1).put("revision", 0).put("name", required(body, "name"))
                    .put("sourceId", source).put("collectionId", collection).put("collectionName", row.path("name").asText());
                if (!background.isEmpty()) project.put("requirement", background);
                copilot.applyProjectMeta(project, background, domains,
                    enabledLayers.isObject() ? enabledLayers : copilot.normalizeEnabledLayers(null, false, false));
                store.insert("project", project);
                return project;
            }
        }
        throw error(BAD_REQUEST, "请选择当前连接可读取的知识库");
    }

    @GetMapping("/projects/{id}")
    ObjectNode project(@PathVariable String id) {
        ObjectNode project = store.get("project", id);
        DraftStructure.upgrade(project);
        return project;
    }

    @PostMapping("/projects/{id}/fork-review")
    ObjectNode forkReview(@PathVariable String id, @RequestBody ObjectNode body) {
        ObjectNode original = project(id);
        at(original, 7);
        requireExpertChat(original);
        String name = required(body, "name");
        ObjectNode draft = original.deepCopy();
        JsonNode terms = draft.path("terms");
        JsonNode confirmed = draft.path("confirmedTerms");
        JsonNode semanticVersion = draft.path("semanticAgentVersion");
        invalidate(draft, 3);
        draft.put("id", UUID.randomUUID().toString()).put("version", 1).put("name", name)
            .put("basedOnReleaseId", original.path("releaseId").asText());
        draft.remove(java.util.Arrays.asList("releaseId", "instanceRun", "expertChanges", "returnedReview"));
        draft.set("terms", terms);
        draft.set("confirmedTerms", confirmed);
        draft.set("semanticAgentVersion", semanticVersion);
        store.insert("project", draft);
        return draft;
    }

    @PostMapping("/projects/{id}/review-chat")
    ObjectNode reviewChat(@PathVariable String id, @RequestBody ObjectNode body) {
        ObjectNode project = editable(id, body.path("version").asInt());
        requireExpertChat(project);
        String message = required(body, "message");
        if (message.length() > 4000) throw error(BAD_REQUEST, "请将单条消息控制在 4000 字以内");
        ObjectNode input = json.createObjectNode().put("message", message);
        for (String key : new String[]{"revision", "stage", "draft", "confirmedTerms", "issues", "qualityReview"}) {
            if (project.has(key)) input.set(key, project.path(key));
        }
        JsonNode draft = project.path("draft");
        input.putObject("counts").put("entities", draft.path("entities").size()).put("relations", draft.path("relations").size())
            .put("confirmedTerms", project.path("confirmedTerms").size()).put("rules", draft.path("cards").size() + draft.path("rules").size())
            .put("qualityIssues", project.path("issues").size());
        ArrayNode history = input.putArray("history");
        JsonNode messages = body.path("history");
        for (int i = Math.max(0, messages.size() - 8); messages.isArray() && i < messages.size(); i++) {
            JsonNode row = messages.get(i);
            String role = row.path("role").asText();
            String text = row.path("text").asText();
            if (("user".equals(role) || "assistant".equals(role)) && !text.isEmpty()) {
                history.addObject().put("role", role).put("text", text.substring(0, Math.min(4000, text.length())));
            }
        }
        ArrayNode sources = input.putArray("sourceExcerpts");
        for (JsonNode chunk : project.path("chunks")) {
            if (sources.size() >= 35) break;
            String text = chunk.path("text").asText();
            sources.addObject().put("id", chunk.path("id").asText()).put("title", chunk.path("title").asText())
                .put("text", text.substring(0, Math.min(550, text.length())));
        }
        JsonNode response = run(json.createObjectNode(), "expert-chat", input);
        ObjectNode result = json.createObjectNode().put("answer", response.path("answer").asText("请说明要核对的对象。"));
        JsonNode operations = response.path("proposals");
        if (!operations.isArray() || operations.isEmpty()) return result;
        try {
            ArrayNode changes = previewExpertChange(project, operations);
            ObjectNode proposal = asset().put("projectId", id).put("projectVersion", project.path("version").asInt())
                .put("revision", project.path("revision").asInt());
            proposal.set("operations", operations);
            proposal.set("changes", changes);
            store.insert("expert-proposal", proposal);
            result.set("proposal", proposal);
        } catch (ResponseStatusException invalidProposal) {
            result.put("proposalError", invalidProposal.getReason());
        }
        return result;
    }

    private ArrayNode previewExpertChange(ObjectNode project, JsonNode operations) {
        if (isWorkflowCommand(operations)) {
            if (operations.size() != 1) throw error(BAD_REQUEST, "每次只确认一项流程操作");
            JsonNode operation = operations.get(0);
            validateExpertWorkflow(project, operation);
            ObjectNode preview = ((ObjectNode) operation).deepCopy();
            for (JsonNode issue : project.path("issues")) {
                if (!issue.path("id").equals(operation.path("identifier"))) continue;
                preview.put("summary", issue.path("target").asText());
                if ("adopt_issue".equals(operation.path("operation").asText())) preview.set("qualityProposal", issue.path("proposal"));
                break;
            }
            return json.createArrayNode().add(preview);
        }
        ObjectNode preview = project.deepCopy();
        ArrayNode changes = ExpertEdits.apply(preview, operations);
        validateExpertDraft(preview);
        return changes;
    }

    private ObjectNode applyExpertChange(ObjectNode project, JsonNode body) {
        requireExpertChat(project);
        ObjectNode proposal = store.get("expert-proposal", required(body, "proposalId"));
        if (!project.path("id").equals(proposal.path("projectId"))
            || project.path("version").asInt() != proposal.path("projectVersion").asInt()) {
            throw error(CONFLICT, "当前草稿或流程已变化，请重新提出修改");
        }
        JsonNode operations = proposal.path("operations");
        if (isWorkflowCommand(operations)) {
            JsonNode command = operations.get(0);
            validateExpertWorkflow(project, command);
            switch (command.path("operation").asText()) {
                case "check": checkQuality(project); break;
                case "adopt_issue":
                case "ignore_issue":
                    resolveQuality(project, json.createObjectNode().put("issueId", command.path("identifier").asText())
                        .put("decision", "adopt_issue".equals(command.path("operation").asText()) ? "applied" : "ignored"));
                    break;
                case "submit": finishQuality(project); break;
                default:
                    ObjectNode review = ((ObjectNode) command.path("changes")).deepCopy();
                    review.put("approved", "approve".equals(command.path("operation").asText()));
                    reviewRevision(project, review);
            }
            return project;
        }
        ArrayNode changes = ExpertEdits.apply(project, operations);
        validateExpertDraft(project);
        ObjectNode entry = project.withArray("expertChanges").addObject().put("previousRevision", project.path("revision").asInt())
            .put("revision", project.path("revision").asInt() + 1).put("appliedAt", java.time.Instant.now().toString());
        entry.set("changes", changes);
        if (project.path("issues").isArray() && !project.path("issues").isEmpty()) entry.set("priorIssues", project.path("issues"));
        JsonNode terms = project.path("terms");
        JsonNode confirmed = project.path("confirmedTerms");
        JsonNode semanticVersion = project.path("semanticAgentVersion");
        invalidate(project, 3);
        project.set("terms", terms);
        project.set("confirmedTerms", confirmed);
        project.set("semanticAgentVersion", semanticVersion);
        return project;
    }

    private boolean isWorkflowCommand(JsonNode operations) {
        for (JsonNode operation : operations) if ("workflow".equals(operation.path("section").asText())) return true;
        return false;
    }

    private void requireExpertChat(ObjectNode project) {
        requireAgentGeneration(project);
        if (project.path("stage").asInt() < 3 || !project.has("semanticAgentVersion")) {
            throw error(CONFLICT, "请先完成统一语义，再使用复检对话");
        }
    }

    private void validateExpertDraft(ObjectNode project) {
        JsonNode draft = project.path("draft");
        validateDraft(draft, project.path("chunks"));
        if (draft.path("entities").isEmpty()) throw error(BAD_REQUEST, "本体至少需要一个实体类型");
        DraftStructure.schema(draft);
    }

    private void validateExpertWorkflow(ObjectNode project, JsonNode command) {
        switch (command.path("operation").asText()) {
            case "check":
                at(project, 3);
                if (project.has("qualityReview")) throw error(CONFLICT, "请处理当前质检清单");
                break;
            case "adopt_issue":
            case "ignore_issue":
                at(project, 3);
                for (JsonNode item : project.path("issues")) {
                    if (item.path("id").equals(command.path("identifier")) && "pending".equals(item.path("status").asText())) {
                        if ("adopt_issue".equals(command.path("operation").asText()) && !item.has("proposal")) {
                            throw error(CONFLICT, "该条建议需人工处理");
                        }
                        return;
                    }
                }
                throw error(CONFLICT, "未找到待处理的质检问题");
            case "submit":
                at(project, 3);
                if (!project.has("qualityReview") || QualityReview.pending(project.path("issues"))) throw error(CONFLICT, "请处理全部质检问题后提交");
                break;
            case "approve":
            case "return":
                at(project, 4);
                required(command.path("changes"), "reviewer");
                required(command.path("changes"), "note");
                break;
            default: throw error(BAD_REQUEST, "未知的复检操作");
        }
    }

    @GetMapping("/projects/{id}/schema")
    ObjectNode projectSchema(@PathVariable String id) {
        return schema(project(id));
    }

    @GetMapping("/releases/{id}/schema")
    ObjectNode releaseSchema(@PathVariable String id) {
        return schema(store.get("release", id));
    }

    private ObjectNode schema(ObjectNode owner) {
        if (!DraftStructure.isAbstract(owner)) throw error(CONFLICT, "当前修订还没有抽象 Schema");
        return DraftStructure.schema(owner.path("draft"));
    }

    private boolean useScenarioInstances(ObjectNode p) {
        return !p.has("instanceBinding") && isLocalScenario(p);
    }

    @PostMapping("/projects/{id}/instance-binding")
    ObjectNode bindInstances(@PathVariable String id, @RequestBody ObjectNode body) {
        ObjectNode p = editable(id, body.path("version").asInt());
        String sid = required(body, "sourceId");
        String cid = required(body, "collectionId");
        ObjectNode binding = json.createObjectNode();
        updateProjectConfig(binding, json.createObjectNode().put("sourceId", sid).put("collectionId", cid));
        ObjectNode source = source(binding);
        KnowledgeSource knowledge = provider(source);
        ArrayNode docs = knowledge.documents(source, cid);
        if (docs.isEmpty()) throw error(CONFLICT, "该知识库暂无文档，无法挂载");
        for (JsonNode doc : docs) {
            if (!"completed".equals(doc.path("status").asText())) {
                throw error(CONFLICT, "请等待文档解析完成：" + doc.path("title").asText());
            }
        }
        boolean readable = false;
        for (JsonNode doc : docs) {
            for (JsonNode chunk : knowledge.chunks(source, cid, doc.path("id").asText())) {
                if (doc.path("id").asText().equals(chunk.path("documentId").asText())
                        && !chunk.path("text").asText("").trim().isEmpty()) {
                    readable = true;
                    break;
                }
            }
            if (readable) break;
        }
        if (!readable) throw error(CONFLICT, "知识库暂无可读文本切片，无法挂载");
        if (p.path("stage").asInt() == 6 && !useScenarioInstances(p)
                && "running".equals(instances(p, "", null).path("state").asText())) {
            throw error(CONFLICT, "实例化运行中，请等待任务结束后再挂载");
        }
        binding.put("id", UUID.randomUUID().toString()).put("documentCount", docs.size());
        p.set("instanceBinding", binding);
        p.remove("scenarioInstantiatedRevision");
        return save(p);
    }

    @GetMapping("/projects/{id}/instances")
    JsonNode instanceStatus(@PathVariable String id) {
        ObjectNode p = project(id);
        if (useScenarioInstances(p)) {
            if (p.path("scenarioInstantiatedRevision").asInt(-1) == p.path("revision").asInt()) {
                return copilot.scenarioInstanceStatus(p);
            }
            return json.createObjectNode().put("projectId", p.path("id").asText())
                .put("revision", p.path("revision").asInt()).put("state", "idle");
        }
        return instances(p, "", null);
    }

    @GetMapping("/projects/{id}/instances/graph")
    JsonNode instanceGraph(@PathVariable String id) {
        ObjectNode p = project(id);
        if (useScenarioInstances(p)) {
            if (p.path("scenarioInstantiatedRevision").asInt(-1) != p.path("revision").asInt()) {
                throw error(CONFLICT, "当前修订尚未完成实例化");
            }
            return copilot.scenarioInstanceGraph(p);
        }
        if (!"completed".equals(instances(p, "", null).path("state").asText())) {
            throw error(CONFLICT, "当前修订尚未完成实例化");
        }
        return instances(p, "/graph", null);
    }

    @PostMapping("/projects/{id}/instances")
    JsonNode startInstances(@PathVariable String id, @RequestBody ObjectNode body) {
        ObjectNode p = editable(id, body.path("version").asInt());
        at(p, 6);
        requireReviewedRevision(p);
        if (useScenarioInstances(p)) {
            p.put("scenarioInstantiatedRevision", p.path("revision").asInt());
            save(p);
            return copilot.scenarioInstanceStatus(p);
        }
        JsonNode current = instances(p, "", null);
        String state = current.path("state").asText();
        if ("completed".equals(state) || "running".equals(state)) return current;
        if ("failed".equals(state)) return instances(p, "", json.createObjectNode());

        ObjectNode binding = p.has("instanceBinding") ? (ObjectNode) p.get("instanceBinding") : p;
        ObjectNode source = source(binding);
        String collection = collection(binding);
        KnowledgeSource knowledge = provider(source);
        List<JsonNode> documents = new ArrayList<>();
        knowledge.documents(source, collection).forEach(documents::add);
        documents.sort(Comparator.comparing((JsonNode row) -> row.path("title").asText())
            .thenComparing(row -> row.path("id").asText()));
        if (documents.isEmpty()) throw error(CONFLICT, "绑定的知识库暂无文档");
        for (JsonNode document : documents) {
            if (!"completed".equals(document.path("status").asText())) {
                throw error(CONFLICT, "请等待知识库内所有文档解析完成，包括「" + document.path("title").asText() + "」");
            }
        }
        ObjectNode snapshot = json.createObjectNode().put("collectionId", collection)
            .put("collectionName", binding.path("collectionName").asText());
        snapshot.set("schema", schema(p));
        ObjectNode aliases = snapshot.putObject("aliases");
        for (JsonNode term : p.path("confirmedTerms")) {
            if (!"alias".equals(term.path("kind").asText()) || term.path("targets").size() != 1) continue;
            String target = term.path("targets").get(0).asText();
            for (JsonNode card : p.path("draft").path("cards")) {
                if (target.equals(card.path("id").asText())) { target = card.path("name").asText(); break; }
            }
            aliases.put(term.path("term").asText(), target);
        }
        for (Map.Entry<String, String> entry : dictionary.globalAliases().entrySet()) {
            if (!aliases.has(entry.getKey())) aliases.put(entry.getKey(), entry.getValue());
        }
        ArrayNode input = snapshot.putArray("documents");
        Set<String> seen = new HashSet<>();
        for (JsonNode document : documents) {
            String documentId = document.path("id").asText();
            String title = document.path("title").asText(documentId);
            List<JsonNode> chunks = new ArrayList<>();
            knowledge.chunks(source, collection, documentId).forEach(chunks::add);
            chunks.sort(Comparator.comparingInt(row -> row.path("index").asInt(-1)));
            ArrayNode rows = input.addObject().put("id", documentId).put("title", title).putArray("chunks");
            for (JsonNode chunk : chunks) {
                String key = chunk.path("id").asText();
                if (key.isEmpty() || !seen.add(key) || !documentId.equals(chunk.path("documentId").asText())) {
                    throw error(BAD_GATEWAY, "实例化切片的标识重复，或无法确认所属文档");
                }
                ObjectNode row = ((ObjectNode) chunk).deepCopy();
                row.put("title", title);
                rows.add(row);
            }
        }
        if (seen.isEmpty()) throw error(CONFLICT, "绑定的知识库暂无可读切片");
        if (project(id).path("version").asInt() != p.path("version").asInt()) {
            throw error(CONFLICT, "读取切片期间本体修订已更新，请重试");
        }
        return instances(p, "", snapshot);
    }

    private JsonNode instances(ObjectNode project, String suffix, JsonNode body) {
        int revision = project.path("revision").asInt();
        if (revision < 1) return json.createObjectNode().put("state", "idle");
        if (project.has("instanceBinding")) suffix += "?mount=" + project.path("instanceBinding").path("id").asText();
        return remote.request(agent + "/instances/" + project.path("id").asText() + "/" + revision + suffix,
            "", "", body, "AgentScope");
    }

    @PostMapping("/projects/{id}/requirement")
    ObjectNode requirement(@PathVariable String id, @RequestParam int version, @RequestParam MultipartFile file) throws Exception {
        ObjectNode p = editable(id, version);
        String filename = file.getOriginalFilename();
        if (filename == null || !filename.toLowerCase(java.util.Locale.ROOT).endsWith(".txt")) {
            throw error(BAD_REQUEST, "请选择 UTF-8 TXT 需求书");
        }
        String text;
        try {
            text = StandardCharsets.UTF_8.newDecoder().decode(ByteBuffer.wrap(file.getBytes())).toString().trim();
        } catch (java.nio.charset.CharacterCodingException e) {
            throw error(BAD_REQUEST, "需求书必须为 UTF-8");
        }
        if (text.isEmpty() || text.length() > 18000) throw error(BAD_REQUEST, "需求书需要 1 至 18000 字符");
        JsonNode manual = p.path("stage").asInt() == 1 ? p.path("draft") : null;
        invalidate(p, 1);
        if (manual != null && manual.isObject()) p.set("draft", manual);
        p.put("requirement", text).put("filename", filename).put("uploadedRequirementText", text);
        return save(p);
    }

    @PostMapping("/projects/{id}/{action}")
    ObjectNode advance(@PathVariable String id, @PathVariable String action, @RequestBody ObjectNode body) {
        int version = body.path("version").asInt();
        ObjectNode p = editable(id, version);
        switch (action) {
            case "generate":
                generate(p, body);
                break;
            case "config":
                updateProjectConfig(p, body);
                break;
            case "auto-draft":
                autoGenerateFromRequirement(p, body);
                break;
            case "complete-structure":
                at(p, 1);
                validateDraft(p.path("draft"), p.path("chunks"));
                if (p.path("draft").path("entities").isEmpty()) throw error(BAD_REQUEST, "请先保存实体");
                requireAgentGeneration(p);
                p.put("stage", 2);
                break;
            case "structure":
                saveStructure(p, body);
                break;
            case "rules":
                saveRules(p, body);
                break;
            case "business-model":
                saveBusinessModel(p, body);
                break;
            case "obda":
                saveObda(p, body);
                break;
            case "edit":
                if (!p.has("draft") || !body.path("draft").isObject()) throw error(BAD_REQUEST, "请提供本体草稿");
                DraftStructure.upgrade(body);
                validateDraft(body.path("draft"), p.path("chunks"));
                if (DraftStructure.isAbstract(p)) DraftStructure.schema(body.path("draft"));
                invalidate(p, 2);
                p.set("draft", body.path("draft"));
                break;
            case "semantic":
                at(p, 2);
                requireAgentGeneration(p);
                if (isLocalScenario(p)) {
                    ArrayNode scenarioTerms = copilot.scenarioSemanticCandidates(p);
                    p.set("terms", scenarioTerms);
                    p.put("semanticAgentVersion", p.path("version").asInt() + 1);
                    p.with("agentRuns").putObject("semantic")
                        .put("mode", ScenarioCopilot.COPILOT_MODE).put("role", "双轨词典对齐").put("model", "三层本体模板")
                        .put("calls", 1).put("batches", 1).put("reviewedChunkCount", p.path("chunks").size())
                        .put("revision", p.path("revision").asInt()).put("finishedAt", java.time.Instant.now().toString());
                    break;
                }
                JsonNode terms = run(p, "semantic", context(p)).path("terms");
                if (!terms.isArray()) throw error(BAD_GATEWAY, "语义候选格式无效");
                p.set("terms", terms);
                p.put("semanticAgentVersion", p.path("version").asInt() + 1);
                break;
            case "confirm-terms":
                at(p, 2);
                if (!p.has("semanticAgentVersion") || !p.path("terms").isArray() || !body.path("accepted").isArray()) throw error(BAD_REQUEST, "请先生成并选择语义候选");
                ArrayNode confirmed = json.createArrayNode();
                for (JsonNode term : p.path("terms")) {
                    for (JsonNode accepted : body.path("accepted")) {
                        if (term.path("term").asText().equals(accepted.asText())) {
                            confirmed.add(term);
                            break;
                        }
                    }
                }
                p.put("revision", p.path("revision").asInt() + 1).put("stage", 3).set("confirmedTerms", confirmed);
                break;
            case "check":
                at(p, 3);
                checkQuality(p);
                break;
            case "resolve-quality":
                at(p, 3);
                resolveQuality(p, body);
                break;
            case "submit-quality":
                at(p, 3);
                finishQuality(p);
                break;
            case "apply-expert-proposal":
                applyExpertChange(p, body);
                break;
            case "review":
                reviewRevision(p, body);
                break;
            case "debug":
                at(p, 5);
                if (!validEngineMode(p.path("checkedBy").asText())
                    || p.path("reviewedRevision").asInt(-1) != p.path("revision").asInt()) {
                    throw error(CONFLICT, "先对当前修订完成智能体质检和专家审核");
                }
                debug(p);
                break;
            case "publish":
                return transactions.execute(status -> publish(p));
            default:
                throw error(NOT_FOUND, "找不到该操作");
        }
        return save(p);
    }

    private void reviewRevision(ObjectNode project, JsonNode body) {
        at(project, 4);
        if (!validEngineMode(project.path("checkedBy").asText())
            || project.path("checkedRevision").asInt(-1) != project.path("revision").asInt()) {
            throw error(CONFLICT, "请完成当前修订的智能体质检处理后送审");
        }
        String note = required(body, "note");
        String reviewer = required(body, "reviewer");
        if (body.path("approved").asBoolean()) {
            project.put("reviewNote", note).put("reviewer", reviewer).put("stage", 5)
                .put("reviewedRevision", project.path("revision").asInt());
        } else {
            project.putObject("returnedReview").put("revision", project.path("revision").asInt()).put("reviewer", reviewer).put("note", note);
            invalidate(project, 2);
        }
    }

    private void checkQuality(ObjectNode project) {
        if (project.path("qualityReview").isObject()) throw error(CONFLICT, "请先处理当前质检清单");
        validateDraft(project.path("draft"), project.path("chunks"));
        requireAgentGeneration(project);
        if (!project.has("semanticAgentVersion")) throw error(CONFLICT, "请先重新运行语义候选智能体");
        if (isLocalScenario(project)) {
            ArrayNode findings = copilot.scenarioQualityCheck(project);
            project.set("issues", findings);
            project.putObject("qualityReview").put("sourceRevision", project.path("revision").asInt());
            project.with("agentRuns").putObject("check")
                .put("mode", ScenarioCopilot.COPILOT_MODE).put("role", "三层本体质检").put("model", "确定性规则校验")
                .put("calls", 1).put("batches", 1).put("reviewedChunkCount", project.path("chunks").size())
                .put("revision", project.path("revision").asInt()).put("finishedAt", java.time.Instant.now().toString());
            if (findings.isEmpty()) finishQuality(project);
            return;
        }
        JsonNode issues = run(project, "check", context(project)).path("issues");
        if (!issues.isArray()) throw error(BAD_GATEWAY, "质检结果格式无效");
        ArrayNode findings = project.putArray("issues");
        project.putObject("qualityReview").put("sourceRevision", project.path("revision").asInt());
        for (JsonNode issue : issues) {
            if (!issue.isObject()) throw error(BAD_GATEWAY, "质检问题格式无效");
            ObjectNode finding = QualityReview.finding(issue, project.path("draft"));
            if (finding.has("proposal")) {
                ObjectNode preview = json.createObjectNode().set("draft", project.path("draft").deepCopy());
                try {
                    QualityReview.apply(preview, finding.path("proposal"));
                    validateDraft(preview.path("draft"), project.path("chunks"));
                    DraftStructure.schema(preview.path("draft"));
                } catch (ResponseStatusException invalidProposal) {
                    finding.remove("proposal");
                }
            }
            findings.add(finding);
        }
        if (findings.isEmpty()) finishQuality(project);
    }

    private void resolveQuality(ObjectNode project, ObjectNode body) {
        String id = required(body, "issueId");
        String decision = required(body, "decision");
        if (!"applied".equals(decision) && !"ignored".equals(decision)) throw error(BAD_REQUEST, "请选择采纳或忽略");
        for (JsonNode issue : project.path("issues")) {
            if (!id.equals(issue.path("id").asText())) continue;
            if (!"pending".equals(issue.path("status").asText())) throw error(CONFLICT, "这条质检问题已处理");
            if ("applied".equals(decision) && QualityReview.apply(project, issue.path("proposal"))) {
                validateDraft(project.path("draft"), project.path("chunks"));
                DraftStructure.schema(project.path("draft"));
                project.put("revision", project.path("revision").asInt() + 1);
            }
            ((ObjectNode) issue).put("status", decision).put("handledRevision", project.path("revision").asInt())
                .put("handledAt", java.time.Instant.now().toString());
            return;
        }
        throw error(NOT_FOUND, "质检问题已失效或不存在");
    }

    private void finishQuality(ObjectNode project) {
        JsonNode review = project.path("qualityReview");
        String checkMode = project.path("agentRuns").path("check").path("mode").asText();
        if (!review.isObject() || QualityReview.pending(project.path("issues"))
            || !validEngineMode(checkMode)) {
            throw error(CONFLICT, "请处理清单中的全部质检问题");
        }
        validateDraft(project.path("draft"), project.path("chunks"));
        DraftStructure.schema(project.path("draft"));
        int revision = project.path("revision").asInt();
        ((ObjectNode) review).put("resultRevision", revision).put("finishedAt", java.time.Instant.now().toString());
        project.put("stage", 4).put("checkedRevision", revision).put("checkedBy", checkMode);
    }

    @GetMapping("/releases")
    ArrayNode releases() {
        ArrayNode all = store.list("release");
        all.forEach(r -> {
            ObjectNode row = (ObjectNode) r;
            row.remove("chunks");
            row.set("availableActions", availableActions(row));
            if (!row.has("dictionaryVersion")) row.put("dictionaryVersion", row.path("id").asText());
        });
        return all;
    }

    @GetMapping("/apps")
    ArrayNode apps() {
        return store.list("app");
    }

    @PostMapping("/apps")
    ObjectNode application(@RequestBody ObjectNode body) {
        ObjectNode release = store.get("release", required(body, "releaseId"));
        ArrayNode allowed = availableActions(release);
        JsonNode requested = body.has("actions") ? body.path("actions") : allowed;
        Set<String> allowedNames = new HashSet<>();
        allowed.forEach(item -> allowedNames.add(item.asText()));
        Set<String> selected = new java.util.LinkedHashSet<>();
        if (!requested.isArray() || requested.isEmpty()) throw error(BAD_REQUEST, "请选择至少一个可用动作");
        for (JsonNode item : requested) {
            if (!allowedNames.contains(item.asText())) throw error(BAD_REQUEST, "动作不属于当前本体版本");
            selected.add(item.asText());
        }
        ObjectNode app = asset().put("name", required(body, "name")).put("releaseId", release.path("id").asText())
            .put("collectionName", release.path("collectionName").asText()).put("label", release.path("label").asText())
            .put("sourceId", release.path("sourceId").asText()).put("collectionId", release.path("collectionId").asText())
            .put("dictionaryVersion", release.path("dictionaryVersion").asText(release.path("id").asText()))
            .put("useGlobalDictionary", body.path("useGlobalDictionary").asBoolean(false))
            .put("executionMode", body.path("executionMode").asText("sandbox_mock"));
        ArrayNode actions = app.putArray("actions");
        selected.forEach(actions::add);
        if (body.path("kbBindings").isArray()) {
            app.set("kbBindings", body.path("kbBindings").deepCopy());
        } else {
            app.putArray("kbBindings");
        }
        store.insert("app", app);
        return app;
    }

    @PostMapping("/apps/{id}/ask")
    ObjectNode ask(@PathVariable String id, @RequestBody ObjectNode body) {
        ObjectNode app = store.get("app", id);
        ObjectNode release = store.get("release", app.path("releaseId").asText());
        String question = required(body, "question");
        String previous = body.path("previous").asText().trim();
        if (question.length() > 1500 || previous.length() > 1500) throw error(BAD_REQUEST, "问题过长");
        JsonNode actions = app.has("actions") ? app.path("actions") : availableActions(release);
        ObjectNode result = answer(release, actions, previous.isEmpty() ? question : previous + "\n补充：" + question,
            app.path("useGlobalDictionary").asBoolean(false));
        result.put("id", UUID.randomUUID().toString()).put("appId", id).put("releaseId", release.path("id").asText())
            .put("releaseLabel", release.path("label").asText()).put("question", question);
        store.insert("run", result);
        return result;
    }

    private void updateProjectConfig(ObjectNode p, ObjectNode body) {
        if (body.has("requirement")) {
            String req = body.path("requirement").asText("").trim();
            p.put("requirement", req);
            if (!req.isEmpty() && p.path("background").asText("").isEmpty()) {
                p.put("background", req);
            }
        }
        if (body.has("enabledLayers") && body.path("enabledLayers").isObject()) {
            p.set("enabledLayers", copilot.normalizeEnabledLayers(body.path("enabledLayers"), false, false));
        }
        if (body.has("sourceId") || body.has("collectionId")) {
            String sid = body.path("sourceId").asText("").trim();
            String cid = body.path("collectionId").asText("").trim();
            if (sid.isEmpty() || cid.isEmpty()) {
                p.remove(java.util.Arrays.asList("sourceId", "collectionId"));
                if (p.path("collectionName").asText("").isEmpty() || !p.path("collectionName").asText("").contains("模板")) {
                    p.put("collectionName", "按需自定义本体（未挂载知识库）");
                }
            } else {
                String cname = "";
                for (JsonNode row : collections(sid)) {
                    if (cid.equals(row.path("id").asText())) {
                        cname = row.path("name").asText("");
                        break;
                    }
                }
                if (cname.isEmpty()) throw error(BAD_REQUEST, "请选择当前连接可读取的知识库");
                p.put("sourceId", sid).put("collectionId", cid).put("collectionName", cname);
            }
        }
    }

    private void autoGenerateFromRequirement(ObjectNode p, ObjectNode body) {
        updateProjectConfig(p, body);
        String req = body.path("requirement").asText(p.path("requirement").asText(p.path("background").asText(""))).trim();
        if (req.isEmpty()) {
            throw error(BAD_REQUEST, "请先填写业务需求描述或上传需求文档");
        }
        ArrayNode kbChunks = json.createArrayNode();
        JsonNode docIds = body.path("documents");
        String sid = p.path("sourceId").asText("").trim();
        String cid = p.path("collectionId").asText("").trim();
        if (!sid.isEmpty() && !cid.isEmpty() && docIds.isArray() && !docIds.isEmpty()) {
            ObjectNode source = store.get("source", sid);
            Set<String> seen = new HashSet<>();
            for (JsonNode id : docIds) {
                if (!seen.add(id.asText())) continue;
                try {
                    ArrayNode values = provider(source).chunks(source, cid, id.asText());
                    for (JsonNode c : values) kbChunks.add(c);
                } catch (Exception ignored) {
                    // Gracefully continue if a single document fails to fetch
                }
            }
        }
        copilot.autoGenerateDraft(p, req, body.path("enabledLayers"), kbChunks);
    }

    private void generate(ObjectNode p, ObjectNode body) {
        if (!p.has("requirement")) throw error(BAD_REQUEST, "请先上传需求书");
        JsonNode ids = body.path("documents");
        if (!ids.isArray() || ids.isEmpty()) throw error(BAD_REQUEST, "请选择建模文档");
        ObjectNode source = source(p);
        ArrayNode chunks = json.createArrayNode();
        Set<String> seen = new HashSet<>();
        java.util.Map<String, JsonNode> documents = new java.util.LinkedHashMap<>();
        for (JsonNode item : provider(source).documents(source, collection(p))) documents.put(item.path("id").asText(), item);
        ObjectNode counts = json.createObjectNode();
        for (JsonNode id : ids) {
            if (!seen.add(id.asText())) continue;
            JsonNode doc = documents.get(id.asText());
            if (doc == null || !"completed".equals(doc.path("status").asText())) throw error(BAD_REQUEST, "请从当前知识库选择已解析的文档");
            ArrayNode values = provider(source).chunks(source, collection(p), id.asText());
            counts.put(id.asText(), values.size());
            if (values.isEmpty()) throw error(BAD_REQUEST, "某篇样本文档仍无可读切片，请等待解析");
            for (JsonNode c : values) {
                if (!id.asText().equals(c.path("documentId").asText())) throw error(BAD_GATEWAY, "切片与所选文档不匹配");
                chunks.add(c);
            }
        }
        JsonNode previousDraft = p.path("draft");
        boolean preserveStructure = DraftStructure.isAbstract(p) || !p.has("generationTrace") && p.path("stage").asInt() == 1;
        if (!preserveStructure && previousDraft.path("entities").isArray()) {
            ObjectNode previousStructure = p.putObject("legacyStructure").put("revision", p.path("revision").asInt());
            previousStructure.set("entities", previousDraft.path("entities"));
            previousStructure.set("relations", previousDraft.path("relations"));
        }
        invalidate(p, 2);
        p.set("chunks", chunks);
        p.remove("draft");
        p.set("draft", run(p, "generate", context(p)));
        DraftStructure.upgrade(p);
        ObjectNode draft = (ObjectNode) p.path("draft");
        validateDraft(draft, chunks);
        p.with("agentRuns").with("generate").set("schemaOutput", DraftStructure.schema(draft));
        if (preserveStructure && previousDraft.path("rules").isArray()) {
            Set<String> available = new HashSet<>();
            chunks.forEach(chunk -> available.add(chunk.path("id").asText()));
            ArrayNode rules = draft.putArray("rules");
            previousDraft.path("rules").forEach(rule -> rules.add(retainSources(rule, available)));
        }
        if (preserveStructure && previousDraft.path("entities").isArray() && !previousDraft.path("entities").isEmpty()) {
            mergeStructure(draft, previousDraft, chunks);
            validateDraft(draft, chunks);
            DraftStructure.schema(draft);
        }
        p.put("schemaVersion", DraftStructure.SCHEMA_VERSION);
        ObjectNode trace = p.putObject("generationTrace").put("mode", p.path("executionMode").asText())
            .put("finishedAt", java.time.Instant.now().toString()).put("filename", p.path("filename").asText())
            .put("documentCount", seen.size()).put("chunkCount", chunks.size())
            .put("model", p.path("executionModel").asText()).put("calls", p.path("modelCalls").asInt())
            .put("entityCount", draft.path("entities").size()).put("relationCount", draft.path("relations").size())
            .put("ruleCount", draft.path("cards").size());
        ArrayNode sampleDocs = trace.putArray("documents");
        for (JsonNode doc : documents.values()) {
            String id = doc.path("id").asText();
            if (seen.contains(id)) sampleDocs.add(((ObjectNode) doc).deepCopy().put("chunkCount", counts.path(id).asInt()));
        }
    }

    private void saveStructure(ObjectNode project, ObjectNode body) {
        ObjectNode draft = project.path("draft").isObject() ? ((ObjectNode) project.path("draft")).deepCopy() : json.createObjectNode();
        if (!draft.has("cards")) draft.putArray("cards");
        if (!draft.has("actions")) draft.putArray("actions");
        draft.set("entities", body.path("entities"));
        draft.set("relations", body.path("relations"));
        validateDraft(draft, project.path("chunks"));
        if (DraftStructure.isAbstract(project)) DraftStructure.schema(draft);
        int next = project.path("stage").asInt() == 1 ? 1 : 2;
        // A structure save at step 1 must preserve the uploaded requirements and any build inputs.
        if (next == 2) invalidate(project, next);
        else project.put("revision", project.path("revision").asInt() + 1);
        project.set("draft", draft);
    }

    private void saveRules(ObjectNode project, ObjectNode body) {
        if (!project.path("draft").isObject()) throw error(BAD_REQUEST, "请先构建本体草稿");
        ObjectNode draft = ((ObjectNode) project.path("draft")).deepCopy();
        if (body.path("rules").isArray()) draft.set("rules", body.path("rules"));
        if (body.path("axioms").isArray()) draft.set("axioms", body.path("axioms"));
        copilot.normalizeRuleMetaOnNode(draft, project.path("scenarioType").asText(""));
        validateDraft(draft, project.path("chunks"));
        int next = project.path("stage").asInt() == 1 ? 1 : 2;
        if (next == 2) invalidate(project, next);
        else project.put("revision", project.path("revision").asInt() + 1);
        project.set("draft", draft);
    }

    private void saveBusinessModel(ObjectNode project, ObjectNode body) {
        if (!project.path("draft").isObject()) throw error(BAD_REQUEST, "请先构建本体草稿");
        ObjectNode draft = ((ObjectNode) project.path("draft")).deepCopy();
        if (body.path("intents").isArray()) draft.set("intents", body.path("intents"));
        if (body.path("actionContracts").isArray()) draft.set("actionContracts", body.path("actionContracts"));
        if (body.path("scenarioTemplates").isArray()) draft.set("scenarioTemplates", body.path("scenarioTemplates"));
        int next = project.path("stage").asInt() == 1 ? 1 : 2;
        if (next == 2) invalidate(project, next);
        else project.put("revision", project.path("revision").asInt() + 1);
        project.set("draft", draft);
    }

    private void saveObda(ObjectNode project, ObjectNode body) {
        if (!project.path("draft").isObject()) throw error(BAD_REQUEST, "请先构建本体草稿");
        ObjectNode draft = ((ObjectNode) project.path("draft")).deepCopy();
        ObjectNode obda = draft.path("obda").isObject() ? ((ObjectNode) draft.path("obda")).deepCopy() : json.createObjectNode();
        if (body.path("staticGraphMappings").isArray()) obda.set("staticGraphMappings", body.path("staticGraphMappings"));
        if (body.path("federatedVirtualResolvers").isArray()) obda.set("federatedVirtualResolvers", body.path("federatedVirtualResolvers"));
        if (body.path("securityPolicy").isObject()) obda.set("securityPolicy", body.path("securityPolicy"));
        draft.set("obda", obda);
        int next = project.path("stage").asInt() == 1 ? 1 : 2;
        if (next == 2) invalidate(project, next);
        else project.put("revision", project.path("revision").asInt() + 1);
        project.set("draft", draft);
    }

    private void mergeStructure(ObjectNode generated, JsonNode existing, JsonNode chunks) {
        ArrayNode entities = json.createArrayNode();
        ArrayNode relations = json.createArrayNode();
        Set<String> availableSources = new HashSet<>();
        chunks.forEach(chunk -> availableSources.add(chunk.path("id").asText()));
        existing.path("entities").forEach(row -> entities.add(retainSources(row, availableSources)));
        existing.path("relations").forEach(row -> relations.add(retainSources(row, availableSources)));
        java.util.Map<String, String> byCode = new java.util.HashMap<>();
        java.util.Map<String, String> byName = new java.util.HashMap<>();
        Set<String> usedIds = new HashSet<>();
        for (JsonNode entity : entities) {
            byCode.put(entity.path("code").asText(), entity.path("id").asText());
            byName.put(entity.path("name").asText(), entity.path("id").asText());
            usedIds.add(entity.path("id").asText());
        }
        java.util.Map<String, String> mappedIds = new java.util.HashMap<>();
        for (JsonNode entity : generated.path("entities")) {
            String original = entity.path("id").asText();
            String code = entity.path("code").asText();
            String mapped = byCode.getOrDefault(code, byName.get(entity.path("name").asText()));
            if (mapped == null) {
                mapped = usedIds.add(original) ? original : UUID.randomUUID().toString();
                entities.add(((ObjectNode) entity).deepCopy().put("id", mapped));
            }
            mappedIds.put(original, mapped);
        }
        Set<String> relationCodes = new HashSet<>();
        Set<String> relationIds = new HashSet<>();
        for (JsonNode relation : relations) {
            relationCodes.add(relation.path("code").asText());
            relationIds.add(relation.path("id").asText());
        }
        for (JsonNode relation : generated.path("relations")) {
            if (!relationCodes.add(relation.path("code").asText())) continue;
            String id = relation.path("id").asText();
            relations.add(((ObjectNode) relation).deepCopy().put("id", relationIds.add(id) ? id : UUID.randomUUID().toString())
                .put("sourceId", mappedIds.get(relation.path("sourceId").asText()))
                .put("targetId", mappedIds.get(relation.path("targetId").asText())));
        }
        generated.set("entities", entities);
        generated.set("relations", relations);
    }

    private ObjectNode retainSources(JsonNode row, Set<String> availableSources) {
        ObjectNode copy = ((ObjectNode) row).deepCopy();
        if (row.path("sourceChunkIds").isArray()) {
            ArrayNode retained = copy.putArray("sourceChunkIds");
            row.path("sourceChunkIds").forEach(id -> {
                if (availableSources.contains(id.asText())) retained.add(id);
            });
        }
        return copy;
    }

    private void validateDraft(JsonNode draft, JsonNode chunks) {
        DraftStructure.validate(draft, chunks);
        ExpertEdits.validateRules(draft, chunks);
        if (!draft.path("cards").isArray()) throw error(BAD_REQUEST, "产品事实格式无效");
        Set<String> used = new HashSet<>();
        for (JsonNode card : draft.path("cards")) {
            String id = required(card, "id");
            boolean found = false;
            for (JsonNode chunk : chunks) {
                if (chunk.path("id").asText().equals(card.path("chunkId").asText())
                    && chunk.path("text").asText().contains(required(card, "anchor"))) found = true;
            }
            JsonNode threshold = card.path("nextYearSwipes");
            JsonNode primaryFee = card.path("primaryFee");
            JsonNode supplementaryFee = card.path("supplementaryFee");
            JsonNode standardFee = card.path("standardFee");
            JsonNode firstYearFree = card.path("firstYearFree");
            if (!used.add(id) || required(card, "name").length() > 150 || !found || !optionalNonnegative(threshold)
                || !optionalNonnegative(primaryFee) || !optionalNonnegative(supplementaryFee) || !optionalNonnegative(standardFee)
                || !(nonnegative(primaryFee) || nonnegative(supplementaryFee) || nonnegative(standardFee))
                || !(firstYearFree.isNull() || firstYearFree.isMissingNode() || firstYearFree.isBoolean())) {
                throw error(BAD_REQUEST, "本体候选包含重复卡种、缺失证据或无效金额／次数");
            }
        }
    }

    private boolean nonnegative(JsonNode value) {
        return value.isIntegralNumber() && value.canConvertToInt() && value.asInt() >= 0;
    }

    private boolean optionalNonnegative(JsonNode value) {
        return value.isMissingNode() || value.isNull() || nonnegative(value);
    }

    private ObjectNode context(ObjectNode p) {
        ObjectNode ctx = json.createObjectNode();
        ctx.putArray("chunks");
        for (String field : new String[]{"requirement", "draft", "chunks", "confirmedTerms"}) {
            if (p.has(field)) ctx.set(field, p.path(field));
        }
        return ctx;
    }

    private JsonNode run(ObjectNode owner, String role, ObjectNode input) {
        JsonNode reply = remote.request(agent + "/tasks/" + role, "", "", input, "AgentScope");
        if (!AGENT_MODE.equals(reply.path("mode").asText()) || !reply.path("output").isObject()) {
            throw error(BAD_GATEWAY, "未收到有效的 AgentScope 智能体结果");
        }
        owner.put("executionMode", AGENT_MODE).put("executionModel", reply.path("model").asText())
            .put("executionRole", reply.path("role").asText()).put("modelCalls", reply.path("calls").asInt(1));
        if ("generate".equals(role) || "semantic".equals(role) || "check".equals(role)) {
            JsonNode details = reply.path("trace");
            ObjectNode trace = owner.with("agentRuns").putObject(role)
                .put("mode", AGENT_MODE).put("role", reply.path("role").asText()).put("model", reply.path("model").asText())
                .put("calls", reply.path("calls").asInt(1)).put("batches", details.path("batches").asInt())
                .put("reviewedChunkCount", details.path("reviewedChunkCount").asInt())
                .put("revision", owner.path("revision").asInt()).put("finishedAt", java.time.Instant.now().toString());
            if ("generate".equals(role)) {
                ArrayNode decisions = trace.putArray("abstractions");
                for (JsonNode item : details.path("abstractions")) {
                    decisions.addObject().put("typeCode", item.path("typeCode").asText()).put("summary", item.path("summary").asText());
                }
            }
        }
        return reply.path("output");
    }

    private void debug(ObjectNode p) {
        ArrayNode tests = json.createArrayNode();
        if (isLocalScenario(p) && p.path("draft").path("intents").isArray() && !p.path("draft").path("intents").isEmpty()) {
            tests = copilot.scenarioDebugTests(p);
        } else if (p.path("draft").path("cards").isEmpty()) {
            validateDraft(p.path("draft"), p.path("chunks"));
            String question = "请说明" + p.path("draft").path("entities").get(0).path("name").asText() + "相关的产品业务资料";
            ObjectNode result = answer(p, availableActions(p), question);
            tests.add(result.put("question", question).put("passed", "answered".equals(result.path("decision").asText())
                && !result.path("citations").isEmpty()));
        } else {
            debugCardRules(tests, p);
        }
        p.set("tests", tests);
        boolean passed = true;
        for (JsonNode test : tests) passed &= test.path("passed").asBoolean();
        if (passed) p.put("stage", 6).put("testedRevision", p.path("revision").asInt())
            .put("testedBy", isLocalScenario(p) ? ScenarioCopilot.COPILOT_MODE : AGENT_MODE);
    }

    private void debugCardRules(ArrayNode tests, ObjectNode p) {
        JsonNode cards = p.path("draft").path("cards");
        Set<String> cardIds = new HashSet<>();
        cards.forEach(card -> cardIds.add(card.path("id").asText()));
        for (JsonNode term : p.path("confirmedTerms")) {
            if (!"ambiguous".equals(term.path("kind").asText())) continue;
            Set<String> targets = new HashSet<>();
            term.path("targets").forEach(target -> { if (cardIds.contains(target.asText())) targets.add(target.asText()); });
            if (targets.size() >= 2) {
                addTest(tests, p, term.path("term").asText() + "刷六次能不能免次年年费", "clarify");
                break;
            }
        }
        JsonNode thresholdCard = null;
        JsonNode unknownCard = null;
        for (JsonNode card : cards) {
            if (nonnegative(card.path("nextYearSwipes"))) {
                if (thresholdCard == null || "P03-01".equals(card.path("anchor").asText())) thresholdCard = card;
            } else if (unknownCard == null || "P03-04".equals(card.path("anchor").asText())) unknownCard = card;
        }
        if (thresholdCard != null) {
            String name = thresholdCard.path("name").asText();
            int threshold = thresholdCard.path("nextYearSwipes").asInt();
            if (threshold > 0) addTest(tests, p, name + "主卡刷" + (threshold - 1) + "次能免次年年费吗？", "below");
            addTest(tests, p, name + "主卡刷" + threshold + "次能免次年年费吗？", "eligible");
        }
        if (unknownCard != null) {
            addTest(tests, p, unknownCard.path("name").asText() + "主卡刷6次能免次年年费吗？", "unknown");
        }
    }

    private void addTest(ArrayNode tests, ObjectNode p, String question, String expected) {
        ObjectNode answer = answer(p, availableActions(p), question);
        answer.put("question", question).put("expected", expected);
        boolean evidence = "clarify".equals(expected) || answer.has("evidence");
        answer.put("passed", expected.equals(answer.path("decision").asText()) && evidence);
        tests.add(answer);
    }

    private ObjectNode publish(ObjectNode p) {
        at(p, 6);
        requireReviewedRevision(p);
        JsonNode graph = useScenarioInstances(p)
            ? (p.path("scenarioInstantiatedRevision").asInt(-1) == p.path("revision").asInt()
                ? copilot.scenarioInstanceStatus(p) : json.createObjectNode().put("state", "idle"))
            : instances(p, "", null);
        if (!"completed".equals(graph.path("state").asText()) || graph.path("revision").asInt() != p.path("revision").asInt()) {
            throw error(CONFLICT, "请先完成当前修订的全库实例化");
        }
        p.set("instanceRun", graph);
        int revision = p.path("revision").asInt();
        ObjectNode release = p.deepCopy().put("id", p.path("id").asText() + "-" + revision).put("version", 1)
            .put("projectId", p.path("id").asText()).put("label", "v1.0 · 修订 " + revision);
        release.put("dictionaryVersion", release.path("id").asText());
        release.set("availableActions", availableActions(release));
        store.insert("release", release);
        p.put("stage", 7).put("releaseId", release.path("id").asText());
        return save(p);
    }

    private void requireReviewedRevision(ObjectNode p) {
        int revision = p.path("revision").asInt();
        for (String field : new String[]{"checkedRevision", "reviewedRevision", "testedRevision"}) {
            if (p.path(field).asInt(-1) != revision) throw error(CONFLICT, "质检、审核和调试须对应当前修订");
        }
        requireAgentGeneration(p);
        if (!validEngineMode(p.path("checkedBy").asText()) || !validEngineMode(p.path("testedBy").asText())) {
            throw error(CONFLICT, "质检和调试须由智能体或场景引擎完成");
        }
    }

    private void requireAgentGeneration(ObjectNode project) {
        if (!validEngineMode(project.path("generationTrace").path("mode").asText()) || !DraftStructure.isAbstract(project)) {
            throw error(CONFLICT, "请回到本体构建，生成当前修订的抽象 Schema");
        }
    }

    private boolean isLocalScenario(ObjectNode project) {
        return copilot.isScenarioProject(project) && project.path("sourceId").asText("").isEmpty();
    }

    private boolean validEngineMode(String mode) {
        return AGENT_MODE.equals(mode) || ScenarioCopilot.COPILOT_MODE.equals(mode);
    }

    private ArrayNode availableActions(JsonNode data) {
        if (data.path("draft").path("actionContracts").isArray() && !data.path("draft").path("actionContracts").isEmpty()) {
            return copilot.scenarioAvailableActions(data);
        }
        ArrayNode actions = json.createArrayNode().add(PRODUCT_LOOKUP);
        if (!data.path("draft").path("cards").isEmpty()) actions.add(FEE_LOOKUP).add(FEE_WAIVER);
        return actions;
    }

    private boolean enabled(JsonNode actions, String action) {
        for (JsonNode item : actions) if (action.equals(item.asText())) return true;
        return false;
    }

    private ObjectNode answer(ObjectNode data, JsonNode actions, String question) {
        return answer(data, actions, question, false);
    }

    private ObjectNode answer(ObjectNode data, JsonNode actions, String question, boolean useGlobalDictionary) {
        if (data.path("draft").path("intents").isArray() && !data.path("draft").path("intents").isEmpty()) {
            return copilot.evaluateScenario(data, actions, question, useGlobalDictionary);
        }
        ObjectNode result = json.createObjectNode();
        ObjectNode input = json.createObjectNode().put("question", question);
        input.set("draft", data.path("draft"));
        input.set("terms", data.path("confirmedTerms"));
        input.set("actions", actions);
        if (useGlobalDictionary) input.set("glossary", dictionary.runtimeGlossary());
        JsonNode intent = run(result, "interpret", input);
        String operation = intent.path("operation").asText();
        boolean structured = "fee".equals(operation) || "waiver".equals(operation);
        String action = structured ? ("waiver".equals(operation) ? FEE_WAIVER : FEE_LOOKUP) : PRODUCT_LOOKUP;
        result.put("action", action);
        ArrayNode evidence = json.createArrayNode();

        if ("clarify".equals(operation)) {
            addClarification(result, data, intent);
        } else if (!enabled(actions, action)) {
            result.put("decision", "unsupported").put("answer", "当前应用未启用该查询动作。");
        } else if (structured) {
            cardDecision(result, evidence, data, intent, "waiver".equals(operation));
        } else {
            retrieveEvidence(evidence, data, intent.path("searchQuery").asText("").trim(), question);
            result.put("decision", evidence.isEmpty() ? "insufficient" : "answered")
                .put("answer", evidence.isEmpty() ? "知识库未找到可核对的资料。" : "请根据回读的资料回答。");
        }

        ObjectNode composition = json.createObjectNode().put("question", question);
        composition.set("facts", result.deepCopy());
        composition.set("evidence", evidence);
        JsonNode composed = run(result, "answer", composition);
        String text = required(composed, "answer");
        ArrayNode citations = result.putArray("citations");
        Set<String> cited = new HashSet<>();
        for (JsonNode id : composed.path("citationIds")) {
            boolean verified = false;
            for (JsonNode hit : evidence) {
                if (id.asText().equals(hit.path("id").asText())) {
                    if (cited.add(id.asText())) citations.add(hit);
                    verified = true;
                    break;
                }
            }
            if (!verified) throw error(BAD_GATEWAY, "问答智能体引用了本次未回读的切片");
        }
        if (structured && !evidence.isEmpty() && citations.isEmpty()) citations.add(evidence.get(0));
        if ("answered".equals(result.path("decision").asText()) && !"answered".equals(composed.path("status").asText())) {
            result.put("decision", "insufficient");
        }
        if ("answered".equals(result.path("decision").asText()) && citations.isEmpty()) {
            throw error(BAD_GATEWAY, "问答智能体未给出可复核的原文引用");
        }
        result.put("answer", text);
        if (!citations.isEmpty()) result.set("evidence", citations.get(0));
        return result;
    }

    private void retrieveEvidence(ArrayNode evidence, ObjectNode data, String query, String question) {
        ObjectNode source = source(data);
        Set<String> ids = new HashSet<>();
        int length = 0;
        for (JsonNode hit : provider(source).search(source, collection(data), query.isEmpty() ? question : query)) {
            String id = hit.path("id").asText();
            if (id.isEmpty() || !ids.add(id)) continue;
            ObjectNode record = provider(source).chunk(source, collection(data), id);
            String text = record.path("text").asText();
            if (text.isEmpty()) continue;
            evidence.add(record);
            length += text.length();
            if (length >= 8000 || evidence.size() >= 5) break;
        }
    }

    private void addClarification(ObjectNode result, ObjectNode data, JsonNode intent) {
        String followUp = intent.path("clarification").asText("").trim();
        result.put("decision", "clarify").put("answer", followUp.isEmpty() ? "请补充具体产品或办理条件。" : followUp);
        Set<String> candidateIds = new HashSet<>();
        intent.path("candidateProductIds").forEach(id -> candidateIds.add(id.asText()));
        if (!candidateIds.isEmpty()) {
            ArrayNode options = result.putArray("options");
            data.path("draft").path("cards").forEach(card -> {
                if (candidateIds.contains(card.path("id").asText())) options.add(card.path("name").asText());
            });
            if (options.isEmpty()) result.remove("options");
        }
    }

    private void cardDecision(ObjectNode result, ArrayNode evidence, ObjectNode data, JsonNode intent, boolean waiver) {
        JsonNode selected = null;
        for (JsonNode card : data.path("draft").path("cards")) {
            if (card.path("id").asText().equals(intent.path("productId").asText())) selected = card;
        }
        if (selected == null) {
            addClarification(result, data, intent);
            return;
        }
        result.put("product", selected.path("name").asText()).put("ruleId", selected.path("anchor").asText());
        ObjectNode record;
        try {
            ObjectNode source = source(data);
            record = provider(source).chunk(source, collection(data), selected.path("chunkId").asText());
        } catch (ResponseStatusException e) {
            result.put("decision", "review").put("answer", "来源切片暂时无法回读，请检查知识库连接和权限。");
            return;
        }
        boolean matched = false;
        for (JsonNode snapshot : data.path("chunks")) {
            matched |= selected.path("chunkId").asText().equals(snapshot.path("id").asText())
                && record.path("text").asText().equals(snapshot.path("text").asText());
        }
        if (!matched) {
            result.put("decision", "review").put("answer", "来源条文已变化，请复核并重新发布本体。");
            return;
        }
        evidence.add(record);
        String role = intent.path("cardRole").asText();
        JsonNode standardFee = selected.path("standardFee");
        String fee;
        if (nonnegative(standardFee)) {
            fee = "标准年费 " + standardFee.asInt() + " 元/年，资料未区分主卡和附属卡。";
        } else if ("primary".equals(role)) {
            fee = feeDescription("主卡", selected.path("primaryFee")) + "。";
        } else if ("supplementary".equals(role)) {
            fee = feeDescription("附属卡", selected.path("supplementaryFee")) + "。";
        } else {
            fee = feeDescription("主卡", selected.path("primaryFee")) + "，"
                + feeDescription("附属卡", selected.path("supplementaryFee")) + "。";
        }
        JsonNode threshold = selected.path("nextYearSwipes");
        JsonNode swipes = intent.path("swipes");
        if (!waiver) {
            result.put("decision", "fee").put("answer", fee + (selected.path("firstYearFree").asBoolean() ? "资料列明首年免年费。" : ""));
        } else if (!nonnegative(threshold)) {
            result.put("decision", "unknown").put("answer", fee + "资料未列出该卡按刷卡次数减免次年年费的条件。");
        } else if (!nonnegative(swipes)) {
            result.put("decision", "clarify").put("answer", fee + "请补充刷卡次数。");
        } else {
            int needed = threshold.asInt() - swipes.asInt();
            result.put("decision", needed > 0 ? "below" : "eligible")
                .put("answer", fee + (needed > 0 ? "距次年年费减免门槛还差 " + needed + " 次。"
                    : "刷卡 " + swipes.asInt() + " 次已达到次年年费减免门槛。"))
                .put("swipes", swipes.asInt()).put("threshold", threshold.asInt());
        }
    }

    private String feeDescription(String role, JsonNode amount) {
        return nonnegative(amount) ? role + "标准年费 " + amount.asInt() + " 元/年" : "资料未列明" + role + "标准年费";
    }

    private KnowledgeSource provider(ObjectNode source) {
        KnowledgeSource provider = providers.get(source.path("type").asText());
        if (provider == null) throw error(BAD_REQUEST, "该知识源类型未配置适配器");
        return provider;
    }

    private ObjectNode source(ObjectNode owner) {
        return store.get("source", owner.path("sourceId").asText());
    }

    private String collection(ObjectNode owner) {
        return owner.path("collectionId").asText();
    }

    private ObjectNode editable(String id, int version) {
        ObjectNode p = project(id);
        if (p.path("stage").asInt() == 7) throw error(CONFLICT, "本体已发布");
        if (p.path("version").asInt() != version) throw error(CONFLICT, "页面上的版本已过期，请刷新后重试");
        return p;
    }

    private void invalidate(ObjectNode p, int stage) {
        p.put("stage", stage).put("revision", p.path("revision").asInt() + 1);
        p.remove(java.util.Arrays.asList("terms", "confirmedTerms", "semanticAgentVersion", "issues", "qualityReview", "tests", "checkedRevision", "checkedBy", "reviewedRevision", "testedRevision", "testedBy", "reviewer", "reviewNote"));
        if (p.path("agentRuns").isObject()) ((ObjectNode) p.path("agentRuns")).remove(java.util.Arrays.asList("semantic", "check"));
        if (stage == 1) p.remove(java.util.Arrays.asList("draft", "chunks", "generationTrace", "schemaVersion", "agentRuns"));
    }

    private ObjectNode save(ObjectNode p) {
        store.update("project", p, p.path("version").asInt());
        return p;
    }

    private void at(ObjectNode p, int stage) {
        if (p.path("stage").asInt() != stage) throw error(CONFLICT, "请按领域建模步骤操作");
    }

    private ObjectNode asset() {
        return json.createObjectNode().put("id", UUID.randomUUID().toString()).put("version", 1);
    }

    private String required(JsonNode body, String key) {
        String value = body.path(key).asText().trim();
        if (value.isEmpty()) throw error(BAD_REQUEST, "请填写 " + key);
        return value;
    }

    private ResponseStatusException error(org.springframework.http.HttpStatus status, String reason) {
        return new ResponseStatusException(status, reason);
    }

    @ExceptionHandler(ResponseStatusException.class)
    @ResponseBody
    org.springframework.http.ResponseEntity<ObjectNode> handle(ResponseStatusException error) {
        return org.springframework.http.ResponseEntity.status(error.getStatus())
            .body(json.createObjectNode().put("message", error.getReason()));
    }
}
