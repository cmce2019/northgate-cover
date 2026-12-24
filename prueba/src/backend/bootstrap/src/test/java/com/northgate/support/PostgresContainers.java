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
import java.sql.SQLException;
import java.util.Objects;
import java.util.Properties;
import java.util.concurrent.ThreadLocalRandom;
import java.util.function.IntSupplier;
import org.testcontainers.containers.ContainerLaunchException;
import org.testcontainers.postgresql.PostgreSQLContainer;
import org.testcontainers.utility.DockerImageName;

/**
 * The only place that creates a PostgreSQL container, with the image that compose.yaml uses. A port can be taken
 * between its choice and its use, so the start of the container is tried again. Never a test. A container only
 * counts as started when its database answers on the published port.
 */
public final class PostgresContainers {

    private static final int START_ATTEMPTS = 3;
    // No system gives ports of this range to anybody, so a fixed port is also safe while its container is stopped.
    private static final int FIRST_FIXED_PORT = 20_000;
    private static final int AFTER_LAST_FIXED_PORT = 30_000;

    private static final int CONNECT_TIMEOUT_MILLIS = 1_000;
    // Colima needs a moment to publish a port, so the connection is tried again until this limit.
    private static final int FIRST_CONNECTION_TIMEOUT_SECONDS = 10;
    // One try: without this limit, a program that never answers would block it for ever.
    private static final String LOGIN_TIMEOUT_SECONDS = "2";

    private PostgresContainers() {}

    /** Docker chooses the port, another one for each attempt. */
    public static PostgreSQLContainer create() {
        String image = System.getProperty("postgres.image");
        if (image == null || image.isBlank()) {
            throw new IllegalStateException(
                    "The system property postgres.image must name the image of db in compose.yaml");
        }
        return new AnsweringContainer(DockerImageName.parse(image).asCompatibleSubstituteFor("postgres"))
                .withConnectTimeoutSeconds(FIRST_CONNECTION_TIMEOUT_SECONDS)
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

    /**
     * Testcontainers reads the log through Docker, never through the published port. With Colima, another program of
     * the Mac can have that port, and Docker does not notice it. One connection finds out, in every attempt.
     */
    private static final class AnsweringContainer extends PostgreSQLContainer {

        private AnsweringContainer(DockerImageName image) {
            super(image);
        }

        // Not waitingFor: it would replace the wait for the log and its limit.
        @Override
        protected void waitUntilContainerStarted() {
            super.waitUntilContainerStarted();
            Properties properties = new Properties();
            properties.setProperty("loginTimeout", LOGIN_TIMEOUT_SECONDS);
            try {
                // It adds user and password, which another PostgreSQL rejects.
                createConnection("", properties).close();
            } catch (SQLException e) {
                throw new ContainerLaunchException("PostgreSQL does not answer on " + getJdbcUrl(), e);
            }
        }
    }
}
