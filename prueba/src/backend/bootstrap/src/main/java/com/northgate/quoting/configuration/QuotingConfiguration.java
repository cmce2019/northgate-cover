package com.northgate.quoting.infrastructure.configuration;

import com.northgate.quoting.domain.model.QuotingRules;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

@Configuration(proxyBeanMethods = false)
class QuotingConfiguration {

    /** A wrong value stops the start here. */
    @Bean
    QuotingRules quotingRules(QuotingProperties properties) {
        return properties.toRules();
    }
}
