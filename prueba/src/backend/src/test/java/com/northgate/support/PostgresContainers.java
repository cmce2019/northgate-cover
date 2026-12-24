package com.northgate.support;

import com.github.dockerjava.api.model.ExposedPort;
import com.github.dockerjava.api.model.PortBinding;
import com.github.dockerjava.api.model.Ports;
import java.io.IOException;
import java.net.ServerSocket;
import java.util.Objects;
import java.util.concurrent.ThreadLocalRandom;
import java.util.function.IntSupplier;
import org.testcontainers.postgresql.PostgreSQLContainer;
import org.testcontainers.utility.DockerImageName;

/**
 * The only place that creates a PostgreSQL container, with the image that compose.yaml uses. A port can be taken
 * between its choice and its use, so the start of the container is tried again. Never a test.
 */
public final class PostgresContainers {

    private static final int START_ATTEMPTS = 3;
    // No system gives ports of this range to anybody, so a fixed port is also safe while its container is stopped.
    private static final int FIRST_FIXED_PORT = 20_000;
    private static final int AFTER_LAST_FIXED_PORT = 30_000;

    private PostgresContainers() {}

    /** Docker chooses the port, another one for each attempt. */
    public static PostgreSQLContainer create() {
        String image = System.getProperty("postgres.image");
        if (image == null || image.isBlank()) {
            throw new IllegalStateException(
                    "The system property postgres.image must name the image of db in compose.yaml");
        }
        return new PostgreSQLContainer(DockerImageName.parse(image).asCompatibleSubstituteFor("postgres"))
                .withStartupAttempts(START_ATTEMPTS);
    }

    /** Keeps its port when it is stopped and started again. */
    public static PostgreSQLContainer createWithFixedPort() {
        return createWithFixedPort(PostgresContainers::freePort);
    }

    /** Asks {@code ports} once for each attempt to start. */
    public static PostgreSQLContainer createWithFixedPort(IntSupplier ports) {
        // Not setPortBindings: it is read only once, so every attempt would get the same port.
        return create().withCreateContainerCmdModifier(command -> Objects.requireNonNull(command.getHostConfig())
                .withPortBindings(new PortBinding(
                        Ports.Binding.bindPort(ports.getAsInt()),
                        ExposedPort.tcp(PostgreSQLContainer.POSTGRESQL_PORT))));
    }

    private static int freePort() {
        int port;
        do {
            port = ThreadLocalRandom.current().nextInt(FIRST_FIXED_PORT, AFTER_LAST_FIXED_PORT);
        } while (!canOpen(port));
        return port;
    }

    // Also needed because with Colima, Docker does not notice a port taken by a program of the Mac.
    private static boolean canOpen(int port) {
        try (ServerSocket socket = new ServerSocket(port)) {
            return socket.isBound();
        } catch (IOException e) {
            return false;
        }
    }
}
