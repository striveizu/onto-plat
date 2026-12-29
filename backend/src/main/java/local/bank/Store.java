package local.bank;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ResponseStatusException;

import static org.springframework.http.HttpStatus.*;

@Component
class Store {
    private final JdbcTemplate jdbc;
    private final ObjectMapper json;

    Store(JdbcTemplate jdbc, ObjectMapper json) {
        this.jdbc = jdbc;
        this.json = json;
    }

    ObjectNode parse(String value) {
        try {
            return (ObjectNode) json.readTree(value);
        } catch (Exception e) {
            throw new IllegalStateException("无法读取平台记录", e);
        }
    }

    ObjectNode get(String kind, String id) {
        return jdbc.query("SELECT body FROM assets WHERE kind=? AND id=?", (r, n) -> parse(r.getString(1)), kind, id)
            .stream().findFirst().orElseThrow(() -> new ResponseStatusException(NOT_FOUND, "记录不存在"));
    }

    ArrayNode list(String kind) {
        ArrayNode all = json.createArrayNode();
        jdbc.query("SELECT body FROM assets WHERE kind=? ORDER BY created DESC", (r, n) -> parse(r.getString(1)), kind)
            .forEach(all::add);
        return all;
    }

    void insert(String kind, ObjectNode value) {
        jdbc.update("INSERT INTO assets(kind,id,version,body) VALUES(?,?,?,?)",
            kind, value.path("id").asText(), value.path("version").asInt(1), value.toString());
    }

    void update(String kind, ObjectNode value, int expected) {
        value.put("version", expected + 1);
        if (jdbc.update("UPDATE assets SET version=?,body=? WHERE kind=? AND id=? AND version=?", expected + 1,
            value.toString(), kind, value.path("id").asText(), expected) == 0) {
            throw new ResponseStatusException(CONFLICT, "页面上的版本已过期，请刷新后重试");
        }
    }

    boolean exists(String kind, String id) {
        Integer count = jdbc.queryForObject("SELECT COUNT(*) FROM assets WHERE kind=? AND id=?", Integer.class, kind, id);
        return count != null && count > 0;
    }

    void delete(String kind, String id) {
        if (jdbc.update("DELETE FROM assets WHERE kind=? AND id=?", kind, id) == 0) {
            throw new ResponseStatusException(NOT_FOUND, "记录不存在");
        }
    }
}
