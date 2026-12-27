package com.northgate.acceptance;

import com.northgate.support.PostgresContainers;
import org.testcontainers.postgresql.PostgreSQLContainer;

/** PostgreSQL for tests, with the image that compose.yaml uses. An API that uses it also finds the keys of {@link Tokens}. */
public final class Postgres {

    private Postgres() {}

    public static PostgreSQLContainer create() {
        Tokens.publish();
        return PostgresContainers.create();
    }

    /** Keeps its port when it is stopped and started again. */
    static PostgreSQLContainer createWithFixedPort() {
        Tokens.publish();
        return PostgresContainers.createWithFixedPort();
    }
}
