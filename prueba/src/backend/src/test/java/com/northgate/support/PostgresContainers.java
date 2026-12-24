package com.northgate.support;

import com.github.dockerjava.api.model.ExposedPort;
import com.github.dockerjava.api.model.PortBinding;
import com.github.dockerjava.api.model.Ports;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.UnknownHostException;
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

    private static final int CONNECT_TIMEOUT_MILLIS = 1_000;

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
    static boolean canOpen(int port) {
        try (ServerSocket socket = new ServerSocket(port)) {
            // Not enough alone: macOS lets it open next to a program that listens on 127.0.0.1, 0.0.0.0 or ::1.
        } catch (IOException e) {
            return false;
        }
        return !answersOnLocalhost(port);
    }

    private static boolean answersOnLocalhost(int port) {
        try {
            // Every address of localhost: a program can listen on only one of them.
            for (InetAddress address : InetAddress.getAllByName("localhost")) {
                if (accepts(new InetSocketAddress(address, port))) {
                    return true;
                }
            }
            return false;
        } catch (UnknownHostException e) {
            throw new UncheckedIOException(e);
        }
    }

    private static boolean accepts(InetSocketAddress address) {
        try (Socket socket = new Socket()) {
            socket.connect(address, CONNECT_TIMEOUT_MILLIS);
            return true;
        } catch (IOException e) {
            return false;
        }
    }
}
