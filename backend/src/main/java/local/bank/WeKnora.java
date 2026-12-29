package local.bank;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.util.HashSet;
import java.util.Set;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ResponseStatusException;
import static org.springframework.http.HttpStatus.*;

@Component("weknora")
class WeKnora implements KnowledgeSource {
    private final Remote remote;
    private final ObjectMapper json;
    private final Secrets secrets;

    WeKnora(Remote remote, ObjectMapper json, Secrets secrets) {
        this.remote = remote;
        this.json = json;
        this.secrets = secrets;
    }

    @Override public ArrayNode collections(ObjectNode source) {
        ArrayNode rows = json.createArrayNode();
        for (JsonNode item : call(source, "/knowledge-bases", null).path("data")) {
            String type = item.path("type").asText("document");
            if ("document".equals(type) || type.isEmpty()) {
                rows.addObject().put("id", item.path("id").asText()).put("name", item.path("name").asText());
            }
        }
        return rows;
    }

    @Override public ArrayNode documents(ObjectNode source, String collection) {
        ArrayNode rows = json.createArrayNode();
        for (JsonNode item : paged(source, "/knowledge-bases/" + key(collection) + "/knowledge")) {
            rows.addObject().put("id", item.path("id").asText())
                .put("title", item.path("title").asText(item.path("file_name").asText()))
                .put("status", item.path("parse_status").asText("unknown"));
        }
        return rows;
    }

    @Override public ArrayNode chunks(ObjectNode source, String collection, String document) {
        boolean belongs = false;
        for (JsonNode item : documents(source, collection)) belongs |= document.equals(item.path("id").asText());
        if (!belongs) throw new ResponseStatusException(BAD_REQUEST, "样本文档不在绑定库中");
        ArrayNode rows = json.createArrayNode();
        String types = "&chunk_type=text&chunk_type=parent_text&chunk_type=image_ocr&chunk_type=image_caption&chunk_type=summary&chunk_type=entity"
            + "&chunk_type=relationship&chunk_type=faq&chunk_type=web_search&chunk_type=table_summary&chunk_type=table_column&chunk_type=wiki_page";
        for (JsonNode item : paged(source, "/chunks/" + key(document), types)) rows.add(normalize(item));
        return rows;
    }

    @Override public ArrayNode search(ObjectNode source, String collection, String query) {
        ObjectNode request = json.createObjectNode().put("query_text", query).put("match_count", 12);
        ArrayNode rows = json.createArrayNode();
        for (JsonNode item : call(source, "/knowledge-bases/" + key(collection) + "/hybrid-search", request).path("data")) {
            rows.add(normalize(item));
        }
        return rows;
    }

    @Override public ObjectNode chunk(ObjectNode source, String collection, String chunk) {
        JsonNode row = call(source, "/chunks/by-id/" + key(chunk), null).path("data");
        if (!collection.equals(row.path("knowledge_base_id").asText())) {
            throw new ResponseStatusException(FORBIDDEN, "证据切片不在绑定库中");
        }
        return normalize(row);
    }

    private ArrayNode paged(ObjectNode source, String path) {
        return paged(source, path, "");
    }

    private ArrayNode paged(ObjectNode source, String path, String query) {
        ArrayNode all = json.createArrayNode();
        Set<String> ids = new HashSet<>();
        int expected = -1;
        for (int page = 1; ; page++) {
            JsonNode response = call(source, path + "?page=" + page + "&page_size=100" + query, null);
            JsonNode data = response.path("data");
            if (!data.isArray() && !(data.isNull() && response.path("total").asInt(-1) == 0)) {
                throw new ResponseStatusException(BAD_GATEWAY, "WeKnora 数据列表格式不匹配");
            }
            int total = response.path("total").asInt(-1);
            if (page == 1) expected = total;
            if (expected >= 0 && total != expected) {
                throw new ResponseStatusException(CONFLICT, "读取期间知识库内容发生变化，请重试");
            }
            for (JsonNode item : data) {
                String id = item.path("id").asText();
                if (id.isEmpty() || !ids.add(id)) {
                    throw new ResponseStatusException(BAD_GATEWAY, "WeKnora 分页切片重复或缺少标识，无法确认已读完整");
                }
                all.add(item);
            }
            if (expected >= 0 && all.size() == expected) return all;
            if (expected < 0 && data.size() < response.path("page_size").asInt(100)) return all;
            if (data.isEmpty() || (expected >= 0 && all.size() > expected)) {
                throw new ResponseStatusException(BAD_GATEWAY, "WeKnora 分页返回与总数不一致，无法确认已读完整");
            }
        }
    }

    private ObjectNode normalize(JsonNode row) {
        return json.createObjectNode().put("id", row.path("id").asText())
            .put("documentId", row.path("knowledge_id").asText()).put("title", row.path("knowledge_title").asText())
            .put("index", row.path("chunk_index").asInt(-1))
            .put("text", row.path("content").asText());
    }

    private JsonNode call(ObjectNode source, String path, JsonNode body) {
        String encrypted = source.path("credential").asText();
        String credential = encrypted.isEmpty() ? System.getenv().getOrDefault("WEKNORA_API_KEY", "") : secrets.open(encrypted);
        JsonNode result = remote.request(source.path("url").asText() + "/api/v1" + path, "X-API-Key", credential, body, "WeKnora");
        if (!result.path("success").asBoolean()) throw new ResponseStatusException(BAD_GATEWAY, "WeKnora 响应未确认请求成功");
        return result;
    }

    static String key(String key) {
        if (!key.matches("[a-zA-Z0-9_-]{1,100}")) throw new ResponseStatusException(BAD_REQUEST, "来源标识格式无效");
        return key;
    }
}
