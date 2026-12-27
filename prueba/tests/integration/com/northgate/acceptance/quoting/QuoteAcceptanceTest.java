package com.northgate.acceptance.quoting;

import static com.northgate.acceptance.quoting.QuotingClient.JSON;
import static com.northgate.acceptance.quoting.QuotingClient.fieldsAndCodes;
import static com.northgate.acceptance.quoting.QuotingClient.problem;
import static com.northgate.acceptance.quoting.QuotingClient.request;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowable;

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
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.stream.Stream;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.MethodSource;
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

    @Test
    void R01_AC1_location_has_no_host_and_opens_the_same_body() {
        HttpResponse<String> created = api.create(request("Location Shop", "RETAIL_SHOP", "300000.00", TODAY));
        assertThat(created.statusCode()).as(created.body()).isEqualTo(201);
        JsonNode quote = JSON.readTree(created.body());

        List<String> location = created.headers().allValues("Location");
        assertThat(location).containsExactly("/api/v1/quotes/" + quote.path("id").asString());
        HttpResponse<String> opened = api.get(location.getFirst());
        assertThat(opened.statusCode()).isEqualTo(200);
        assertThat(JSON.readTree(opened.body())).isEqualTo(quote);
    }

    @Test
    void R01_AC1_ids_are_different_uuids_of_version_7_with_the_time_of_the_clock() {
        UUID first = UUID.fromString(
                api.created(request("Id Shop", "OFFICE", "10000.00", TODAY)).path("id").asString());
        UUID second = UUID.fromString(
                api.created(request("Id Shop", "OFFICE", "10000.00", TODAY)).path("id").asString());

        assertThat(first).isNotEqualTo(second);
        for (UUID id : List.of(first, second)) {
            assertThat(id.version()).isEqualTo(7);
            assertThat(id.variant()).isEqualTo(2);
            assertThat(id.getMostSignificantBits() >>> 16)
                    .isEqualTo(Instant.parse(TestClock.Replacement.NOW).toEpochMilli());
        }
    }

    @Test
    void R01_AC1_the_quote_is_stored_with_the_rates_it_used() {
        String loaded = id(api.created(request("Loaded Shop", "RETAIL_SHOP", "500000.01", TODAY)));
        String minimum = id(api.created(request("Minimum Office", "OFFICE", "10000.00", "2027-02-21")));

        assertThat(row(loaded)).containsAllEntriesOf(columns(
                "business_name", "Loaded Shop", "business_type", "RETAIL_SHOP", "insured_value", "500000.01",
                "annual_premium", "1155.00", "rate_per_thousand", "2.10", "loading_threshold", "500000.00",
                "loading_factor", "1.10", "minimum_premium", "150.00", "loading_applied", "true",
                "minimum_applied", "false", "start_date", "2026-12-23", "valid_until", "2027-01-22",
                "created_by_id", "agent-a", "created_by_name", "Agent A"));
        assertThat(row(minimum)).containsAllEntriesOf(columns(
                "annual_premium", "150.00", "rate_per_thousand", "1.20", "loading_applied", "false",
                "minimum_applied", "true", "start_date", "2027-02-21", "valid_until", "2027-01-22"));
    }

    @Test
    void R01_AC1_the_table_has_the_types_of_the_design_and_no_empty_columns() {
        List<Map<String, String>> found = query("""
                select column_name, data_type, character_maximum_length, numeric_precision, numeric_scale, is_nullable
                from information_schema.columns where table_name = 'quote'
                """);
        Map<String, String> types = new HashMap<>();
        for (Map<String, String> column : found) {
            String size = column.get("character_maximum_length") != null
                    ? "(" + column.get("character_maximum_length") + ")"
                    : "numeric".equals(column.get("data_type")) && column.get("numeric_precision") != null
                            ? "(" + column.get("numeric_precision") + "," + column.get("numeric_scale") + ")" : "";
            types.put(column.get("column_name"),
                    column.get("data_type") + size + ("NO".equals(column.get("is_nullable")) ? "" : " null"));
        }

        assertThat(types).containsAllEntriesOf(columns(
                "id", "uuid", "business_name", "character varying(200)", "business_type", "character varying(20)",
                "insured_value", "numeric(12,2)", "annual_premium", "numeric(12,2)",
                "loading_threshold", "numeric(12,2)", "minimum_premium", "numeric(12,2)",
                "rate_per_thousand", "numeric", "loading_factor", "numeric",
                "loading_applied", "boolean", "minimum_applied", "boolean", "start_date", "date",
                "valid_until", "date", "created_by_id", "character varying(255)",
                "created_by_name", "character varying(255)", "created_at", "timestamp with time zone",
                "version", "bigint"));
    }

    @ParameterizedTest
    @ValueSource(strings = {"insured_value", "annual_premium"})
    void R01_AC1_the_database_rejects_an_amount_that_is_not_positive(String column) {
        String id = id(api.created(request("Checked Office", "OFFICE", "10000.00", TODAY)));

        for (String amount : List.of("0", "-0.01")) {
            Throwable rejected = catchThrowable(
                    () -> update("update quote set " + column + " = " + amount + " where id = ?::uuid", id));
            assertThat(rejected).as("%s = %s", column, amount).isInstanceOfSatisfying(SQLException.class,
                    error -> assertThat(error.getSQLState()).as("check violation").isEqualTo("23514"));
        }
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

    // R01_AC3

    @ParameterizedTest
    @CsvSource({
        "10000.00,   10000.00",
        "10000,      10000.00",
        "10000.5,    10000.50",
        "2000000.00, 2000000.00"
    })
    void R01_AC3_a_value_at_the_limits_is_accepted_and_returned_with_two_decimals(String sent, String returned) {
        JsonNode quote = api.created(request("Limit Office", "OFFICE", sent, TODAY));

        assertThat(quote.path("insuredValue").asString()).isEqualTo(returned);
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

    // R01_AC4

    @ParameterizedTest
    @ValueSource(strings = {"2026-12-23", "2027-02-21"})
    void R01_AC4_the_first_and_last_start_date_are_accepted(String startDate) {
        JsonNode quote = api.created(request("Date Shop", "RETAIL_SHOP", "300000.00", startDate));

        assertThat(quote.path("startDate").asString()).isEqualTo(startDate);
        assertThat(quote.path("validUntil").asString()).isEqualTo("2027-01-22");
    }

    @ParameterizedTest
    @CsvSource({"2026-12-22, 300000.00", "2027-02-22, 300000.00", "2026-12-22, 5000", "2027-02-22, 5000"})
    void R01_AC4_another_start_date_is_rejected_before_the_value(String startDate, String insuredValue) {
        long before = quotes();

        HttpResponse<String> response = api.create(request("Date Shop", "RETAIL_SHOP", insuredValue, startDate));

        startDateOutOfRange(response, "2026-12-23", "2027-02-21");
        assertThat(quotes()).isEqualTo(before);
    }

    @Test
    void R01_AC4_today_is_the_date_in_madrid() {
        clock.set("2026-12-23T22:59:59.999Z");
        assertThat(api.created(request("Late Shop", "OFFICE", "10000.00", "2026-12-23")).path("validUntil").asString())
                .isEqualTo("2027-01-22");

        clock.set("2026-12-23T23:30:00Z");
        long before = quotes();
        startDateOutOfRange(api.create(request("Night Shop", "OFFICE", "10000.00", "2026-12-23")),
                "2026-12-24", "2027-02-22");
        assertThat(quotes()).isEqualTo(before);
        for (String startDate : List.of("2026-12-24", "2027-02-22")) {
            assertThat(api.created(request("Night Shop", "OFFICE", "10000.00", startDate)).path("validUntil").asString())
                    .isEqualTo("2027-01-23");
        }
    }

    // R01_AC5

    static Stream<Arguments> emptyFields() {
        return Stream.of("businessName", "businessType", "insuredValue", "startDate")
                .flatMap(field -> Stream.of("missing", "null", "", "   ").map(value -> Arguments.of(field, value)));
    }

    @ParameterizedTest(name = "{0} \"{1}\"")
    @MethodSource("emptyFields")
    void R01_AC5_an_empty_field_is_required(String field, String value) {
        Map<String, Object> request = request("Empty Shop", "RETAIL_SHOP", "300000.00", TODAY);
        switch (value) {
            case "missing" -> request.remove(field);
            case "null" -> request.put(field, null);
            default -> request.put(field, value);
        }

        assertInvalid(request, field + " REQUIRED");
    }

    static Stream<Arguments> wrongFields() {
        return Stream.of(
                Arguments.of("businessName", "n".repeat(201), "TOO_LONG"),
                Arguments.of("businessName", "  " + "n".repeat(201) + "  ", "TOO_LONG"),
                Arguments.of("businessName", "Bad\u0000Shop", "INVALID_FORMAT"),
                Arguments.of("businessName", "Bad\nShop", "INVALID_FORMAT"),
                Arguments.of("businessName", "Bad\u001fShop", "INVALID_FORMAT"),
                Arguments.of("businessName", "Bad\u007fShop", "INVALID_FORMAT"),
                Arguments.of("insuredValue", "300000.001", "INVALID_FORMAT"),
                Arguments.of("insuredValue", "300,000", "INVALID_FORMAT"),
                Arguments.of("insuredValue", "-1", "INVALID_FORMAT"),
                Arguments.of("insuredValue", "1e5", "INVALID_FORMAT"),
                Arguments.of("insuredValue", "1000000000", "INVALID_FORMAT"),
                Arguments.of("businessType", "BAKERY", "INVALID_VALUE"),
                Arguments.of("businessType", "office", "INVALID_VALUE"),
                Arguments.of("startDate", "2027-02-30", "INVALID_VALUE"),
                Arguments.of("startDate", "23/12/2026", "INVALID_VALUE"));
    }

    @ParameterizedTest(name = "{index} {0} {2}")
    @MethodSource("wrongFields")
    void R01_AC5_a_wrong_field_has_its_code(String field, String value, String code) {
        Map<String, Object> request = request("Wrong Shop", "RETAIL_SHOP", "300000.00", TODAY);
        request.put(field, value);

        assertInvalid(request, field + " " + code);
    }

    @ParameterizedTest
    @ValueSource(strings = {"600,000.00", "600.000,00", "600000,00", "600 000", "€600000", " 600,000.00 ", "\u00a0600000", "600000\u00a0"})
    void S31_AC5_an_amount_with_separators_or_a_sign_is_never_corrected(String value) {
        assertInvalid(request("Separators Shop", "RETAIL_SHOP", value, TODAY), "insuredValue INVALID_FORMAT");
    }

    @ParameterizedTest
    @CsvSource(ignoreLeadingAndTrailingWhitespace = false,
            value = {" 600000 ,600000.00", "600000.5  ,600000.50", "   2000000.00,2000000.00"})
    void S31_AC5_spaces_around_the_amount_do_not_count(String sent, String stored) {
        JsonNode quote = api.created(request("Spaces Shop", "RETAIL_SHOP", sent, TODAY));

        assertThat(quote.path("insuredValue").asString()).isEqualTo(stored);
        assertThat(row(id(quote))).containsEntry("insured_value", stored);
    }

    @Test
    void S31_AC5_an_amount_outside_the_limits_keeps_its_error_with_spaces_around_it() {
        long before = quotes();

        problem(api.create(request("Outside Office", "OFFICE", " 9999.99 ", TODAY)), 422, "INSURED_VALUE_OUT_OF_RANGE");

        assertThat(quotes()).isEqualTo(before);
    }

    @Test
    void R01_AC5_all_wrong_fields_come_in_one_answer() {
        assertInvalid(Map.of(), "businessName REQUIRED", "businessType REQUIRED", "insuredValue REQUIRED",
                "startDate REQUIRED");
        assertInvalid(request("n".repeat(201), "BAKERY", "1e5", "2027-02-30"), "businessName TOO_LONG",
                "businessType INVALID_VALUE", "insuredValue INVALID_FORMAT", "startDate INVALID_VALUE");
    }

    @Test
    void R01_AC5_a_name_of_200_characters_is_stored_without_the_outer_spaces() {
        String name = "Ñandú & Söhne " + "n".repeat(186);
        assertThat(name).hasSize(200);

        JsonNode quote = api.created(request("  " + name + "  ", "RETAIL_SHOP", "300000.00", TODAY));

        assertThat(quote.path("businessName").asString()).isEqualTo(name);
        assertThat(row(id(quote))).containsEntry("business_name", name);
    }

    // R01_AC6

    @ParameterizedTest
    @CsvSource({
        "2027-01-22T08:00:00Z, READY",
        "2027-01-22T22:59:59Z, READY",
        "2027-01-22T23:00:00Z, EXPIRED",
        "2027-01-23T08:00:00Z, EXPIRED"
    })
    void R01_AC6_a_quote_expires_after_its_last_valid_day(String now, String status) {
        JsonNode created = api.created(request("Expiring Shop", "RETAIL_SHOP", "300000.00", "2027-02-01"));

        clock.set(now);

        JsonNode opened = api.open(id(created));
        assertThat(opened.path("status").asString()).isEqualTo(status);
        assertThat(opened.path("validUntil").asString()).isEqualTo("2027-01-22");
        assertThat(opened.path("createdAt")).isEqualTo(created.path("createdAt"));
    }

    @Test
    void R01_AC6_an_opened_quote_shows_what_was_stored_and_calculates_nothing_again() throws SQLException {
        String id = id(api.created(request("Old Shop", "RETAIL_SHOP", "300000.00", TODAY)));
        // As if it had been created with other rates, another validity and by another agent.
        update("""
                update quote set annual_premium = 777.77, rate_per_thousand = 2.5925, valid_until = '2027-03-01',
                start_date = '2026-01-15', created_by_id = 'agent-z', created_by_name = 'Agent Z' where id = ?::uuid
                """, id);

        JsonNode quote = api.open(id);

        assertThat(quote.path("annualPremium").asString()).isEqualTo("777.77");
        assertThat(quote.path("validUntil").asString()).isEqualTo("2027-03-01");
        assertThat(quote.path("startDate").asString()).isEqualTo("2026-01-15");
        assertThat(quote.path("createdBy")).isEqualTo(JSON.readTree("{\"id\":\"agent-z\",\"name\":\"Agent Z\"}"));
    }

    @Test
    void R01_AC6_an_unknown_id_is_not_found() {
        JsonNode problem = problem(api.get("/api/v1/quotes/" + UUID.randomUUID()), 404, "QUOTE_NOT_FOUND");

        assertThat(problem.path("errors").size()).isZero();
    }

    @Test
    void R01_AC6_an_id_that_is_not_a_uuid_is_invalid() {
        JsonNode problem = problem(api.get("/api/v1/quotes/not-a-uuid"), 400, "VALIDATION_FAILED");

        assertThat(fieldsAndCodes(problem)).containsExactly("quoteId INVALID_VALUE");
    }

    // R01_AC7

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

    @Test
    void R01_AC7_quotes_and_their_errors_are_never_cached() {
        HttpResponse<String> created = api.create(request("Private Shop", "RETAIL_SHOP", "300000.00", TODAY));
        assertThat(created.statusCode()).as(created.body()).isEqualTo(201);
        String id = id(JSON.readTree(created.body()));

        Map<Integer, HttpResponse<String>> responses = new LinkedHashMap<>();
        responses.put(201, created);
        responses.put(200, api.get("/api/v1/quotes/" + id));
        responses.put(400, api.create(Map.of()));
        responses.put(404, api.get("/api/v1/quotes/" + UUID.randomUUID()));
        responses.put(422, api.create(request("Private Shop", "RETAIL_SHOP", "1.00", TODAY)));

        responses.forEach((status, response) -> {
            assertThat(response.statusCode()).as(response.body()).isEqualTo(status);
            assertThat(response.headers().allValues("Cache-Control")).as("status %s", status)
                    .containsExactly("no-store");
        });
    }

    // Helpers

    private void assertInvalid(Map<String, Object> request, String... fieldsAndCodes) {
        long before = quotes();

        JsonNode problem = problem(api.create(request), 400, "VALIDATION_FAILED");

        assertThat(fieldsAndCodes(problem)).containsExactly(fieldsAndCodes);
        assertThat(quotes()).isEqualTo(before);
    }

    private static void startDateOutOfRange(HttpResponse<String> response, String min, String max) {
        JsonNode problem = problem(response, 422, "START_DATE_OUT_OF_RANGE");
        assertThat(problem.get("params")).isEqualTo(JSON.valueToTree(Map.of("min", min, "max", max)));
        assertThat(fieldsAndCodes(problem)).containsExactly("startDate OUT_OF_RANGE");
    }

    private static String id(JsonNode quote) {
        return quote.path("id").asString();
    }

    private static Map<String, String> columns(String... namesAndValues) {
        Map<String, String> columns = new LinkedHashMap<>();
        for (int i = 0; i < namesAndValues.length; i += 2) {
            columns.put(namesAndValues[i], namesAndValues[i + 1]);
        }
        return columns;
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

    private static void update(String sql, String id) throws SQLException {
        try (Connection connection = connect(); PreparedStatement statement = prepare(connection, sql, id)) {
            assertThat(statement.executeUpdate()).isEqualTo(1);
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
