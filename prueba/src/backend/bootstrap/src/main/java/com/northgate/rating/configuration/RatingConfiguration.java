package com.northgate.rating.configuration;

import com.northgate.rating.contract.PremiumRating;
import com.northgate.rating.model.RatingTable;
import com.northgate.rating.service.PremiumCalculator;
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
