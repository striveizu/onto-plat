package local.bank;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.InputStream;
import java.io.OutputStream;
import java.io.IOException;
import java.net.HttpURLConnection;
import java.net.URL;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ResponseStatusException;

@Component
class Remote {
    private final ObjectMapper json;

    Remote(ObjectMapper json) {
        this.json = json;
    }

    JsonNode request(String uri, String header, String credential, JsonNode body, String service) {
        HttpURLConnection http = null;
        try {
            http = (HttpURLConnection) new URL(uri).openConnection();
            http.setInstanceFollowRedirects(false);
            http.setConnectTimeout(4000);
            http.setReadTimeout("AgentScope".equals(service) ? 900000 : 90000);
            http.setRequestProperty("Accept", "application/json");
            if (!credential.isEmpty()) http.setRequestProperty(header, credential);
            if (body != null) {
                http.setRequestMethod("POST");
                http.setDoOutput(true);
                http.setRequestProperty("Content-Type", "application/json");
                try (OutputStream output = http.getOutputStream()) {
                    output.write(json.writeValueAsBytes(body));
                }
            }
            int status = http.getResponseCode();
            if (status == 402 && "AgentScope".equals(service)) {
                throw new ResponseStatusException(HttpStatus.PAYMENT_REQUIRED, "模型 API 余额不足，请检查模型服务账户");
            }
            if (status == 503 && "AgentScope".equals(service)) {
                throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "AgentScope 模型未配置，请检查模型端点");
            }
            if (status < 200 || status >= 300) {
                String detail = status == 401 || status == 403 ? "，请检查凭证和访问范围" : "";
                throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, service + "返回 HTTP " + status + detail);
            }
            try (InputStream input = http.getInputStream()) {
                return json.readTree(input);
            }
        } catch (IOException e) {
            throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, service + "不可达或响应超时");
        } finally {
            if (http != null) http.disconnect();
        }
    }
}
