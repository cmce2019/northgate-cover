package com.northgate.acceptance;

import java.io.IOException;
import java.net.ServerSocket;
import java.util.List;
import org.testcontainers.postgresql.PostgreSQLContainer;
import org.testcontainers.utility.DockerImageName;

/** PostgreSQL for tests, with the image that compose.yaml uses. */
public final class Postgres {

    private Postgres() {}

    public static PostgreSQLContainer create() {
        String image = System.getProperty("postgres.image");
        if (image == null || image.isBlank()) {
            throw new IllegalStateException("The system property postgres.image must name the image of db in compose.yaml");
        }
        return new PostgreSQLContainer(DockerImageName.parse(image).asCompatibleSubstituteFor("postgres"));
    }

    /** Keeps its port when it is stopped and started again. */
    static PostgreSQLContainer createWithFixedPort() {
        PostgreSQLContainer container = create();
        container.setPortBindings(List.of(freePort() + ":5432"));
        return container;
    }

    private static int freePort() {
        try (ServerSocket socket = new ServerSocket(0)) {
            return socket.getLocalPort();
        } catch (IOException e) {
            throw new IllegalStateException(e);
        }
    }
}
