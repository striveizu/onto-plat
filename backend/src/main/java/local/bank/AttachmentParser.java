package local.bank;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.ByteBuffer;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.Charset;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.zip.Inflater;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;
import org.springframework.web.multipart.MultipartFile;

/**
 * Zero-dependency document attachment parser for bank business specs, policies, and product tables.
 * Supports: .txt, .md, .markdown, .csv, .json, .yaml, .yml, .xml, .html, .htm, .docx, .xlsx, .pptx, .pdf.
 */
final class AttachmentParser {
    private static final long MAX_FILE_BYTES = 10L * 1024 * 1024;
    private static final int MAX_EXTRACTED_CHARS = 24000;
    private static final int CHUNK_SIZE = 650;
    private static final int MAX_CHUNKS_PER_FILE = 16;

    private static final List<String> TEXT_EXTS = Arrays.asList(
        "txt", "md", "markdown", "csv", "json", "yaml", "yml", "xml", "html", "htm", "log", "sql"
    );

    private static final Pattern XML_TAG = Pattern.compile("<[^>]+>");
    private static final Pattern DOCX_PARA_BREAK = Pattern.compile("</w:p>|</w:tr>|<w:br[^>]*/>");
    private static final Pattern DOCX_CELL_BREAK = Pattern.compile("</w:tc>");
    private static final Pattern PPTX_PARA_BREAK = Pattern.compile("</a:p>");
    private static final Pattern PDF_STREAM = Pattern.compile("stream\\r?\\n([\\s\\S]*?)\\r?\\nendstream");
    private static final Pattern PDF_PAREN_STR = Pattern.compile("\\(([^()\\\\]*(?:\\\\.[^()\\\\]*)*)\\)");
    private static final Pattern PDF_HEX_STR = Pattern.compile("<([0-9A-Fa-f]{4,})>");

    private AttachmentParser() {}

    static ObjectNode parse(MultipartFile file, ObjectMapper json) throws IOException {
        String rawName = file.getOriginalFilename();
        String filename = (rawName == null || rawName.trim().isEmpty()) ? "未命名文档.txt" : rawName.trim();
        // Strip any client-side directory prefixes
        int slash = Math.max(filename.lastIndexOf('/'), filename.lastIndexOf('\\'));
        if (slash >= 0) filename = filename.substring(slash + 1);

        long size = file.getSize();
        if (size <= 0) {
            throw new IllegalArgumentException("文档「" + filename + "」为空文件，请重新选择");
        }
        if (size > MAX_FILE_BYTES) {
            throw new IllegalArgumentException("文档「" + filename + "」超过 10MB 上限");
        }

        String ext = extensionOf(filename);
        byte[] bytes = file.getBytes();
        String extracted = "";
        String notice = "";

        if (TEXT_EXTS.contains(ext) || ext.isEmpty()) {
            extracted = decodeText(bytes);
            if ("html".equals(ext) || "htm".equals(ext)) {
                extracted = stripHtml(extracted);
            }
        } else if ("docx".equals(ext)) {
            extracted = extractDocx(bytes);
        } else if ("xlsx".equals(ext)) {
            extracted = extractXlsx(bytes);
        } else if ("pptx".equals(ext)) {
            extracted = extractPptx(bytes);
        } else if ("pdf".equals(ext)) {
            extracted = extractPdf(bytes);
            if (extracted.trim().isEmpty()) {
                notice = "该 PDF 可能为扫描图片版或加密字体，未能提取纯文本；系统仍将结合文件名与您的文字描述生成本体蓝图。";
            }
        } else if ("doc".equals(ext) || "xls".equals(ext)) {
            extracted = extractReadableStrings(bytes);
            if (extracted.length() < 20) {
                notice = "旧版二进制 ." + ext + " 格式建议另存为 ." + ext + "x / .md / .txt 以获得更完整解析。";
            }
        } else {
            throw new IllegalArgumentException("暂不支持 ." + ext + " 格式，请上传 PDF / Word(.docx) / Excel(.xlsx) / PPT(.pptx) / Markdown / TXT / CSV / JSON 文档");
        }

        extracted = normalizeWhitespace(extracted);
        if (extracted.length() > MAX_EXTRACTED_CHARS) {
            extracted = extracted.substring(0, MAX_EXTRACTED_CHARS);
            notice = notice.isEmpty() ? "文档较长，已自动截取前 24,000 字核心内容用于本体构建。" : notice;
        }

        String docId = "doc-" + UUID.randomUUID().toString().substring(0, 8);
        ArrayNode chunks = chunkText(docId, filename, extracted, json);
        String preview = extracted.isEmpty()
            ? (notice.isEmpty() ? "未提取到正文内容" : notice)
            : extracted.substring(0, Math.min(260, extracted.length())) + (extracted.length() > 260 ? "…" : "");

        ObjectNode result = json.createObjectNode();
        result.put("id", docId);
        result.put("filename", filename);
        result.put("ext", ext.isEmpty() ? "txt" : ext);
        result.put("size", size);
        result.put("charCount", extracted.length());
        result.put("chunkCount", chunks.size());
        result.put("preview", preview);
        result.put("text", extracted);
        result.put("status", extracted.isEmpty() ? "warning" : "parsed");
        result.put("notice", notice);
        result.set("chunks", chunks);
        return result;
    }

    static ArrayNode chunkText(String docId, String filename, String text, ObjectMapper json) {
        ArrayNode chunks = json.createArrayNode();
        if (text == null || text.trim().isEmpty()) {
            chunks.addObject()
                .put("id", docId + "-c1")
                .put("documentId", docId)
                .put("title", filename)
                .put("text", "附件文件：" + filename);
            return chunks;
        }

        String[] paragraphs = text.split("\\n{2,}");
        StringBuilder current = new StringBuilder();
        int idx = 1;
        for (String rawPara : paragraphs) {
            String para = rawPara.trim();
            if (para.isEmpty()) continue;
            if (current.length() > 0 && current.length() + para.length() + 1 > CHUNK_SIZE) {
                addChunk(chunks, docId, filename, idx++, current.toString());
                current.setLength(0);
                if (chunks.size() >= MAX_CHUNKS_PER_FILE) break;
            }
            if (para.length() > CHUNK_SIZE) {
                int pos = 0;
                while (pos < para.length() && chunks.size() < MAX_CHUNKS_PER_FILE) {
                    int end = Math.min(para.length(), pos + CHUNK_SIZE);
                    if (end < para.length()) {
                        int stop = Math.max(para.lastIndexOf('。', end), para.lastIndexOf('\n', end));
                        if (stop > pos + 180) end = stop + 1;
                    }
                    addChunk(chunks, docId, filename, idx++, para.substring(pos, end).trim());
                    pos = end;
                }
            } else {
                if (current.length() > 0) current.append('\n');
                current.append(para);
            }
        }
        if (current.length() > 0 && chunks.size() < MAX_CHUNKS_PER_FILE) {
            addChunk(chunks, docId, filename, idx, current.toString());
        }
        return chunks;
    }

    private static void addChunk(ArrayNode chunks, String docId, String filename, int idx, String body) {
        if (body == null || body.trim().isEmpty()) return;
        chunks.addObject()
            .put("id", docId + "-c" + idx)
            .put("documentId", docId)
            .put("title", filename + " · 片段 " + idx)
            .put("text", body.trim());
    }

    private static String extensionOf(String filename) {
        int dot = filename.lastIndexOf('.');
        if (dot < 0 || dot == filename.length() - 1) return "";
        return filename.substring(dot + 1).toLowerCase(Locale.ROOT);
    }

    private static String decodeText(byte[] bytes) {
        // Strip UTF-8 BOM if present
        int offset = (bytes.length >= 3 && (bytes[0] & 0xFF) == 0xEF && (bytes[1] & 0xFF) == 0xBB && (bytes[2] & 0xFF) == 0xBF) ? 3 : 0;
        try {
            return StandardCharsets.UTF_8.newDecoder()
                .decode(ByteBuffer.wrap(bytes, offset, bytes.length - offset))
                .toString();
        } catch (CharacterCodingException ignored) {
            try {
                return new String(bytes, offset, bytes.length - offset, Charset.forName("GB18030"));
            } catch (Exception e) {
                return new String(bytes, offset, bytes.length - offset, StandardCharsets.UTF_8);
            }
        }
    }

    private static String stripHtml(String html) {
        String cleaned = html.replaceAll("(?is)<script[^>]*>.*?</script>", " ")
            .replaceAll("(?is)<style[^>]*>.*?</style>", " ")
            .replaceAll("(?i)</(p|div|li|tr|h[1-6]|br)\\s*>", "\n");
        return unescapeXml(XML_TAG.matcher(cleaned).replaceAll(" "));
    }

    private static String extractDocx(byte[] bytes) throws IOException {
        StringBuilder out = new StringBuilder();
        try (ZipInputStream zis = new ZipInputStream(new ByteArrayInputStream(bytes))) {
            ZipEntry entry;
            while ((entry = zis.getNextEntry()) != null) {
                String name = entry.getName();
                if ("word/document.xml".equals(name) || name.startsWith("word/header") || name.startsWith("word/footer")) {
                    String xml = new String(readAll(zis), StandardCharsets.UTF_8);
                    String withBreaks = DOCX_PARA_BREAK.matcher(xml).replaceAll("\n");
                    withBreaks = DOCX_CELL_BREAK.matcher(withBreaks).replaceAll(" | ");
                    String text = unescapeXml(XML_TAG.matcher(withBreaks).replaceAll(""));
                    if (!text.trim().isEmpty()) {
                        if (out.length() > 0) out.append("\n\n");
                        out.append(text.trim());
                    }
                }
            }
        }
        return out.toString();
    }

    private static String extractPptx(byte[] bytes) throws IOException {
        Map<String, String> slides = new HashMap<>();
        try (ZipInputStream zis = new ZipInputStream(new ByteArrayInputStream(bytes))) {
            ZipEntry entry;
            while ((entry = zis.getNextEntry()) != null) {
                String name = entry.getName();
                if (name.startsWith("ppt/slides/slide") && name.endsWith(".xml")) {
                    String xml = new String(readAll(zis), StandardCharsets.UTF_8);
                    String text = unescapeXml(XML_TAG.matcher(PPTX_PARA_BREAK.matcher(xml).replaceAll("\n")).replaceAll(""));
                    if (!text.trim().isEmpty()) slides.put(name, text.trim());
                }
            }
        }
        List<String> keys = new ArrayList<>(slides.keySet());
        keys.sort(String::compareTo);
        StringBuilder out = new StringBuilder();
        for (int i = 0; i < keys.size(); i++) {
            if (i > 0) out.append("\n\n");
            out.append("【第 ").append(i + 1).append(" 页】\n").append(slides.get(keys.get(i)));
        }
        return out.toString();
    }

    private static String extractXlsx(byte[] bytes) throws IOException {
        List<String> sharedStrings = new ArrayList<>();
        Map<String, String> sheets = new HashMap<>();
        try (ZipInputStream zis = new ZipInputStream(new ByteArrayInputStream(bytes))) {
            ZipEntry entry;
            while ((entry = zis.getNextEntry()) != null) {
                String name = entry.getName();
                if ("xl/sharedStrings.xml".equals(name)) {
                    String xml = new String(readAll(zis), StandardCharsets.UTF_8);
                    Matcher m = Pattern.compile("(?s)<si>(.*?)</si>").matcher(xml);
                    while (m.find()) {
                        sharedStrings.add(unescapeXml(XML_TAG.matcher(m.group(1)).replaceAll("")).trim());
                    }
                } else if (name.startsWith("xl/worksheets/sheet") && name.endsWith(".xml")) {
                    sheets.put(name, new String(readAll(zis), StandardCharsets.UTF_8));
                }
            }
        }
        List<String> sheetKeys = new ArrayList<>(sheets.keySet());
        sheetKeys.sort(String::compareTo);
        StringBuilder out = new StringBuilder();
        Pattern rowPat = Pattern.compile("(?s)<row[^>]*>(.*?)</row>");
        Pattern cellPat = Pattern.compile("(?s)<c([^>]*)>(.*?)</c>");
        Pattern valPat = Pattern.compile("(?s)<v>(.*?)</v>");
        Pattern inlinePat = Pattern.compile("(?s)<t[^>]*>(.*?)</t>");
        for (String key : sheetKeys) {
            String xml = sheets.get(key);
            Matcher rm = rowPat.matcher(xml);
            int rowCount = 0;
            while (rm.find() && rowCount < 160) {
                List<String> vals = new ArrayList<>();
                Matcher cm = cellPat.matcher(rm.group(1));
                while (cm.find()) {
                    String attrs = cm.group(1);
                    String inner = cm.group(2);
                    String v = "";
                    if (attrs.contains("t=\"s\"")) {
                        Matcher vm = valPat.matcher(inner);
                        if (vm.find()) {
                            try {
                                int idx = Integer.parseInt(vm.group(1).trim());
                                if (idx >= 0 && idx < sharedStrings.size()) v = sharedStrings.get(idx);
                            } catch (NumberFormatException ignored) {}
                        }
                    } else if (attrs.contains("t=\"inlineStr\"")) {
                        Matcher im = inlinePat.matcher(inner);
                        if (im.find()) v = unescapeXml(im.group(1)).trim();
                    } else {
                        Matcher vm = valPat.matcher(inner);
                        if (vm.find()) v = unescapeXml(vm.group(1)).trim();
                    }
                    if (!v.isEmpty()) vals.add(v);
                }
                if (!vals.isEmpty()) {
                    out.append(String.join(" | ", vals)).append('\n');
                    rowCount++;
                }
            }
            out.append('\n');
        }
        return out.toString();
    }

    private static String extractPdf(byte[] bytes) {
        String raw = new String(bytes, StandardCharsets.ISO_8859_1);
        StringBuilder out = new StringBuilder();
        Matcher sm = PDF_STREAM.matcher(raw);
        while (sm.find() && out.length() < MAX_EXTRACTED_CHARS) {
            byte[] streamBytes = sm.group(1).getBytes(StandardCharsets.ISO_8859_1);
            byte[] decoded = tryInflate(streamBytes);
            String chunk = new String(decoded, StandardCharsets.ISO_8859_1);
            if (!chunk.contains("Tj") && !chunk.contains("TJ") && !chunk.contains("BT")) continue;
            extractPdfTextOps(chunk, out);
        }
        if (out.length() < 30) {
            extractPdfTextOps(raw, out);
        }
        return out.toString();
    }

    private static void extractPdfTextOps(String content, StringBuilder out) {
        Matcher pm = PDF_PAREN_STR.matcher(content);
        while (pm.find() && out.length() < MAX_EXTRACTED_CHARS) {
            String s = unescapePdfLiteral(pm.group(1));
            if (isMeaningfulFragment(s)) {
                out.append(s).append(' ');
            }
        }
        Matcher hm = PDF_HEX_STR.matcher(content);
        while (hm.find() && out.length() < MAX_EXTRACTED_CHARS) {
            String s = decodePdfHex(hm.group(1));
            if (isMeaningfulFragment(s)) {
                out.append(s).append(' ');
            }
        }
    }

    private static byte[] tryInflate(byte[] data) {
        Inflater inflater = new Inflater();
        try {
            inflater.setInput(data);
            ByteArrayOutputStream baos = new ByteArrayOutputStream();
            byte[] buf = new byte[4096];
            int guard = 0;
            while (!inflater.finished() && guard++ < 200) {
                int count = inflater.inflate(buf);
                if (count <= 0) break;
                baos.write(buf, 0, count);
                if (baos.size() > 512 * 1024) break;
            }
            return baos.size() > 0 ? baos.toByteArray() : data;
        } catch (Exception ignored) {
            return data;
        } finally {
            inflater.end();
        }
    }

    private static String unescapePdfLiteral(String s) {
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            if (c == '\\' && i + 1 < s.length()) {
                char n = s.charAt(++i);
                switch (n) {
                    case 'n': sb.append('\n'); break;
                    case 'r': sb.append('\n'); break;
                    case 't': sb.append(' '); break;
                    case '(': case ')': case '\\': sb.append(n); break;
                    default: sb.append(n); break;
                }
            } else {
                sb.append(c);
            }
        }
        String raw = sb.toString();
        byte[] rawBytes = raw.getBytes(StandardCharsets.ISO_8859_1);
        if (rawBytes.length >= 2 && (rawBytes[0] & 0xFF) == 0xFE && (rawBytes[1] & 0xFF) == 0xFF) {
            return new String(rawBytes, 2, rawBytes.length - 2, StandardCharsets.UTF_16BE);
        }
        return raw;
    }

    private static String decodePdfHex(String hex) {
        if (hex.length() % 2 != 0) hex = hex + "0";
        byte[] out = new byte[hex.length() / 2];
        for (int i = 0; i < out.length; i++) {
            out[i] = (byte) Integer.parseInt(hex.substring(i * 2, i * 2 + 2), 16);
        }
        if (out.length >= 2 && (out[0] & 0xFF) == 0xFE && (out[1] & 0xFF) == 0xFF) {
            return new String(out, 2, out.length - 2, StandardCharsets.UTF_16BE);
        }
        if (out.length % 2 == 0) {
            String utf16 = new String(out, StandardCharsets.UTF_16BE);
            int cjk = 0;
            for (int i = 0; i < utf16.length(); i++) {
                char ch = utf16.charAt(i);
                if ((ch >= 0x4E00 && ch <= 0x9FFF) || (ch >= 0x20 && ch <= 0x7E)) cjk++;
            }
            if (cjk >= utf16.length() * 0.7) return utf16;
        }
        return new String(out, StandardCharsets.UTF_8);
    }

    private static boolean isMeaningfulFragment(String s) {
        if (s == null) return false;
        String t = s.trim();
        if (t.length() < 2) return false;
        int valid = 0;
        for (int i = 0; i < t.length(); i++) {
            char ch = t.charAt(i);
            if ((ch >= 0x4E00 && ch <= 0x9FFF) || Character.isLetterOrDigit(ch) || "，。、；：（）《》「」【】%≤≥+-/._ ".indexOf(ch) >= 0) {
                valid++;
            }
        }
        return valid >= Math.max(2, t.length() * 0.65);
    }

    private static String extractReadableStrings(byte[] bytes) {
        String utf16 = new String(bytes, StandardCharsets.UTF_16LE);
        StringBuilder sb = new StringBuilder();
        StringBuilder run = new StringBuilder();
        for (int i = 0; i < utf16.length() && sb.length() < MAX_EXTRACTED_CHARS; i++) {
            char ch = utf16.charAt(i);
            if ((ch >= 0x4E00 && ch <= 0x9FFF) || (ch >= 0x20 && ch <= 0x7E) || ch == '\n' || ch == '\t') {
                run.append(ch);
            } else {
                if (run.length() >= 6) sb.append(run).append('\n');
                run.setLength(0);
            }
        }
        if (run.length() >= 6) sb.append(run);
        return sb.toString();
    }

    private static byte[] readAll(InputStream in) throws IOException {
        ByteArrayOutputStream baos = new ByteArrayOutputStream();
        byte[] buf = new byte[4096];
        int n;
        while ((n = in.read(buf)) > 0) baos.write(buf, 0, n);
        return baos.toByteArray();
    }

    private static String unescapeXml(String s) {
        return s.replace("&amp;", "&")
            .replace("&lt;", "<")
            .replace("&gt;", ">")
            .replace("&quot;", "\"")
            .replace("&apos;", "'")
            .replace("&#10;", "\n")
            .replace("&#13;", "\n");
    }

    private static String normalizeWhitespace(String s) {
        if (s == null) return "";
        return s.replace("\r\n", "\n")
            .replace('\r', '\n')
            .replaceAll("[ \\t]+", " ")
            .replaceAll(" *\\n *", "\n")
            .replaceAll("\\n{3,}", "\n\n")
            .trim();
    }
}
