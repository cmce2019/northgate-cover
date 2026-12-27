package com.northgate.acceptance.policy;

import static com.northgate.acceptance.policy.CancellationClient.Cancellation.CLOSED;
import static com.northgate.acceptance.policy.EndorsementClient.Change.FIRST;
import static com.northgate.acceptance.policy.EndorsementClient.endorsed;
import static com.northgate.acceptance.policy.EndorsementClient.etag;
import static com.northgate.acceptance.policy.PolicyClient.JSON;
import static com.northgate.acceptance.policy.PolicyClient.body;
import static com.northgate.acceptance.policy.PolicyClient.fieldsAndCodes;
import static com.northgate.acceptance.policy.PolicyClient.issued;
import static com.northgate.acceptance.policy.PolicyClient.newKey;
import static com.northgate.acceptance.policy.PolicyClient.problem;
import static com.northgate.acceptance.policy.PreviewClient.Kind.CANCELLATION;
import static com.northgate.acceptance.policy.PreviewClient.Kind.ENDORSEMENT;
import static org.assertj.core.api.Assertions.assertThat;

import com.northgate.acceptance.RequestLines;
import com.northgate.acceptance.Tokens;
import com.northgate.acceptance.TransactionLines;
import com.northgate.acceptance.policy.CancellationClient.Cancellation;
import com.northgate.acceptance.policy.EndorsementClient.Change;
import com.northgate.acceptance.policy.PreviewClient.Kind;
import com.northgate.app.NorthgateApplication;
import java.net.http.HttpResponse;
import java.sql.SQLException;
import java.time.Duration;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.stream.Stream;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.EnumSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.SpringBootTest.WebEnvironment;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.node.ObjectNode;

/**
 * The money of a change before it is saved (S23). The running API with its delivered configuration, from 23 December
 * 2026, and a database of its own. Uses only HTTP and SQL.
 */
@SpringBootTest(
        classes = {NorthgateApplication.class, PolicyClock.Replacement.class},
        webEnvironment = WebEnvironment.RANDOM_PORT)
@ExtendWith(OutputCaptureExtension.class)
class PreviewChangeAcceptanceTest {

    private static final String TODAY = "2026-12-23";
    private static final PolicyDatabase DATABASE = new PolicyDatabase();

    @LocalServerPort
    int port;

    @Autowired
    PolicyClock clock;

    private PolicyClient policies;
    private EndorsementClient endorsements;
    private CancellationClient cancellations;
    private PreviewClient previews;

    @DynamicPropertySource
    static void database(DynamicPropertyRegistry registry) {
        DATABASE.properties().forEach((name, value) -> registry.add(name, () -> value));
    }

    @BeforeEach
    void start() {
        clock.set(PolicyClock.START);
        policies = new PolicyClient(port);
        endorsements = new EndorsementClient(port);
        cancellations = new CancellationClient(port);
        previews = new PreviewClient(port);
    }

    // S23_AC1

    @Test
    void S23_AC1_gives_the_money_of_an_endorsement() {
        HttpResponse<String> response = previews.endorsement(policyP("Preview Shop"), 0, FIRST);

        assertThat(response.statusCode()).as(response.body()).isEqualTo(200);
        assertThat(response.headers().firstValue("Content-Type").orElse("")).startsWith("application/json");
        assertThat(response.headers().allValues("Cache-Control")).containsExactly("no-store");
        // The whole body: no field more.
        assertThat(body(response)).isEqualTo(JSON.readTree("""
                {"effectiveDate": "2027-06-24", "daysRemaining": 182, "daysInTerm": 365,
                 "before": {"insuredValue": "300000.00", "annualPremium": "630.00"},
                 "after": {"insuredValue": "600000.00", "annualPremium": "1386.00"},
                 "amount": "376.96"}
                """));
    }

    /** The rows of R03_AC2. S23_AC3: the change that follows saves exactly the amount of its preview. */
    @ParameterizedTest
    @CsvSource({
        "RETAIL_SHOP, 300000.00,  630.00, 600000.00, 2027-06-24, 182, 1386.00,  376.96",
        "RETAIL_SHOP, 600000.00, 1386.00, 300000.00, 2027-06-24, 182,  630.00, -376.96",
        "OFFICE,       10000.00,  150.00,  20000.00, 2027-06-24, 182,  150.00,    0.00",
        "RESTAURANT,  300000.00, 1020.00, 500004.00, 2026-12-24, 364, 1870.01,  847.68",
        // The first and the last day of the term.
        "RETAIL_SHOP, 300000.00,  630.00, 600000.00, 2026-12-23, 365, 1386.00,  756.00",
        "RETAIL_SHOP, 300000.00,  630.00, 600000.00, 2027-12-22,   1, 1386.00,    2.07"
    })
    void S23_AC1_S23_AC3_the_endorsement_saves_the_amount_of_its_preview(String type, String from, String oldPremium,
            String to, String date, int days, String newPremium, String amount) {
        String id = id(policies.issued(policies.quote("Previewed " + type, type, from, TODAY)));

        assertEndorsesAsPreviewed(id, 0, new Change(to, date, "Other value"),
                endorsementPreview(date, days, 365, from, oldPremium, to, newPremium, amount));
    }

    /** "Before" is the newest version, also when it is not in force yet. */
    @Test
    void S23_AC1_S23_AC3_each_endorsement_of_a_policy_with_several_saves_the_amount_of_its_preview() {
        endorsedThreeTimes("Several Changes Shop");
    }

    @Test
    void S23_AC1_a_term_with_a_leap_day_has_366_days() {
        clock.set("2027-03-01T09:00:00Z");
        String id = id(policies.issued(policies.retailQuote("Leap Shop", "2027-03-01")));

        // 756.00 x 183 / 366.
        assertEndorsesAsPreviewed(id, 0, FIRST.on("2027-08-31"), endorsementPreview(
                "2027-08-31", 183, 366, "300000.00", "630.00", "600000.00", "1386.00", "378.00"));
        // Of the premium in force on the 29th: 1386.00 x 1 / 366.
        assertCancelsAsPreviewed(id, 1, "2028-02-29", cancellationPreview(
                "2028-02-29", 1, 366, "2028-02-28", "-3.79", List.of(), "-3.79"));
    }

    @Test
    void S23_AC1_a_value_without_decimals_and_a_reason_with_spaces_are_read_as_in_the_change() {
        String id = policyP("Text Shop");

        assertEndorsesAsPreviewed(id, 0, FIRST.withValue("600000").because("  New stock:\r\n\t- shelves  "),
                endorsementPreview("2027-06-24", 182, 365, "300000.00", "630.00", "600000.00", "1386.00", "376.96"));
    }

    // S23_AC2, and S23_AC3 for each case

    @Test
    void S23_AC2_S23_AC3_a_cancellation_without_a_reversal() {
        assertCancelsAsPreviewed(policyP2("Closed Shop"), 1, "2027-09-14", cancellationPreview(
                "2027-09-14", 100, 365, "2027-09-13", "-379.73", List.of(), "-379.73"));
    }

    @Test
    void S23_AC2_S23_AC3_a_cancellation_that_reverses_an_endorsement() {
        assertCancelsAsPreviewed(policyP2("Reversed Shop"), 1, "2027-06-06", cancellationPreview(
                "2027-06-06", 200, 365, "2027-06-05", "-345.21", List.of(reversal("2027-06-24", "-376.96")), "-722.17"));
    }

    @Test
    void S23_AC2_S23_AC3_a_cancellation_that_reverses_two_endorsements_newest_first() {
        assertCancelsAsPreviewed(endorsedTwice("Twice Reversed Shop"), 2, "2027-06-06", cancellationPreview(
                "2027-06-06", 200, 365, "2027-06-05", "-345.21",
                List.of(reversal("2027-09-14", "207.12"), reversal("2027-06-24", "-376.96")), "-515.05"));
    }

    /** The endorsement of that day is not reversed, so its premium is the one that is refunded. */
    @Test
    void S23_AC2_S23_AC3_a_cancellation_from_the_day_of_an_endorsement() {
        assertCancelsAsPreviewed(endorsedTwice("Same Day Shop"), 2, "2027-06-24", cancellationPreview(
                "2027-06-24", 182, 365, "2027-06-23", "-691.10", List.of(reversal("2027-09-14", "207.12")), "-483.98"));
    }

    @Test
    void S23_AC2_S23_AC3_a_cancellation_from_the_term_start_has_no_last_day_with_cover() {
        assertCancelsAsPreviewed(policyP("Never Covered Shop"), 0, TODAY, cancellationPreview(
                TODAY, 365, 365, null, "-630.00", List.of(), "-630.00"));
    }

    @Test
    void S23_AC2_S23_AC3_a_policy_with_several_changes_cancelled_from_its_first_day() {
        assertCancelsAsPreviewed(endorsedThreeTimes("Everything Reversed Shop"), 3, TODAY, cancellationPreview(
                TODAY, 365, 365, null, "-630.00", List.of(reversal("2027-09-14", "270.41"),
                        reversal("2027-06-24", "-115.18"), reversal("2027-06-24", "-376.96")), "-851.73"));
    }

    @Test
    void S23_AC2_S23_AC3_a_policy_that_has_not_started_is_cancelled_from_its_first_day() {
        String id = id(policies.issued(policies.retailQuote("Future Shop", "2027-01-10")));

        assertCancelsAsPreviewed(id, 0, "2027-01-10", cancellationPreview(
                "2027-01-10", 365, 365, null, "-630.00", List.of(), "-630.00"));
    }

    @Test
    void S23_AC2_S23_AC3_a_cancellation_from_the_last_day() {
        assertCancelsAsPreviewed(policyP("Last Day Shop"), 0, "2027-12-22", cancellationPreview(
                "2027-12-22", 1, 365, "2027-12-21", "-1.73", List.of(), "-1.73"));
    }

    /** An endorsement without money is reversed too, without a sign. */
    @Test
    void S23_AC2_S23_AC3_a_cancellation_that_reverses_an_endorsement_of_zero() {
        String id = id(policies.issued(policies.quote("Zero Shop", "OFFICE", "10000.00", TODAY)));
        endorsed(endorsements.endorse(id, 0, FIRST.withValue("20000.00")));

        assertCancelsAsPreviewed(id, 1, "2027-06-06", cancellationPreview(
                "2027-06-06", 200, 365, "2027-06-05", "-82.19", List.of(reversal("2027-06-24", "0.00")), "-82.19"));
    }

    // S23_AC3

    @Test
    void S23_AC3_ten_previews_of_each_kind_change_nothing() {
        String id = policyP2("Untouched Shop");
        HttpResponse<String> opened = policies.get("/api/v1/policies/" + id);
        Map<String, List<Map<String, String>>> stored = tables();

        for (int i = 0; i < 10; i++) {
            Change change = FIRST.withValue((700000 + i) + ".00");
            assertThat(previewed(previews.endorsement(id, 1, change)).path("after").path("insuredValue").asString())
                    .isEqualTo(change.insuredValue());
            assertThat(previewed(previews.cancellation(id, 1, CLOSED.on("2027-06-06"))).path("total").asString())
                    .isEqualTo("-722.17");
        }

        // Every column of every row. PostgreSQL changes xmin when something writes a row again, also with the same values.
        assertThat(tables()).isEqualTo(stored);
        HttpResponse<String> after = policies.get("/api/v1/policies/" + id);
        assertThat(after.body()).isEqualTo(opened.body());
        assertThat(after.headers().allValues("ETag")).containsExactly("\"1\"");
    }

    @Test
    void S23_AC3_the_preview_of_one_change_does_not_affect_the_other() {
        String id = policyP2("Changed Mind Shop");

        previewed(previews.cancellation(id, 1, CLOSED.on("2027-06-06")));

        assertThat(policies.openPolicy(id).path("status").asString()).isEqualTo("ACTIVE");
        assertEndorsesAsPreviewed(id, 1, FIRST.withValue("700000.00"), endorsementPreview(
                "2027-06-24", 182, 365, "600000.00", "1386.00", "700000.00", "1617.00", "115.18"));
    }

    /** The change has its place and waits for the lock of the row, which a preview does not need. */
    @Test
    void S23_AC3_previews_during_a_change_neither_wait_for_it_nor_touch_it() throws Exception {
        String id = policyP("Busy Shop");
        CompletableFuture<HttpResponse<String>> change;
        List<HttpResponse<String>> answers = new ArrayList<>();
        try (RowLock _ = RowLock.ofPolicy(DATABASE, id)) {
            change = endorsements.endorseLater(id, newKey(), 0, FIRST);
            waitForTheLock(1);
            // Less than the 3 s that the change waits.
            long limit = System.nanoTime() + Duration.ofMillis(2_000).toNanos();
            for (int i = 0; i < 5; i++) {
                answers.add(previews.endorsement(id, 0, FIRST.withValue("700000.00")));
                answers.add(previews.cancellation(id, 0, CLOSED));
            }
            assertThat(System.nanoTime()).as("the previews did not wait for the lock").isLessThan(limit);
            assertThat(change).as("the change still waits").isNotDone();
        }

        for (int i = 0; i < 10; i += 2) {
            assertThat(previewed(answers.get(i)).path("amount").asString()).isEqualTo("492.15");
            assertThat(previewed(answers.get(i + 1)).path("total").asString()).isEqualTo("-172.60");
        }
        endorsed(change.join());
        assertOnlyTheFirstChange(id);
    }

    /** Nothing makes them wait, so each preview comes before or after the change. */
    @Test
    void S23_AC3_a_change_and_previews_sent_together_save_only_the_change() {
        for (int round = 0; round < 5; round++) {
            String id = policyP("Together Shop " + round);
            List<CompletableFuture<HttpResponse<String>>> asked = new ArrayList<>();
            asked.add(previews.endorsementLater(id, 0, FIRST.withValue("700000.00")));
            CompletableFuture<HttpResponse<String>> change = endorsements.endorseLater(id, newKey(), 0, FIRST);
            for (int i = 0; i < 3; i++) {
                asked.add(previews.endorsementLater(id, 0, FIRST.withValue("700000.00")));
            }

            endorsed(change.join());
            for (CompletableFuture<HttpResponse<String>> preview : asked) {
                if (preview.join().statusCode() == 200) {
                    assertThat(body(preview.join()).path("amount").asString()).isEqualTo("492.15");
                } else {
                    problem(preview.join(), 412, "POLICY_CHANGED");
                }
            }
            assertOnlyTheFirstChange(id);
        }
    }

    // S23_AC4

    @ParameterizedTest
    @EnumSource(Kind.class)
    void S23_AC4_if_match_is_required_and_only_the_exact_current_etag_is_accepted(Kind kind) {
        String id = policyP2("Header Shop");
        String body = bodyOf(kind);

        assertRejectedAsTheChange(kind, id, null, body, 428, "IF_MATCH_REQUIRED");
        for (String ifMatch : List.of("\"0\"", "0", "1", "W/\"1\"", "*", "\"9\"", "", "\"01\"", "\"one\"",
                "\"99999999999999999999\"")) {
            assertRejectedAsTheChange(kind, id, ifMatch, body, 412, "POLICY_CHANGED");
        }
        previewed(previews.preview(kind, id, null, "\"1\"", body));
    }

    @Test
    void S31_AC5_the_preview_takes_the_same_amounts_as_the_endorsement() {
        String id = policyP("Spaces Preview Shop");
        for (String value : List.of("600,000.00", "600.000,00", "600000,00", "600 000", "€600000",
                "\u00a0600000")) {
            assertInvalid(ENDORSEMENT, id, json(bodyOf(ENDORSEMENT)).put("insuredValue", value), "insuredValue INVALID_FORMAT");
        }

        JsonNode preview = previewed(previews.preview(ENDORSEMENT, id, null, "\"0\"",
                JSON.writeValueAsString(json(bodyOf(ENDORSEMENT)).put("insuredValue", " 600000 "))));

        assertThat(preview.path("after").path("insuredValue").asString()).isEqualTo("600000.00");
    }

    @ParameterizedTest
    @EnumSource(Kind.class)
    void S23_AC4_each_wrong_field_is_named_also_the_reason(Kind kind) {
        String id = policyP("Wrong Fields Shop");
        List<String> fields = kind == ENDORSEMENT
                ? List.of("insuredValue", "effectiveDate", "reason") : List.of("effectiveDate", "reason");
        for (String field : fields) {
            ObjectNode missing = json(bodyOf(kind));
            missing.remove(field);
            ObjectNode empty = json(bodyOf(kind));
            empty.putNull(field);
            for (ObjectNode wrong : List.of(missing, empty, json(bodyOf(kind)).put(field, ""), json(bodyOf(kind)).put(field, "  "))) {
                assertInvalid(kind, id, wrong, field + " REQUIRED");
            }
        }
        assertInvalid(kind, id, json("{}"), fields.stream().map(field -> field + " REQUIRED").toArray(String[]::new));
        assertInvalid(kind, id, json(bodyOf(kind)).put("reason", "r".repeat(501)), "reason TOO_LONG");
        assertInvalid(kind, id, json(bodyOf(kind)).put("reason", "Shop\u0007closed"), "reason INVALID_FORMAT");
        assertInvalid(kind, id, json(bodyOf(kind)).put("effectiveDate", "2027-02-30"), "effectiveDate INVALID_VALUE");
        assertInvalid(kind, id, json(bodyOf(kind)).put("effectiveDate", "24/06/2027"), "effectiveDate INVALID_VALUE");
        if (kind == ENDORSEMENT) {
            for (String value : List.of("600000.001", "600,000", "-1", "1e5")) {
                assertInvalid(kind, id, json(bodyOf(kind)).put("insuredValue", value), "insuredValue INVALID_FORMAT");
            }
        }
        previewed(previews.preview(kind, id, null, "\"0\"",
                JSON.writeValueAsString(json(bodyOf(kind)).put("reason", " " + "r".repeat(500) + " "))));
    }

    @ParameterizedTest
    @EnumSource(Kind.class)
    void S23_AC4_requests_that_nothing_can_read_get_the_answer_of_the_change(Kind kind) {
        String id = policyP("Unreadable Shop");

        assertRejectedAsTheChange(kind, id, "\"0\"", "{", 400, "MALFORMED_REQUEST");
        assertRejectedAsTheChange(kind, "abc", "\"0\"", bodyOf(kind), 400, "VALIDATION_FAILED");
    }

    @ParameterizedTest
    @CsvSource({
        "ENDORSEMENT,  2026-12-23, 2026-12-22, 2026-12-23, 2027-12-22",
        "ENDORSEMENT,  2026-12-23, 2027-12-23, 2026-12-23, 2027-12-22",
        "ENDORSEMENT,  2027-03-01, 2027-02-28, 2027-03-01, 2027-12-22",
        "CANCELLATION, 2026-12-23, 2026-12-22, 2026-12-23, 2027-12-22",
        "CANCELLATION, 2026-12-23, 2027-12-23, 2026-12-23, 2027-12-22",
        "CANCELLATION, 2027-03-01, 2027-02-28, 2027-03-01, 2027-12-22"
    })
    void S23_AC4_a_date_outside_the_limits_is_rejected(Kind kind, String today, String date, String min, String max) {
        String id = policyP("Outside Shop");
        clock.set(today + "T09:00:00Z");

        JsonNode problem = assertRejectedAsTheChange(kind, id, "\"0\"", bodyOf(kind, date), 422, "EFFECTIVE_DATE_OUT_OF_RANGE");

        assertThat(problem.get("params")).isEqualTo(JSON.valueToTree(Map.of("min", min, "max", max)));
        assertThat(fieldsAndCodes(problem)).containsExactly("effectiveDate OUT_OF_RANGE");
    }

    /** At 23:30 UTC the 24th has started in Madrid. */
    @Test
    void S23_AC4_today_is_the_date_in_madrid() {
        String id = policyP("Midnight Shop");
        clock.set("2026-12-23T23:30:00Z");

        for (Kind kind : Kind.values()) {
            JsonNode problem = assertRejectedAsTheChange(
                    kind, id, "\"0\"", bodyOf(kind, "2026-12-23"), 422, "EFFECTIVE_DATE_OUT_OF_RANGE");
            assertThat(problem.path("params").path("min").asString()).isEqualTo("2026-12-24");
        }
        assertThat(previewed(previews.endorsement(id, 0, FIRST.on("2026-12-24"))).path("amount").asString()).isEqualTo("753.93");
    }

    @Test
    void S23_AC4_the_rules_of_the_insured_value_and_of_the_latest_change() {
        String id = policyP2("Value Shop");

        JsonNode before = assertRejectedAsTheChange(ENDORSEMENT, id, "\"1\"",
                FIRST.withValue("300000.00").on("2027-06-23").json(), 422, "CHANGE_BEFORE_LATEST");
        assertThat(before.get("params")).isEqualTo(JSON.readTree("{\"latest\": \"2027-06-24\"}"));
        assertThat(fieldsAndCodes(before)).containsExactly("effectiveDate INVALID_VALUE");
        JsonNode same = assertRejectedAsTheChange(
                ENDORSEMENT, id, "\"1\"", FIRST.withValue("600000").json(), 422, "INSURED_VALUE_UNCHANGED");
        assertThat(fieldsAndCodes(same)).containsExactly("insuredValue INVALID_VALUE");
        for (String value : List.of("9999.99", "2000000.01")) {
            JsonNode outside = assertRejectedAsTheChange(
                    ENDORSEMENT, id, "\"1\"", FIRST.withValue(value).json(), 422, "INSURED_VALUE_OUT_OF_RANGE");
            assertThat(outside.get("params")).isEqualTo(JSON.readTree("{\"min\": \"10000.00\", \"max\": \"2000000.00\"}"));
        }
        // The limits themselves: 150.00 - 1386.00 and 4620.00 - 1386.00, for 182 of 365 days.
        assertThat(previewed(previews.endorsement(id, 1, FIRST.withValue("10000.00"))).path("amount").asString())
                .isEqualTo("-616.31");
        assertThat(previewed(previews.endorsement(id, 1, FIRST.withValue("2000000.00"))).path("amount").asString())
                .isEqualTo("1612.57");
    }

    /** One request with everything wrong. Each step corrects what the step before was rejected for. */
    @Test
    void S23_AC4_the_first_rule_that_is_broken_is_the_answer() throws SQLException {
        String id = policyP2("Everything Wrong Shop");
        String unknown = UUID.randomUUID().toString();
        // Before today, before the latest change, and the same value.
        Change wrong = FIRST.on("2026-12-22");
        clock.set("2027-12-23T09:00:00Z");
        DATABASE.execute("update policy set cancelled_from = '2026-12-23' where id = ?::uuid", id);

        for (Kind kind : Kind.values()) {
            String past = kind == ENDORSEMENT ? wrong.json() : CLOSED.on("2026-12-22").json();
            assertRejectedAsTheChange(kind, unknown, null, "{}", 428, "IF_MATCH_REQUIRED");
            assertRejectedAsTheChange(kind, unknown, "\"0\"", "{}", 400, "VALIDATION_FAILED");
            assertRejectedAsTheChange(kind, unknown, "\"0\"", past, 404, "POLICY_NOT_FOUND");
            assertRejectedAsTheChange(kind, id, "\"0\"", past, 412, "POLICY_CHANGED");
            assertRejectedAsTheChange(kind, id, "\"1\"", past, 422, "POLICY_CANCELLED");
        }
        DATABASE.execute("update policy set cancelled_from = null where id = ?::uuid", id);
        for (Kind kind : Kind.values()) {
            String past = kind == ENDORSEMENT ? wrong.json() : CLOSED.on("2026-12-22").json();
            clock.set("2027-12-23T09:00:00Z");
            assertRejectedAsTheChange(kind, id, "\"1\"", past, 422, "POLICY_EXPIRED");
            clock.set(PolicyClock.START);
            assertRejectedAsTheChange(kind, id, "\"1\"", past, 422, "EFFECTIVE_DATE_OUT_OF_RANGE");
        }
        Change early = wrong.on("2027-06-23").withValue("5000.00");
        assertRejectedAsTheChange(ENDORSEMENT, id, "\"1\"", early.json(), 422, "CHANGE_BEFORE_LATEST");
        assertRejectedAsTheChange(ENDORSEMENT, id, "\"1\"", early.on("2027-06-24").json(), 422, "INSURED_VALUE_OUT_OF_RANGE");
    }

    /** A cancellation can be before the latest change, and its preview too. */
    @Test
    void S23_AC4_a_policy_that_was_really_cancelled_has_no_preview() {
        String id = policyP2("Final Shop");
        assertThat(cancellations.cancel(id, 1, CLOSED.on("2027-06-23")).statusCode()).isEqualTo(200);

        for (Kind kind : Kind.values()) {
            assertRejectedAsTheChange(kind, id, "\"2\"", bodyOf(kind), 422, "POLICY_CANCELLED");
        }
    }

    @ParameterizedTest
    @EnumSource(Kind.class)
    void S23_AC4_a_key_is_neither_needed_nor_used(Kind kind) {
        String issueKey = newKey();
        String id = id(issued(policies.issue(policies.retailQuote("Key Shop", TODAY), issueKey)));
        String free = newKey();
        Map<String, List<Map<String, String>>> stored = tables();

        JsonNode expected = previewed(previews.preview(kind, id, null, "\"0\"", bodyOf(kind)));
        for (String key : List.of("", "not a key", issueKey, free, free)) {
            HttpResponse<String> response = previews.preview(kind, id, key, "\"0\"", bodyOf(kind));
            assertThat(previewed(response)).as("with the key '%s'", key).isEqualTo(expected);
            assertThat(response.headers().allValues("Idempotency-Replayed")).isEmpty();
        }
        assertThat(tables()).isEqualTo(stored);

        // Also not taken: the change can use it, and is not a repeated one.
        HttpResponse<String> change = change(kind, id, free, "\"0\"", bodyOf(kind));
        assertThat(change.statusCode()).as(change.body()).isEqualTo(200);
        assertThat(change.headers().allValues("Idempotency-Replayed")).isEmpty();
    }

    /** A preview counts for the limit of S13_AC3: five saves wait 3 s for a lock, and nothing else gets a place in 2 s. */
    @Test
    void S23_AC4_a_preview_without_a_place_gets_the_answer_of_a_save() throws Exception {
        String locked = policyP("Full Shop");
        String quiet = policyP("Quiet Shop");
        HttpResponse<String> response;
        try (RowLock _ = RowLock.ofPolicy(DATABASE, locked)) {
            long start = System.nanoTime();
            List<CompletableFuture<HttpResponse<String>>> saves = Stream.generate(
                    () -> endorsements.endorseLater(locked, newKey(), 0, FIRST)).limit(5).toList();
            waitForTheLock(5);
            assertThat(Duration.ofNanos(System.nanoTime() - start)).as("fast enough to prove something").isLessThan(Duration.ofSeconds(1));
            response = previews.endorsement(quiet, 0, FIRST);
            saves.forEach(CompletableFuture::join);
        }

        problem(response, 503, "SERVICE_UNAVAILABLE");
    }

    @ParameterizedTest
    @EnumSource(Kind.class)
    void S23_AC3_S23_AC4_a_preview_writes_its_request_line_no_transaction_line_and_no_reason(Kind kind, CapturedOutput output)
            throws Exception {
        String name = "name-" + UUID.randomUUID();
        String reason = "reason-" + UUID.randomUUID();
        String id = id(policies.issued(policies.retailQuote(name, TODAY)));
        String body = JSON.writeValueAsString(json(bodyOf(kind)).put("reason", reason));
        String wrong = JSON.writeValueAsString(json(bodyOf(kind)).put("reason", reason).put("effectiveDate", "nothing"));

        HttpResponse<String> right = previews.preview(kind, id, null, "\"0\"", body);
        previewed(right);
        HttpResponse<String> old = previews.preview(kind, id, null, "\"9\"", body);
        problem(old, 412, "POLICY_CHANGED");
        HttpResponse<String> invalid = previews.preview(kind, id, null, "\"0\"", wrong);
        problem(invalid, 400, "VALIDATION_FAILED");

        Map<HttpResponse<String>, String> codes = new LinkedHashMap<>();
        codes.put(right, "");
        codes.put(old, "POLICY_CHANGED");
        codes.put(invalid, "VALIDATION_FAILED");
        for (var answer : codes.entrySet()) {
            HttpResponse<String> response = answer.getKey();
            JsonNode line = RequestLines.onlyOne(output, response, () -> policies.get("/api/v1/reference-data"));
            assertThat(line.path("method").asString("")).isEqualTo("POST");
            assertThat(line.path("route").asString("")).isEqualTo("/api/v1/policies/{policyId}" + kind.path + "/preview");
            assertThat(line.path("status").asInt()).isEqualTo(response.statusCode());
            assertThat(line.path("errorCode").asString("")).isEqualTo(answer.getValue());
            assertThat(TransactionLines.of(output, response)).isEmpty();
        }
        assertThat(output.getAll().lines().filter(line -> line.contains(reason) || line.contains(name))).isEmpty();
        // The search for these lines finds the one of the change.
        HttpResponse<String> change = change(kind, id, newKey(), "\"0\"", body);
        assertThat(change.statusCode()).as(change.body()).isEqualTo(200);
        assertThat(TransactionLines.of(output, change)).hasSize(1);
    }

    @ParameterizedTest
    @ValueSource(strings = {"GET", "PUT", "DELETE"})
    void S23_AC4_a_preview_is_only_a_post(String method) throws Exception {
        String id = policyP("Method Shop");
        for (Kind kind : Kind.values()) {
            var request = Tokens.asAgentA(java.net.http.HttpRequest.newBuilder(java.net.URI.create(
                            "http://localhost:" + port + "/api/v1/policies/" + id + kind.path + "/preview")))
                    .method(method, java.net.http.HttpRequest.BodyPublishers.noBody()).build();
            try (var http = java.net.http.HttpClient.newHttpClient()) {
                problem(http.send(request, HttpResponse.BodyHandlers.ofString()), 405, "METHOD_NOT_ALLOWED");
            }
        }
    }

    // Policies

    /** The ID of a new policy P of the story, with its own quote. */
    private String policyP(String name) {
        return id(policies.issued(policies.retailQuote(name, TODAY)));
    }

    /** P after R03_AC1: revision 1, 600,000.00 from 2027-06-24. */
    private String policyP2(String name) {
        String id = policyP(name);
        endorsed(endorsements.endorse(id, 0, FIRST));
        return id;
    }

    /** P2 after a second endorsement, back to 300,000.00 from 2027-09-14: revision 2. */
    private String endorsedTwice(String name) {
        String id = policyP2(name);
        assertEndorsesAsPreviewed(id, 1, FIRST.withValue("300000.00").on("2027-09-14"), endorsementPreview(
                "2027-09-14", 100, 365, "600000.00", "1386.00", "300000.00", "630.00", "-207.12"));
        return id;
    }

    /** P with three endorsements, two of them on one day: revision 3. */
    private String endorsedThreeTimes(String name) {
        String id = policyP(name);
        assertEndorsesAsPreviewed(id, 0, FIRST, endorsementPreview(
                "2027-06-24", 182, 365, "300000.00", "630.00", "600000.00", "1386.00", "376.96"));
        assertEndorsesAsPreviewed(id, 1, FIRST.withValue("700000.00"), endorsementPreview(
                "2027-06-24", 182, 365, "600000.00", "1386.00", "700000.00", "1617.00", "115.18"));
        assertEndorsesAsPreviewed(id, 2, FIRST.withValue("300000.00").on("2027-09-14"), endorsementPreview(
                "2027-09-14", 100, 365, "700000.00", "1617.00", "300000.00", "630.00", "-270.41"));
        return id;
    }

    // Expected answers

    private static JsonNode endorsementPreview(String date, int days, int term, String oldValue, String oldPremium,
            String newValue, String newPremium, String amount) {
        return JSON.readTree("""
                {"effectiveDate": "%s", "daysRemaining": %d, "daysInTerm": %d,
                 "before": {"insuredValue": "%s", "annualPremium": "%s"},
                 "after": {"insuredValue": "%s", "annualPremium": "%s"}, "amount": "%s"}
                """.formatted(date, days, term, oldValue, oldPremium, newValue, newPremium, amount));
    }

    /** {@code lastDayWithCover} is in the answer also when it is null, and {@code reversals} also when it is empty. */
    private static JsonNode cancellationPreview(String date, int days, int term, String lastDay, String refund,
            List<Map<String, String>> reversals, String total) {
        Map<String, Object> fields = new LinkedHashMap<>();
        fields.put("effectiveDate", date);
        fields.put("daysRemaining", days);
        fields.put("daysInTerm", term);
        fields.put("lastDayWithCover", lastDay);
        fields.put("refund", refund);
        fields.put("reversals", reversals);
        fields.put("total", total);
        return JSON.readTree(JSON.writeValueAsString(fields));
    }

    private static Map<String, String> reversal(String date, String amount) {
        return Map.of("effectiveDate", date, "amount", amount);
    }

    // Checks

    /** Asks for the preview, checks that nothing was stored, sends the same body and compares the money in the database. */
    private void assertEndorsesAsPreviewed(String id, int revision, Change change, JsonNode expected) {
        Map<String, List<Map<String, String>>> stored = tables();
        JsonNode preview = previewed(previews.endorsement(id, revision, change));
        assertThat(preview).isEqualTo(expected);
        assertThat(tables()).isEqualTo(stored);
        int movements = movementsOf(id).size();

        HttpResponse<String> response = endorsements.endorse(id, revision, change);

        endorsed(response);
        assertThat(response.headers().allValues("ETag")).containsExactly(etag(revision + 1));
        assertThat(movementsOf(id).stream().skip(movements)).containsExactly(
                "ENDORSEMENT " + change.effectiveDate() + " " + preview.path("amount").asString());
        Map<String, String> version = DATABASE.query("""
                select insured_value, annual_premium from policy_version where policy_id = ?::uuid order by number desc limit 1
                """, id).getFirst();
        assertThat(version).containsEntry("insured_value", preview.path("after").path("insuredValue").asString())
                .containsEntry("annual_premium", preview.path("after").path("annualPremium").asString());
    }

    private void assertCancelsAsPreviewed(String id, int revision, String date, JsonNode expected) {
        Cancellation cancellation = CLOSED.on(date);
        Map<String, List<Map<String, String>>> stored = tables();
        JsonNode preview = previewed(previews.cancellation(id, revision, cancellation));
        assertThat(preview).isEqualTo(expected);
        assertThat(tables()).isEqualTo(stored);
        int movements = movementsOf(id).size();

        HttpResponse<String> response = cancellations.cancel(id, revision, cancellation);

        assertThat(response.statusCode()).as(response.body()).isEqualTo(200);
        assertThat(response.headers().allValues("ETag")).containsExactly(etag(revision + 1));
        // The reversals of the preview in its order, and then the refund.
        List<String> previewed = new ArrayList<>(preview.path("reversals").valueStream()
                .map(one -> "ENDORSEMENT " + one.path("effectiveDate").asString() + " " + one.path("amount").asString()).toList());
        previewed.add("CANCELLATION " + date + " " + preview.path("refund").asString());
        assertThat(movementsOf(id).stream().skip(movements)).containsExactlyElementsOf(previewed);
        assertThat(DATABASE.query("select sum(amount) as total from premium_movement where policy_id = ?::uuid and number > "
                + movements, id).getFirst()).containsEntry("total", preview.path("total").asString());
    }

    /** The first version and the one of the change, once, with revision 1. */
    private void assertOnlyTheFirstChange(String id) {
        assertThat(movementsOf(id)).containsExactly("ISSUE 2026-12-23 630.00", "ENDORSEMENT 2027-06-24 376.96");
        assertThat(DATABASE.query("select insured_value from policy_version where policy_id = ?::uuid order by number", id))
                .containsExactly(Map.of("insured_value", "300000.00"), Map.of("insured_value", "600000.00"));
        assertThat(DATABASE.query("select 1 from idempotency_record where policy_id = ?::uuid", id)).hasSize(2);
        assertThat(policies.get("/api/v1/policies/" + id).headers().allValues("ETag")).containsExactly("\"1\"");
    }

    /** The preview and then the change get this answer, equal in everything but its request, and nothing is stored. */
    private JsonNode assertRejectedAsTheChange(Kind kind, String id, String ifMatch, String body, int status, String code) {
        Map<String, List<Map<String, String>>> stored = tables();

        HttpResponse<String> preview = previews.preview(kind, id, null, ifMatch, body);

        problem(preview, status, code);
        HttpResponse<String> change = change(kind, id, newKey(), ifMatch, body);
        problem(change, status, code);
        assertThat(withoutItsRequest(preview)).isEqualTo(withoutItsRequest(change));
        assertThat(tables()).isEqualTo(stored);
        return body(preview);
    }

    private void assertInvalid(Kind kind, String id, ObjectNode body, String... fieldsAndCodes) {
        JsonNode problem = assertRejectedAsTheChange(
                kind, id, "\"0\"", JSON.writeValueAsString(body), 400, "VALIDATION_FAILED");
        assertThat(fieldsAndCodes(problem)).containsExactlyInAnyOrder(fieldsAndCodes);
    }

    /** Without the reference and the address, which are the ones of each request. */
    private static JsonNode withoutItsRequest(HttpResponse<String> response) {
        ObjectNode problem = (ObjectNode) body(response);
        assertThat(problem.remove("correlationId").asString()).isNotEmpty();
        assertThat(problem.remove("instance").asString()).isEqualTo(response.uri().getPath());
        return problem;
    }

    private static JsonNode previewed(HttpResponse<String> response) {
        assertThat(response.statusCode()).as(response.body()).isEqualTo(200);
        return body(response);
    }

    private HttpResponse<String> change(Kind kind, String id, String key, String ifMatch, String body) {
        return kind == CANCELLATION ? cancellations.cancel(id, key, ifMatch, body) : endorsements.endorse(id, key, ifMatch, body);
    }

    private static String bodyOf(Kind kind) {
        return kind == CANCELLATION ? CLOSED.json() : FIRST.withValue("700000.00").json();
    }

    private static String bodyOf(Kind kind, String date) {
        return kind == CANCELLATION ? CLOSED.on(date).json() : FIRST.on(date).json();
    }

    private static ObjectNode json(String body) {
        return (ObjectNode) JSON.readTree(body);
    }

    /** Every row of the tables that a change writes, with the transaction that wrote it. */
    private static Map<String, List<Map<String, String>>> tables() {
        Map<String, List<Map<String, String>>> tables = new LinkedHashMap<>();
        for (String table : List.of("policy", "policy_version", "premium_movement", "idempotency_record")) {
            tables.put(table, DATABASE.query("select t.*, t.xmin::text as written_by from " + table + " t order by t::text"));
        }
        return tables;
    }

    /** In their order, as {@code CANCELLATION 2027-09-14 -379.73}. */
    private static List<String> movementsOf(String id) {
        return DATABASE.query("""
                select concat_ws(' ', type, effective_date, amount) as movement from premium_movement
                where policy_id = ?::uuid order by number
                """, id).stream().map(row -> row.get("movement")).toList();
    }

    private static void waitForTheLock(int requests) throws InterruptedException {
        long limit = System.nanoTime() + Duration.ofSeconds(10).toNanos();
        int waiting;
        do {
            assertThat(System.nanoTime()).as("%d requests wait for the lock", requests).isLessThan(limit);
            Thread.sleep(10);
            waiting = Integer.parseInt(DATABASE.query("""
                    select count(*) as total from pg_stat_activity
                    where wait_event_type = 'Lock' and datname = current_database()
                    """).getFirst().get("total"));
        } while (waiting < requests);
    }

    private static String id(JsonNode policy) {
        return policy.path("id").asString();
    }
}
