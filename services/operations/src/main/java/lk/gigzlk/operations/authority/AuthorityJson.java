package lk.gigzlk.operations.authority;

import java.nio.ByteBuffer;
import java.nio.charset.CodingErrorAction;
import java.nio.charset.StandardCharsets;
import tools.jackson.core.StreamReadFeature;
import tools.jackson.databind.DeserializationFeature;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

final class AuthorityJson {
    static final JsonMapper MAPPER = JsonMapper.builder()
            .enable(StreamReadFeature.STRICT_DUPLICATE_DETECTION)
            .enable(DeserializationFeature.FAIL_ON_TRAILING_TOKENS).build();

    static JsonNode object(byte[] bytes) throws Exception {
        var text = StandardCharsets.UTF_8.newDecoder()
                .onMalformedInput(CodingErrorAction.REPORT)
                .onUnmappableCharacter(CodingErrorAction.REPORT).decode(ByteBuffer.wrap(bytes));
        var node = MAPPER.readTree(text.toString());
        if (node == null || !node.isObject()) throw new IllegalArgumentException("Invalid authority response");
        return node;
    }

    static void fields(JsonNode node, String... names) {
        if (node.size() != names.length) throw new IllegalArgumentException("Unexpected authority fields");
        for (var name : names) if (!node.has(name)) throw new IllegalArgumentException("Missing authority field");
    }

    static String text(JsonNode node, String name) {
        var value = node.get(name);
        if (value == null || !value.isString()) throw new IllegalArgumentException("Invalid authority field");
        return value.stringValue();
    }

    static String uuid(JsonNode node, String name) {
        var value = text(node, name);
        if (!value.matches("[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}"))
            throw new IllegalArgumentException("Invalid authority identifier");
        return value;
    }

    static long revision(JsonNode node, String name) {
        var value = node.get(name);
        if (value == null || !value.isIntegralNumber() || !value.canConvertToLong())
            throw new IllegalArgumentException("Invalid authority revision");
        long revision = value.longValue();
        if (revision < 1 || revision > 9_007_199_254_740_991L)
            throw new IllegalArgumentException("Invalid authority revision");
        return revision;
    }
}
