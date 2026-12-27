package com.northgate.app.version;

import jakarta.servlet.http.HttpServletRequest;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.regex.Pattern;
import org.springframework.core.annotation.AnnotatedElementUtils;
import org.springframework.stereotype.Component;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.servlet.HandlerMapping;
import org.springframework.web.servlet.config.annotation.ApiVersionConfigurer;
import org.springframework.web.servlet.config.annotation.PathMatchConfigurer;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;
import org.springframework.web.util.pattern.PathPattern;
import org.springframework.web.util.pattern.PathPatternParser;

/**
 * Everything that knows the prefix of the API and its versions. A controller says only its own path and its version. A
 * version 2 of one endpoint is one more method with {@code version = "2"}, and {@code "2"} in the list here.
 */
@Component
public class ApiVersions implements WebMvcConfigurer {

    /** The only address without a token. Spring Boot serves it, so it has no version of a controller. */
    public static final String HEALTH = "/api/v1/health";

    private static final String BEFORE_THE_NUMBER = "/api/v";
    private static final Pattern NUMBER_IN_PATTERN = Pattern.compile("\\{version:[^}]*}");
    private static final PathPattern ADDRESSES_OF_THE_API = PathPatternParser.defaultInstance.parse("/api/**");

    private final List<String> supported;

    public ApiVersions() {
        this(List.of("1"));
    }

    public ApiVersions(List<String> supported) {
        this.supported = List.copyOf(supported);
    }

    /**
     * Below {@code /api} the version is always read, and a wrong one is an error. Outside it there is none to require.
     * Addresses are compared as parsed paths: as text, an encoded one would count as one without a version.
     */
    @Override
    public void configureApiVersioning(ApiVersionConfigurer configurer) {
        configurer
                .usePathSegment(1, path -> ADDRESSES_OF_THE_API.matches(path.pathWithinApplication()))
                .setVersionRequired(false)
                .detectSupportedVersions(false)
                .addSupportedVersions(supported.toArray(String[]::new));
    }

    /**
     * The list is part of the pattern, so that another number matches no controller and is not found, like any other
     * unknown address. With a free variable, Spring would answer 400, and 200 to {@code OPTIONS}.
     */
    @Override
    public void configurePathMatch(PathMatchConfigurer configurer) {
        configurer.addPathPrefix(
                BEFORE_THE_NUMBER + "{version:" + String.join("|", supported) + "}", ApiVersions::hasVersion);
    }

    private static boolean hasVersion(Class<?> controller) {
        RequestMapping mapping = AnnotatedElementUtils.findMergedAnnotation(controller, RequestMapping.class);
        return mapping != null && !mapping.version().isEmpty();
    }

    /** @param path decoded and normalized */
    public boolean isApi(String path) {
        return supported.stream().anyMatch(number -> path.startsWith(BEFORE_THE_NUMBER + number + "/"));
    }

    /**
     * The pattern of the controller that took the request, with the number of its version, or {@code unknown}. Never the
     * path: a path has what the client sent.
     */
    public static String route(HttpServletRequest request) {
        String pattern =
                Objects.toString(request.getAttribute(HandlerMapping.BEST_MATCHING_PATTERN_ATTRIBUTE), "unknown");
        if (request.getAttribute(HandlerMapping.URI_TEMPLATE_VARIABLES_ATTRIBUTE) instanceof Map<?, ?> variables
                && variables.get("version") instanceof String number) {
            return NUMBER_IN_PATTERN.matcher(pattern).replaceFirst(number);
        }
        return pattern;
    }
}
