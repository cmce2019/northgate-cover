package com.northgate.app;

import java.time.Clock;
import java.time.ZoneId;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

/** The clock and the business time zone that every part reads. */
@Configuration
class TimeConfiguration {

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
