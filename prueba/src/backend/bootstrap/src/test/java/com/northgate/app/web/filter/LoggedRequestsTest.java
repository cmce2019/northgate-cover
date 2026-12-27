package com.northgate.app.web.filter;

import static org.assertj.core.api.Assertions.assertThat;

import com.northgate.acceptance.Postgres;
import com.northgate.app.NorthgateApplication;
import com.northgate.app.RawHttp;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.testcontainers.postgresql.PostgreSQLContainer;

/**
 * Text of a request that can be a token although it is not where a token belongs: no line of the log may have it, also
 * not a line of Tomcat, so the whole output of the running application is read.
 */
@SpringBootTest(classes = NorthgateApplication.class, webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@ExtendWith(OutputCaptureExtension.class)
class LoggedRequestsTest {

    /** Written as a token, and it is none. */
    private static final String TOKEN = "eyJub3QiOiJhIn0.eyJ0b2tlbiI6MX0.signature";

    private static final PostgreSQLContainer DATABASE = startDatabase();

    @SuppressWarnings("resource") // Testcontainers removes it when the JVM ends
    private static PostgreSQLContainer startDatabase() {
        PostgreSQLContainer database = Postgres.create();
        database.start();
        return database;
    }

    @DynamicPropertySource
    static void database(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", DATABASE::getJdbcUrl);
        registry.add("spring.datasource.username", DATABASE::getUsername);
        registry.add("spring.datasource.password", DATABASE::getPassword);
    }

    @Value("${local.server.port}")
    private int port;

    /**
     * Tomcat writes such a header at INFO only the first time, so reading the output alone could pass by the order of the
     * tests. The level is checked too.
     */
    @Test
    void E04_AC7_a_cookie_that_cannot_be_read_is_in_no_line(CapturedOutput output) {
        RawHttp.Answer answer = send("GET /api/v1/agent", "Cookie: token=\"Bearer " + TOKEN + "\"");

        assertThat(answer.status()).isEqualTo(401);
        assertThat(lineOf(answer, output)).contains("\"status\":401");
        assertThat(output.getAll().contains(TOKEN)).as("the log has the cookie").isFalse();
        assertThat(LoggerFactory.getLogger("org.apache.tomcat.util.http.parser.Cookie")
                        .isInfoEnabled())
                .isFalse();
    }

    private RawHttp.Answer send(String line, String header) {
        return RawHttp.send("localhost", port, RawHttp.request(line + " HTTP/1.1", "Host: localhost", header));
    }

    /** The request line of that answer. It is written before the answer is closed. */
    private static String lineOf(RawHttp.Answer answer, CapturedOutput output) {
        String id = answer.header("X-Correlation-Id");
        return output.getAll()
                .lines()
                .filter(line -> line.contains(id) && line.contains("\"event\":\"request\""))
                .findFirst()
                .orElseThrow(() -> new AssertionError("No request line for " + id));
    }
}
