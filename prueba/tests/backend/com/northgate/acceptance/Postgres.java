package com.northgate.acceptance;

import com.northgate.support.PostgresContainers;
import org.testcontainers.postgresql.PostgreSQLContainer;

/** PostgreSQL for tests, with the image that compose.yaml uses. */
public final class Postgres {

    private Postgres() {}

    public static PostgreSQLContainer create() {
        return PostgresContainers.create();
    }

    /** Keeps its port when it is stopped and started again. */
    static PostgreSQLContainer createWithFixedPort() {
        return PostgresContainers.createWithFixedPort();
    }
}
