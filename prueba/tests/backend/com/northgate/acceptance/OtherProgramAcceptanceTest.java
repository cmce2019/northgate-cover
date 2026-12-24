package com.northgate.acceptance;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowable;

import com.github.dockerjava.api.model.ExposedPort;
import com.github.dockerjava.api.model.PortBinding;
import com.github.dockerjava.api.model.Ports;
import com.northgate.support.PostgresContainers;
import java.io.IOException;
import java.net.InetSocketAddress;
import java.net.StandardProtocolFamily;
import java.net.StandardSocketOptions;
import java.nio.ByteBuffer;
import java.nio.channels.ServerSocketChannel;
import java.nio.channels.SocketChannel;
import java.nio.charset.StandardCharsets;
import java.sql.DriverManager;
import java.sql.SQLException;
import java.time.Duration;
import java.util.Iterator;
import java.util.List;
import java.util.Objects;
import java.util.concurrent.ThreadLocalRandom;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.stream.Stream;
import org.junit.jupiter.api.Test;
import org.testcontainers.postgresql.PostgreSQLContainer;

/**
 * The taken port belongs to a program next to Docker, not to a container. With Colima, Docker does not notice it and
 * starts the container. On Linux, Docker reports the clash. The result must be the same, so no test asks which one it
 * was.
 */
class OtherProgramAcceptanceTest {

    private static final ExposedPort POSTGRES = ExposedPort.tcp(5432);

    @Test
    void E17_AC1_a_random_port_of_a_program_that_never_answers_is_replaced_by_another_one() throws Exception {
        AtomicInteger attempts = new AtomicInteger();

        // Nobody calls accept: the system opens the connections and they stay silent.
        try (ServerSocketChannel silent = listen("127.0.0.1");
                PostgreSQLContainer database = PostgresContainers.create()) {
            int taken = portOf(silent);
            database.withCreateContainerCmdModifier(command -> {
                if (attempts.incrementAndGet() == 1) {
                    Objects.requireNonNull(command.getHostConfig())
                            .withPortBindings(new PortBinding(Ports.Binding.bindPort(taken), POSTGRES));
                }
            });
            database.start();

            assertThat(attempts).hasValue(2);
            assertThat(database.getMappedPort(5432)).isNotEqualTo(taken);
            assertThat(selectOne(database)).isEqualTo(1);
        }
    }

    @Test
    void E17_AC2_a_fixed_port_of_a_program_that_answers_in_http_is_replaced_by_the_next_one() throws Exception {
        AtomicInteger asked = new AtomicInteger();

        try (ServerSocketChannel http = listen("127.0.0.1")) {
            Thread.ofVirtual().start(() -> answerInHttp(http));
            int free = freePort();
            Iterator<Integer> ports = List.of(portOf(http), free).iterator();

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
    }

    @Test
    void E17_AC3_the_start_fails_after_three_ports_of_another_program_and_names_the_port() throws Exception {
        AtomicInteger asked = new AtomicInteger();

        try (ServerSocketChannel silent = listen("127.0.0.1")) {
            int taken = portOf(silent);

            try (PostgreSQLContainer database = PostgresContainers.createWithFixedPort(() -> {
                asked.incrementAndGet();
                return taken;
            })) {
                long begin = System.nanoTime();
                Throwable failure = catchThrowable(database::start);
                Duration duration = Duration.ofNanos(System.nanoTime() - begin);

                assertThat(failure).as("the start must fail").isNotNull();
                assertThat(asked).hasValue(3);
                assertThat(duration).isLessThan(Duration.ofSeconds(60));
                assertThat(Stream.iterate(failure, Objects::nonNull, Throwable::getCause))
                        .extracting(Throwable::getMessage)
                        .filteredOn(Objects::nonNull)
                        .anySatisfy(message -> assertThat(message).containsPattern(":" + taken + "\\b"));
            }
        }
    }

    @Test
    void E17_AC4_a_random_port_that_is_free_needs_one_attempt() throws Exception {
        AtomicInteger attempts = new AtomicInteger();

        try (PostgreSQLContainer database = PostgresContainers.create()) {
            database.withCreateContainerCmdModifier(command -> attempts.incrementAndGet());
            database.start();

            assertThat(attempts).hasValue(1);
            assertThat(selectOne(database)).isEqualTo(1);
        }
    }

    @Test
    void E17_AC4_a_fixed_port_that_is_free_needs_one_attempt() throws Exception {
        AtomicInteger asked = new AtomicInteger();
        int free = freePort();

        try (PostgreSQLContainer database = PostgresContainers.createWithFixedPort(() -> {
            asked.incrementAndGet();
            return free;
        })) {
            database.start();

            assertThat(asked).hasValue(1);
            assertThat(database.getMappedPort(5432)).isEqualTo(free);
            assertThat(selectOne(database)).isEqualTo(1);
        }
    }

    /** Until the channel is closed. */
    private static void answerInHttp(ServerSocketChannel server) {
        while (server.isOpen()) {
            try (SocketChannel client = server.accept()) {
                client.read(ByteBuffer.allocate(1024));
                client.write(StandardCharsets.US_ASCII.encode("HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n"));
            } catch (IOException e) {
                // The client has gone, or the test is over: the loop asks.
            }
        }
    }

    /**
     * On a port that no system gives to anybody, and Docker neither. Not a ServerSocket, which can listen on [::]
     * instead. Without SO_REUSEADDR, or macOS would let it take the port of a database of another story.
     */
    private static ServerSocketChannel listen(String address) throws IOException {
        while (true) {
            ServerSocketChannel server = ServerSocketChannel.open(StandardProtocolFamily.INET);
            try {
                server.setOption(StandardSocketOptions.SO_REUSEADDR, false);
                return server.bind(new InetSocketAddress(
                        address, ThreadLocalRandom.current().nextInt(20000, 30000)));
            } catch (IOException e) {
                // Taken: another number.
                server.close();
            }
        }
    }

    private static int freePort() throws IOException {
        try (ServerSocketChannel server = listen("0.0.0.0")) {
            return portOf(server);
        }
    }

    private static int portOf(ServerSocketChannel server) throws IOException {
        return ((InetSocketAddress) server.getLocalAddress()).getPort();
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
}
