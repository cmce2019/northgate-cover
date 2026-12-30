package com.northgate.acceptance.quoting;

import static com.northgate.acceptance.quoting.QuotingClient.JSON;
import static com.northgate.acceptance.quoting.QuotingClient.fieldsAndCodes;
import static com.northgate.acceptance.quoting.QuotingClient.problem;
import static com.northgate.acceptance.quoting.QuotingClient.request;
import static org.assertj.core.api.Assertions.assertThat;

import com.northgate.acceptance.Postgres;
import com.northgate.app.NorthgateApplication;
import java.net.http.HttpResponse;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.SpringBootTest.WebEnvironment;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.testcontainers.postgresql.PostgreSQLContainer;
import tools.jackson.databind.JsonNode;

/** The running API with its delivered configuration, on 23 December 2026. Uses only HTTP and SQL. */
@SpringBootTest(
        classes = {NorthgateApplication.class, TestClock.Replacement.class},
        webEnvironment = WebEnvironment.RANDOM_PORT)
class QuoteAcceptanceTest {
    private static final String TODAY = "2026-12-23";
    private static final PostgreSQLContainer DATABASE = startDatabase();

    @LocalServerPort
    int port;

    @Autowired
    TestClock clock;

    private QuotingClient api;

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

    @BeforeEach
    void start() {
        clock.set(TestClock.Replacement.NOW);
        api = new QuotingClient(port);
    }

    // R01_AC1

    @Test
    void R01_AC1_a_quote_has_its_premium_and_last_valid_day() {
        HttpResponse<String> response = api.create(request("First Shop", "RETAIL_SHOP", "300000.00", TODAY));

        assertThat(response.statusCode()).as(response.body()).isEqualTo(201);
        assertThat(response.headers().firstValue("Content-Type").orElse("")).startsWith("application/json");
        JsonNode quote = JSON.readTree(response.body());
        String id = quote.path("id").asString();
        assertThat(UUID.fromString(id)).hasToString(id);
        assertThat(Instant.parse(quote.path("createdAt").asString()))
                .isEqualTo(Instant.parse("2026-12-23T09:15:30.123456Z"));
        // The whole body, so `review` and `policy` are absent and not null.
        assertThat(quote).isEqualTo(JSON.readTree("""
                {"id": "%s", "businessName": "First Shop", "businessType": "RETAIL_SHOP", "insuredValue": "300000.00",
                 "startDate": "2026-12-23", "annualPremium": "630.00", "validUntil": "2027-01-22", "status": "READY",
                 "createdAt": "%s", "createdBy": {"id": "agent-a", "name": "Agent A"}, "reviewReasons": [],
                 "issueBy": "2026-12-23", "canReview": false}
                """.formatted(id, quote.path("createdAt").asString())));
    }

    // R01_AC2

    @ParameterizedTest
    @CsvSource({
        "OFFICE,        10000.00,  150.00",
        "RETAIL_SHOP,  500000.00, 1050.00",
        "RETAIL_SHOP,  500000.01, 1155.00",
        "WORKSHOP,    2000000.00, 9900.00"
    })
    void R01_AC2_reference_amounts_are_exact(String type, String insuredValue, String premium) {
        JsonNode quote = api.created(request("Reference " + type, type, insuredValue, TODAY));

        assertThat(quote.path("annualPremium").asString()).isEqualTo(premium);
        assertThat(api.open(id(quote)).path("annualPremium").asString()).isEqualTo(premium);
    }

    @ParameterizedTest
    @ValueSource(strings = {"9999.99", "2000000.01", "0", "999999999.99"})
    void R01_AC3_a_value_outside_the_limits_is_rejected(String insuredValue) {
        long before = quotes();

        HttpResponse<String> response = api.create(request("Outside Office", "OFFICE", insuredValue, TODAY));

        JsonNode problem = problem(response, 422, "INSURED_VALUE_OUT_OF_RANGE");
        assertThat(problem.get("params")).isEqualTo(JSON.readTree("{\"min\":\"10000.00\",\"max\":\"2000000.00\"}"));
        assertThat(fieldsAndCodes(problem)).containsExactly("insuredValue OUT_OF_RANGE");
        assertThat(quotes()).isEqualTo(before);
    }

    // R01_AC7

    @Test
    void R01_AC6_an_unknown_id_is_not_found() {
        JsonNode problem = problem(api.get("/api/v1/quotes/" + UUID.randomUUID()), 404, "QUOTE_NOT_FOUND");

        assertThat(problem.path("errors").size()).isZero();
    }

    @Test
    void R01_AC7_reference_data_has_types_rates_and_limits_and_can_be_cached() {
        HttpResponse<String> response = api.get("/api/v1/reference-data");

        assertThat(response.statusCode()).as(response.body()).isEqualTo(200);
        assertThat(response.headers().allValues("Cache-Control")).containsExactly("max-age=300");
        assertThat(JSON.readTree(response.body())).isEqualTo(JSON.readTree("""
                {"businessTypes": [
                   {"code": "OFFICE", "name": "Office", "ratePerThousand": "1.20"},
                   {"code": "RETAIL_SHOP", "name": "Retail shop", "ratePerThousand": "2.10"},
                   {"code": "RESTAURANT", "name": "Restaurant", "ratePerThousand": "3.40"},
                   {"code": "WORKSHOP", "name": "Workshop", "ratePerThousand": "4.50"}],
                 "minInsuredValue": "10000.00", "maxInsuredValue": "2000000.00", "maxStartDaysAhead": 60,
                 "quoteValidityDays": 30, "businessTimeZone": "Europe/Madrid"}
                """));
    }

    private static String id(JsonNode quote) {
        return quote.path("id").asString();
    }

    private static long quotes() {
        return Long.parseLong(query("select count(*) as total from quote").getFirst().get("total"));
    }

    private static Map<String, String> row(String id) {
        List<Map<String, String>> rows = query(
                "select *, loading_applied::text as loading_applied, minimum_applied::text as minimum_applied"
                        + " from quote where id = ?::uuid", id);
        assertThat(rows).hasSize(1);
        return rows.getFirst();
    }

    private static List<Map<String, String>> query(String sql, String... parameters) {
        try (Connection connection = connect(); PreparedStatement statement = prepare(connection, sql, parameters);
                ResultSet result = statement.executeQuery()) {
            List<Map<String, String>> rows = new ArrayList<>();
            while (result.next()) {
                Map<String, String> row = new HashMap<>();
                for (int i = 1; i <= result.getMetaData().getColumnCount(); i++) {
                    row.put(result.getMetaData().getColumnLabel(i), result.getString(i));
                }
                rows.add(row);
            }
            return rows;
        } catch (SQLException e) {
            throw new AssertionError(sql, e);
        }
    }

    private static PreparedStatement prepare(Connection connection, String sql, String... parameters)
            throws SQLException {
        PreparedStatement statement = connection.prepareStatement(sql);
        for (int i = 0; i < parameters.length; i++) {
            statement.setString(i + 1, parameters[i]);
        }
        return statement;
    }

    private static Connection connect() throws SQLException {
        return DriverManager.getConnection(DATABASE.getJdbcUrl(), DATABASE.getUsername(), DATABASE.getPassword());
    }
}
