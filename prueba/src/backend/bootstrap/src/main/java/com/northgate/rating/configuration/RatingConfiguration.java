package com.northgate.rating.infrastructure;

import com.northgate.rating.api.PremiumRating;
import com.northgate.rating.domain.model.RatingTable;
import com.northgate.rating.domain.service.PremiumCalculator;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

@Configuration(proxyBeanMethods = false)
class RatingConfiguration {

    /** Also the {@code RatingReference}. A wrong value stops the start here. */
    @Bean
    RatingTable ratingTable(RatingProperties properties) {
        return properties.toTable();
    }

    @Bean
    PremiumRating premiumRating(RatingTable table) {
        return new PremiumCalculator(table);
    }
}
