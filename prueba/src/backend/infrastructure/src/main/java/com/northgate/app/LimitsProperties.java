package com.northgate.app;

import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * The limit of every wait, in whole seconds or units. The settings of the connections take the same values with
 * placeholders. A missing or wrong one stops the start and is named: a driver or a pool would read zero as no limit.
 */
@ConfigurationProperties("northgate.limits")
public record LimitsProperties(
        Integer connections,
        Integer connectionSeconds,
        Integer lockSeconds,
        Integer transactionSeconds,
        Integer databaseAnswerSeconds,
        Integer saves,
        Integer saveSeconds) {

    public LimitsProperties {
        requirePositive("connections", connections);
        requirePositive("connection-seconds", connectionSeconds);
        requirePositive("lock-seconds", lockSeconds);
        requirePositive("transaction-seconds", transactionSeconds);
        requirePositive("database-answer-seconds", databaseAnswerSeconds);
        requirePositive("saves", saves);
        requirePositive("save-seconds", saveSeconds);
        if (saves >= connections) {
            throw new IllegalStateException("northgate.limits.saves must be less than northgate.limits.connections,"
                    + " so that reads always have a connection");
        }
    }

    private static void requirePositive(String limit, Integer value) {
        if (value == null || value <= 0) {
            throw new IllegalStateException("northgate.limits." + limit + " must be a whole number greater than 0");
        }
    }
}
