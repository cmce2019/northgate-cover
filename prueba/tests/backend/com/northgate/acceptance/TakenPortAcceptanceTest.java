package com.northgate.acceptance;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowable;

import com.github.dockerjava.api.command.CreateContainerCmd;
import com.github.dockerjava.api.model.ExposedPort;
import com.github.dockerjava.api.model.PortBinding;
import com.github.dockerjava.api.model.Ports;
import com.northgate.support.PostgresContainers;
import java.io.IOException;
import java.net.ServerSocket;
import java.sql.DriverManager;
import java.sql.SQLException;
import java.time.Duration;
import java.util.Iterator;
import java.util.List;
import java.util.Objects;
import java.util.concurrent.ThreadLocalRandom;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.testcontainers.postgresql.PostgreSQLContainer;

/** The taken port belongs to a container that is running, so Docker itself reports the clash and nothing is a race. */
class TakenPortAcceptanceTest {

    private static final ExposedPort POSTGRES = ExposedPort.tcp(5432);
    private static final PostgreSQLContainer OWNER = Postgres.create();

    private static int takenPort;

    @BeforeAll
    static void takeAPort() {
        OWNER.start();
        takenPort = OWNER.getMappedPort(5432);
    }

    @AfterAll
    static void freeThePort() {
        OWNER.stop();
    }

    @Test
    void E15_AC1_a_fixed_port_that_is_taken_is_replaced_by_the_next_one() throws Exception {
        int free = freePort();
        Iterator<Integer> ports = List.of(takenPort, free).iterator();
        AtomicInteger asked = new AtomicInteger();

        try (PostgreSQLContainer database = PostgresContainers.createWithFixedPort(() -> {
            asked.incrementAndGet();
            return ports.next();
        })) {
            database.start();

            assertThat(asked).hasValue(2);
            assertThat(database.getMappedPort(5432)).isEqualTo(free);
            assertThat(selectOne(database)).isEqualTo(1);
        }
    }

    @Test
    void E15_AC2_a_random_port_that_is_taken_is_replaced_by_another_one() throws Exception {
        AtomicInteger attempts = new AtomicInteger();

        try (PostgreSQLContainer database = PostgresContainers.create()) {
            database.withCreateContainerCmdModifier(command -> {
                if (attempts.incrementAndGet() == 1) {
                    bindToTakenPort(command);
                }
            });
            database.start();

            assertThat(attempts).hasValue(2);
            assertThat(database.getMappedPort(5432)).isNotEqualTo(takenPort);
            assertThat(selectOne(database)).isEqualTo(1);
        }
    }

    @Test
    void E15_AC3_a_fixed_port_fails_after_three_taken_ports_with_the_message_of_docker() {
        AtomicInteger asked = new AtomicInteger();

        try (PostgreSQLContainer database = PostgresContainers.createWithFixedPort(() -> {
            asked.incrementAndGet();
            return takenPort;
        })) {
            Throwable failure = catchThrowable(database::start);

            assertThat(asked).hasValue(3);
            assertIsTheClash(failure);
        }
    }

    @Test
    void E15_AC3_a_random_port_fails_after_three_taken_ports_with_the_message_of_docker() {
        AtomicInteger attempts = new AtomicInteger();

        try (PostgreSQLContainer database = PostgresContainers.create()) {
            database.withCreateContainerCmdModifier(command -> {
                attempts.incrementAndGet();
                bindToTakenPort(command);
            });
            Throwable failure = catchThrowable(database::start);

            assertThat(attempts).hasValue(3);
            assertIsTheClash(failure);
        }
    }

    @Test
    void E15_AC4_a_fixed_port_is_outside_the_ranges_of_the_systems_and_survives_a_restart() throws Exception {
        try (PostgreSQLContainer database = PostgresContainers.createWithFixedPort()) {
            database.start();
            int port = publishedPort(database);
            assertThat(port).isBetween(20000, 29999);

            var docker = database.getDockerClient();
            docker.stopContainerCmd(database.getContainerId()).exec();
            docker.startContainerCmd(database.getContainerId()).exec();

            assertThat(publishedPort(database)).isEqualTo(port);
            assertThat(selectOneWhenReady(database)).isEqualTo(1);
        }
    }

    private static void bindToTakenPort(CreateContainerCmd command) {
        Objects.requireNonNull(command.getHostConfig())
                .withPortBindings(new PortBinding(Ports.Binding.bindPort(takenPort), POSTGRES));
    }

    /** Docker has two messages for the same clash. Which one appears depends on who has the port. */
    private static void assertIsTheClash(Throwable failure) {
        assertThat(failure).as("the start must fail").isNotNull();
        Throwable deepest = failure;
        while (deepest.getCause() != null) {
            deepest = deepest.getCause();
        }
        assertThat(deepest.getMessage())
                .containsPattern(":" + takenPort + "\\b")
                .containsPattern("port is already allocated|address already in use");
    }

    /** Asks Docker, because Testcontainers remembers the port of the first start. */
    private static int publishedPort(PostgreSQLContainer database) {
        Ports.Binding[] bindings = database.getDockerClient().inspectContainerCmd(database.getContainerId()).exec()
                .getNetworkSettings().getPorts().getBindings().get(POSTGRES);
        assertThat(bindings).isNotEmpty();
        return Integer.parseInt(bindings[0].getHostPortSpec());
    }

    private static int selectOne(PostgreSQLContainer database) throws SQLException {
        try (var connection = DriverManager.getConnection(
                        database.getJdbcUrl(), database.getUsername(), database.getPassword());
                var statement = connection.createStatement();
                var result = statement.executeQuery("select 1")) {
            assertThat(result.next()).isTrue();
            return result.getInt(1);
        }
    }

    private static int selectOneWhenReady(PostgreSQLContainer database) throws Exception {
        long limit = System.nanoTime() + Duration.ofSeconds(60).toNanos();
        while (true) {
            try {
                return selectOne(database);
            } catch (SQLException e) {
                if (System.nanoTime() > limit) {
                    throw e;
                }
                Thread.sleep(250);
            }
        }
    }

    /** From the range that no system gives to anybody, so it stays free until Docker uses it. */
    private static int freePort() {
        while (true) {
            int port = ThreadLocalRandom.current().nextInt(20000, 30000);
            try (ServerSocket socket = new ServerSocket(port)) {
                return socket.getLocalPort();
            } catch (IOException e) {
                // Taken: another number.
            }
        }
    }
}
