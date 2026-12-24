package com.northgate.quoting.infrastructure.configuration;

import com.northgate.quoting.domain.review.ReviewRule;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

@Configuration(proxyBeanMethods = false)
class ReviewConfiguration {

    /** A wrong value stops the start here. */
    @Bean
    ReviewRule reviewRule(ReviewProperties properties) {
        return properties.toRule();
    }
}
