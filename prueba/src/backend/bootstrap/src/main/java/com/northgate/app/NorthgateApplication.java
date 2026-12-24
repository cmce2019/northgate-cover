package com.northgate.app;

import java.time.Clock;
import java.time.ZoneId;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.AutoConfigurationPackage;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.boot.context.properties.ConfigurationPropertiesScan;
import org.springframework.context.annotation.Bean;

/** Composition root. It is not in the root package, so every scan names it. */
@SpringBootApplication(scanBasePackages = NorthgateApplication.ROOT)
@ConfigurationPropertiesScan(NorthgateApplication.ROOT)
@AutoConfigurationPackage(basePackages = NorthgateApplication.ROOT)
public class NorthgateApplication {

    static final String ROOT = "com.northgate";

    public static void main(String[] args) {
        SpringApplication.run(NorthgateApplication.class, args);
    }

    @Bean
    Clock clock() {
        return Clock.systemUTC();
    }

    /** The business time zone: "today" is the date there. */
    @Bean
    ZoneId businessZone(NorthgateProperties properties) {
        return properties.zone();
    }
}
