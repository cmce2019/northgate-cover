package com.northgate.app.web.validation;

import java.beans.PropertyEditor;
import java.beans.PropertyEditorSupport;
import java.util.UUID;
import java.util.regex.Pattern;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import tools.jackson.core.JsonParser;
import tools.jackson.core.JsonToken;
import tools.jackson.databind.DeserializationContext;
import tools.jackson.databind.JacksonModule;
import tools.jackson.databind.deser.std.StdScalarDeserializer;
import tools.jackson.databind.exc.InvalidFormatException;
import tools.jackson.databind.module.SimpleModule;

/**
 * A UUID of a request has one form only: 36 characters in groups of 8-4-4-4-12 hexadecimal digits. The readers of
 * Spring and Jackson also take shorter groups, cut longer ones or read Base64, so two different keys could be one.
 * This replaces both readers, for every path, header and body of every module: the one of bodies is a bean, and
 * {@code ProblemAdvice} gives the other one to every binder. A blank value stays a missing one.
 */
@Configuration(proxyBeanMethods = false)
public class StrictUuid {

    private static final Pattern FORM = Pattern.compile("\\p{XDigit}{8}(-\\p{XDigit}{4}){3}-\\p{XDigit}{12}");

    /**
     * Paths, headers and query parameters. An editor and not a {@code Converter}: when a converter rejects a text,
     * Spring tries its own editor, which takes it.
     */
    public static PropertyEditor parameterEditor() {
        return new ParameterEditor();
    }

    /** Bodies. */
    @Bean
    JacksonModule uuidBodies() {
        return new SimpleModule().addDeserializer(UUID.class, new FromBody());
    }

    private static boolean hasForm(String text) {
        return FORM.matcher(text).matches();
    }

    private static final class ParameterEditor extends PropertyEditorSupport {

        @Override
        public void setAsText(String text) {
            if (text.isBlank()) {
                setValue(null);
            } else if (hasForm(text)) {
                setValue(UUID.fromString(text));
            } else {
                throw new IllegalArgumentException("Not a UUID.");
            }
        }
    }

    private static final class FromBody extends StdScalarDeserializer<UUID> {

        FromBody() {
            super(UUID.class);
        }

        @Override
        public UUID deserialize(JsonParser parser, DeserializationContext context) {
            if (parser.hasToken(JsonToken.VALUE_STRING)) {
                String text = parser.getString();
                if (text.isBlank()) {
                    return null;
                }
                if (hasForm(text)) {
                    return UUID.fromString(text);
                }
            }
            throw InvalidFormatException.from(parser, "Not a UUID.", null, UUID.class);
        }
    }
}
