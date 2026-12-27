package com.northgate.support;

import static org.assertj.core.api.Assertions.assertThat;

import java.io.IOException;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.StandardProtocolFamily;
import java.nio.channels.ServerSocketChannel;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

class PostgresContainersTest {

    // macOS lets a wildcard socket open next to most of these listeners, and a test would then talk to the other
    // program. The family is explicit because a ServerSocket of Java on 0.0.0.0 listens on [::] instead.
    @ParameterizedTest
    @CsvSource({"INET, 127.0.0.1", "INET, 0.0.0.0", "INET6, ::1", "INET6, ::"})
    void E15_AC4_a_port_that_another_program_listens_on_is_not_free(StandardProtocolFamily family, String address)
            throws IOException {
        try (ServerSocketChannel other = ServerSocketChannel.open(family)) {
            other.bind(new InetSocketAddress(InetAddress.getByName(address), 0));
            int port = ((InetSocketAddress) other.getLocalAddress()).getPort();

            assertThat(PostgresContainers.canOpen(port)).isFalse();
        }
    }
}
