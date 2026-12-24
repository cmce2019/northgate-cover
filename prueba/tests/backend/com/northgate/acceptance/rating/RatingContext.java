package com.northgate.acceptance.rating;

import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import org.springframework.boot.WebApplicationType;
import org.springframework.boot.builder.SpringApplicationBuilder;
import org.springframework.boot.context.properties.ConfigurationPropertiesScan;
import org.springframework.context.ApplicationContextInitializer;
import org.springframework.context.ConfigurableApplicationContext;
import org.springframework.context.annotation.ComponentScan;
import org.springframework.core.env.EnumerablePropertySource;
import org.springframework.core.env.MapPropertySource;
import org.springframework.core.env.MutablePropertySources;

/** Starts the real rating module with the real application.yaml, without web server or database. */
final class RatingContext {

    private RatingContext() {
    }

    /** Not a {@code @Configuration}: the application scans com.northgate and must not find it. */
    @ComponentScan("com.northgate.rating")
    @ConfigurationPropertiesScan("com.northgate.rating")
    static class RatingModule {
    }

    /** @param arguments such as {@code --northgate.rating.loading-factor=1.20} */
    static ConfigurableApplicationContext start(String... arguments) {
        return new SpringApplicationBuilder(RatingModule.class).web(WebApplicationType.NONE).run(arguments);
    }

    static ConfigurableApplicationContext startWithout(String property) {
        return new SpringApplicationBuilder(RatingModule.class)
                .web(WebApplicationType.NONE)
                .initializers(without(property))
                .run();
    }

    /** Deletes a property from the loaded configuration files. An argument can only replace it. */
    static ApplicationContextInitializer<ConfigurableApplicationContext> without(String property) {
        return context -> {
            MutablePropertySources sources = context.getEnvironment().getPropertySources();
            boolean found = false;
            for (var source : List.copyOf(sources.stream().toList())) {
                if (source instanceof MapPropertySource map && holds(map, property)) {
                    Map<String, Object> rest = new HashMap<>(map.getSource());
                    rest.keySet().removeIf(name -> same(name, property));
                    sources.replace(map.getName(), new MapPropertySource(map.getName(), rest));
                    found = true;
                }
            }
            if (!found) {
                throw new AssertionError("No configuration file defines " + property);
            }
        };
    }

    private static boolean holds(EnumerablePropertySource<?> source, String property) {
        for (String name : source.getPropertyNames()) {
            if (same(name, property)) {
                return true;
            }
        }
        return false;
    }

    private static boolean same(String left, String right) {
        return plain(left).equals(plain(right));
    }

    private static String plain(String name) {
        return name.replace("-", "").replace("_", "").toLowerCase(Locale.ROOT);
    }
}
