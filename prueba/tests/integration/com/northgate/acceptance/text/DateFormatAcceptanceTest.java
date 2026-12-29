package com.northgate.acceptance.text;

import static com.northgate.acceptance.text.TextApi.newKey;
import static com.northgate.acceptance.text.TextApi.outcome;
import static org.assertj.core.api.Assertions.assertThat;

import com.northgate.acceptance.Postgres;
import com.northgate.acceptance.Tokens;
import com.northgate.acceptance.text.TextApi.Place;
import com.northgate.app.NorthgateApplication;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.SpringBootTest.WebEnvironment;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Primary;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.testcontainers.postgresql.PostgreSQLContainer;

/**
 * The format of a date in the five requests that have one (S55). The running API on 23 December 2026, with a database of its own. The
 * policies start on that day and end on 22 December 2027.
 */
@SpringBootTest(
        classes = {NorthgateApplication.class, DateFormatAcceptanceTest.FixedClock.class},
        webEnvironment = WebEnvironment.RANDOM_PORT)
class DateFormatAcceptanceTest {

    /** A day that does not exist, or a text that is not a date as {@code 2027-01-31}. */
    private static final List<String> WRONG = List.of("2027-02-29", "2027-13-01", "2027-2-03", "20270203", "+12027-02-03", "-2027-02-03",
            "2027-02-03T00:00", " 2027-02-03");

    private static final PostgreSQLContainer DATABASE = Postgres.create();
    private static final HttpClient HTTP = HttpClient.newHttpClient();

    /** What each request needs, and a day that it accepts. */
    enum Dated {
        QUOTE(Place.NAME, "/quotes", "startDate", "START_DATE_OUT_OF_RANGE", "2026-12-24", """
                {"businessName": "Dated Shop", "businessType": "RETAIL_SHOP", "insuredValue": "300000.00", "startDate": "%s"}"""),
        ENDORSEMENT(Place.ENDORSEMENT, "/policies/{id}/endorsements", "effectiveDate", "EFFECTIVE_DATE_OUT_OF_RANGE", "2027-06-24", """
                {"insuredValue": "700000.00", "effectiveDate": "%s", "reason": "New stock"}"""),
        CANCELLATION(Place.CANCELLATION, "/policies/{id}/cancellation", "effectiveDate", "EFFECTIVE_DATE_OUT_OF_RANGE", "2027-06-24", """
                {"effectiveDate": "%s", "reason": "Shop closed"}"""),
        ENDORSEMENT_PREVIEW(Place.ENDORSEMENT_PREVIEW, "/policies/{id}/endorsements/preview", "effectiveDate",
                "EFFECTIVE_DATE_OUT_OF_RANGE", "2027-06-24", ENDORSEMENT.body),
        CANCELLATION_PREVIEW(Place.CANCELLATION_PREVIEW, "/policies/{id}/cancellation/preview", "effectiveDate",
                "EFFECTIVE_DATE_OUT_OF_RANGE", "2027-06-24", CANCELLATION.body);

        final Place place;
        final String path;
        final String field;
        final String outOfRange;
        final String accepted;
        final String body;

        Dated(Place place, String path, String field, String outOfRange, String accepted, String body) {
            this.place = place;
            this.path = path;
            this.field = field;
            this.outOfRange = outOfRange;
            this.accepted = accepted;
            this.body = body;
        }

        boolean stores() {
            return this != ENDORSEMENT_PREVIEW && this != CANCELLATION_PREVIEW;
        }
    }

    @LocalServerPort
    int port;

    @DynamicPropertySource
    static void database(DynamicPropertyRegistry registry) {
        DATABASE.start();
        registry.add("spring.datasource.url", DATABASE::getJdbcUrl);
        registry.add("spring.datasource.username", DATABASE::getUsername);
        registry.add("spring.datasource.password", DATABASE::getPassword);
    }

    @AfterAll
    static void stop() {
        DATABASE.stop();
    }

    @ParameterizedTest
    @EnumSource(Dated.class)
    void S55_AC2_only_a_day_that_exists_written_as_the_contract_says_is_a_date(Dated request) {
        TextApi api = new TextApi(port, DATABASE);
        String target = api.newTarget(request.place);
        String before = api.totals();
        Map<String, String> expected = new LinkedHashMap<>();
        WRONG.forEach(date -> expected.put(date, "400 VALIDATION_FAILED [" + request.field + " INVALID_VALUE]"));
        // The format is accepted, and the day is not in the range.
        expected.put("2028-02-29", "422 " + request.outOfRange + " [" + request.field + " OUT_OF_RANGE]");

        Map<String, String> answers = new LinkedHashMap<>();
        for (String date : expected.keySet()) {
            answers.put(date, outcome(send(request, target, date)));
        }

        assertThat(answers).isEqualTo(expected);
        assertThat(api.totals()).as("quotes, reviews, versions, movements and keys").isEqualTo(before);

        // The same request with a day in the range is accepted, and the totals see what it stores.
        assertThat(outcome(send(request, target, request.accepted))).isEqualTo("accepted");
        assertThat(!api.totals().equals(before)).as("something is stored").isEqualTo(request.stores());
    }

    private HttpResponse<String> send(Dated request, String target, String date) {
        HttpRequest.Builder builder = HttpRequest
                .newBuilder(URI.create("http://localhost:" + port + "/api/v1" + request.path.replace("{id}", target)))
                .timeout(Duration.ofSeconds(20)).header("Authorization", Tokens.agentA()).header("Content-Type", "application/json");
        if (request.stores()) {
            builder.header("Idempotency-Key", newKey());
        }
        if (request != Dated.QUOTE) {
            // The policy has one endorsement.
            builder.header("If-Match", "\"1\"");
        }
        return HTTP.sendAsync(builder.POST(HttpRequest.BodyPublishers.ofString(request.body.formatted(date))).build(),
                HttpResponse.BodyHandlers.ofString()).join();
    }

    /** Not a {@code @Configuration}: the application scans com.northgate and must not find it in other tests. */
    static class FixedClock {

        @Bean
        @Primary
        Clock fixedClock() {
            return Clock.fixed(Instant.parse("2026-12-23T09:15:30Z"), ZoneOffset.UTC);
        }
    }
}
