package lk.gigzlk.operations.transport;

import java.nio.ByteBuffer;
import java.nio.charset.*;
import java.util.UUID;
import tools.jackson.core.StreamReadFeature;
import tools.jackson.databind.*;
import tools.jackson.databind.json.JsonMapper;

public final class MutationJson {
  private static final JsonMapper MAPPER =
      JsonMapper.builder()
          .enable(StreamReadFeature.STRICT_DUPLICATE_DETECTION)
          .enable(DeserializationFeature.FAIL_ON_TRAILING_TOKENS)
          .build();

  private MutationJson() {}

  public static byte[] read(java.io.InputStream input) {
    try {
      var bytes = input.readNBytes(8193);
      if (bytes.length > 8192) throw new IllegalArgumentException();
      return bytes;
    } catch (java.io.IOException failure) {
      throw new IllegalArgumentException("Invalid operation request");
    }
  }

  public static JsonNode object(byte[] raw, String... fields) {
    try {
      if (raw == null || raw.length > 8192) throw new IllegalArgumentException();
      var text =
          StandardCharsets.UTF_8
              .newDecoder()
              .onMalformedInput(CodingErrorAction.REPORT)
              .onUnmappableCharacter(CodingErrorAction.REPORT)
              .decode(ByteBuffer.wrap(raw));
      var node = MAPPER.readTree(text.toString());
      if (node == null || !node.isObject() || node.size() != fields.length)
        throw new IllegalArgumentException();
      for (var field : fields) if (!node.has(field)) throw new IllegalArgumentException();
      return node;
    } catch (Exception failure) {
      throw new IllegalArgumentException("Invalid operation request");
    }
  }

  public static String text(JsonNode node, String field, int max) {
    var value = node.get(field);
    if (value == null || !value.isString()) throw new IllegalArgumentException("Invalid field");
    var text = value.asString();
    if (text.isBlank()
        || text.codePointCount(0, text.length()) > max
        || text.codePoints().anyMatch(Character::isISOControl))
      throw new IllegalArgumentException("Invalid field");
    return text;
  }

  public static UUID uuid(String value) {
    if (value == null || !value.matches("[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}"))
      throw new IllegalArgumentException("Invalid UUID");
    return UUID.fromString(value);
  }
}
