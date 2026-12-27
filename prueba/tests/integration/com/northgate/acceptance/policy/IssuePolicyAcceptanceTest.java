package com.northgate.acceptance.policy;

import static com.northgate.acceptance.policy.PolicyClient.JSON;
import static com.northgate.acceptance.policy.PolicyClient.body;
import static com.northgate.acceptance.policy.PolicyClient.fieldsAndCodes;
import static com.northgate.acceptance.policy.PolicyClient.issued;
import static com.northgate.acceptance.policy.PolicyClient.newKey;
import static com.northgate.acceptance.policy.PolicyClient.problem;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowable;

import com.northgate.app.NorthgateApplication;
import java.net.http.HttpResponse;
import java.sql.SQLException;
import java.time.Instant;
import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.function.Supplier;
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
import tools.jackson.databind.JsonNode;

/** The running API with its delivered configuration, from 23 December 2026. Uses only HTTP and SQL. */
@SpringBootTest(
        classes = {NorthgateApplication.class, PolicyClock.Replacement.class},
        webEnvironment = WebEnvironment.RANDOM_PORT)
class IssuePolicyAcceptanceTest {

    private static final String TODAY = "2026-12-23";
    private static final PolicyDatabase DATABASE = new PolicyDatabase();

    @LocalServerPort
    int port;

    @Autowired
    PolicyClock clock;

    private PolicyClient api;

    @DynamicPropertySource
    static void database(DynamicPropertyRegistry registry) {
        DATABASE.properties().forEach((name, value) -> registry.add(name, () -> value));
    }

    @BeforeEach
    void start() {
        clock.set(PolicyClock.START);
        api = new PolicyClient(port);
    }

    // R02_AC1

    @Test
    void R02_AC1_issues_a_policy_with_its_version_and_movement() {
        String quote = api.retailQuote("First Shop", TODAY);

        HttpResponse<String> response = api.issue(quote, newKey());

        JsonNode policy = issued(response);
        String id = id(policy);
        assertThat(response.headers().firstValue("Content-Type").orElse("")).startsWith("application/json");
        assertThat(response.headers().allValues("Location")).containsExactly("/api/v1/policies/" + id);
        assertThat(response.headers().allValues("ETag")).containsExactly("\"0\"");
        assertThat(response.headers().allValues("Idempotency-Replayed")).isEmpty();
        assertThat(response.headers().allValues("Cache-Control")).containsExactly("no-store");
        assertThat(UUID.fromString(id)).hasToString(id);
        assertThat(policy.path("number").asString()).matches("NC-\\d{6,}");
        JsonNode movement = policy.path("movements").path(0);
        String movementId = movement.path("id").asString();
        assertThat(UUID.fromString(movementId)).hasToString(movementId);
        assertThat(movement.path("recordedAt").asString()).endsWith("Z");
        assertThat(Instant.parse(movement.path("recordedAt").asString()))
                .isEqualTo(Instant.parse("2026-12-23T09:15:30.123456Z"));
        // The whole body, so `cancelledFrom` is absent and not null.
        assertThat(policy).isEqualTo(JSON.readTree("""
                {"id": "%s", "number": "%s", "quoteId": "%s", "businessName": "First Shop", "businessType": "RETAIL_SHOP",
                 "status": "ACTIVE", "termStart": "2026-12-23", "termEnd": "2027-12-22", "premiumInForce": "630.00",
                 "versions": [{"number": 1, "insuredValue": "300000.00", "annualPremium": "630.00",
                   "effectiveFrom": "2026-12-23", "state": "IN_FORCE",
                   "rating": {"ratePerThousand": "2.10", "loadingThreshold": "500000.00", "loadingFactor": "1.10",
                     "minimumPremium": "150.00", "loadingApplied": false, "minimumApplied": false}}],
                 "movements": [{"id": "%s", "type": "ISSUE", "effectiveDate": "2026-12-23", "amount": "630.00",
                   "reason": "Issued from quote %s", "recordedBy": {"id": "agent-a", "name": "Agent A"},
                   "recordedAt": "%s"}]}
                """.formatted(id, policy.path("number").asString(), quote, movementId, quote,
                movement.path("recordedAt").asString())));
    }

    @Test
    void R02_AC1_location_opens_the_same_policy() {
        HttpResponse<String> response = api.issue(api.retailQuote("Location Shop", TODAY), newKey());
        JsonNode policy = issued(response);

        HttpResponse<String> opened = api.get(response.headers().firstValue("Location").orElseThrow());

        assertThat(opened.statusCode()).as(opened.body()).isEqualTo(200);
        assertThat(body(opened)).isEqualTo(policy);
        assertThat(opened.headers().allValues("ETag")).containsExactly("\"0\"");
        assertThat(opened.headers().allValues("Cache-Control")).containsExactly("no-store");
    }

    @Test
    void R02_AC1_each_policy_has_its_own_number() {
        JsonNode first = api.issued(api.retailQuote("Number Shop", TODAY));
        JsonNode second = api.issued(api.retailQuote("Number Shop", TODAY));

        assertThat(first.path("number").asString()).matches("NC-\\d{6,}");
        assertThat(second.path("number").asString()).matches("NC-\\d{6,}").isNotEqualTo(first.path("number").asString());
        assertThat(id(second)).isNotEqualTo(id(first));
    }

    @Test
    void R02_AC1_a_policy_is_in_force_only_during_its_term() {
        JsonNode issued = api.issued(api.retailQuote("Future Shop", "2027-01-10"));

        assertInForce(issued, "SCHEDULED", "ACTIVE");
        assertThat(issued.path("versions").path(0).path("effectiveFrom").asString()).isEqualTo("2027-01-10");
        JsonNode movement = issued.path("movements").path(0);
        assertThat(movement.path("effectiveDate").asString()).as("the term start, not today").isEqualTo("2027-01-10");
        assertThat(movement.path("recordedAt").asString()).startsWith("2026-12-23T09:15:30");

        clock.set("2027-01-09T22:59:59Z");
        assertInForce(api.openPolicy(id(issued)), "SCHEDULED", "ACTIVE");
        clock.set("2027-01-09T23:00:00Z");
        assertInForce(api.openPolicy(id(issued)), "IN_FORCE", "ACTIVE");
        clock.set("2028-01-09T22:59:59Z");
        assertInForce(api.openPolicy(id(issued)), "IN_FORCE", "ACTIVE");
        clock.set("2028-01-09T23:00:00Z");
        assertInForce(api.openPolicy(id(issued)), "NOT_IN_FORCE", "EXPIRED");
    }

    @ParameterizedTest
    @CsvSource({
        "RETAIL_SHOP, 500000.01, 1155.00, 2.10, true,  false",
        "OFFICE,       10000.00,  150.00, 1.20, false, true"
    })
    void R02_AC1_the_version_has_the_rating_of_the_quote(
            String type, String insuredValue, String premium, String rate, boolean loading, boolean minimum) {
        JsonNode policy = api.issued(api.quote("Rated " + type, type, insuredValue, TODAY));

        JsonNode version = policy.path("versions").path(0);
        assertThat(version.path("insuredValue").asString()).isEqualTo(insuredValue);
        assertThat(version.path("annualPremium").asString()).isEqualTo(premium);
        assertThat(version.path("rating")).isEqualTo(JSON.readTree("""
                {"ratePerThousand": "%s", "loadingThreshold": "500000.00", "loadingFactor": "1.10",
                 "minimumPremium": "150.00", "loadingApplied": %s, "minimumApplied": %s}
                """.formatted(rate, loading, minimum)));
        assertThat(policy.path("movements").path(0).path("amount").asString()).isEqualTo(premium);
        assertThat(api.openPolicy(id(policy))).isEqualTo(policy);
    }

    @Test
    void R02_AC1_an_unknown_policy_is_not_found() {
        problem(api.get("/api/v1/policies/" + UUID.randomUUID()), 404, "POLICY_NOT_FOUND");

        JsonNode invalid = problem(api.get("/api/v1/policies/not-a-uuid"), 400, "VALIDATION_FAILED");
        assertThat(fieldsAndCodes(invalid)).containsExactly("policyId INVALID_VALUE");
    }

    @Test
    void R02_AC1_the_tables_have_the_types_of_the_design() {
        Map<String, String> types = new HashMap<>();
        for (Map<String, String> column : DATABASE.query("""
                select table_name || '.' || column_name as name,
                    data_type || coalesce('(' || character_maximum_length || ')', '')
                    || case when data_type = 'numeric' and numeric_precision is not null
                        then '(' || numeric_precision || ',' || numeric_scale || ')' else '' end
                    || case when is_nullable = 'YES' then ' null' else '' end as type
                from information_schema.columns where table_schema = current_schema()
                """)) {
            types.put(column.get("name"), column.get("type"));
        }

        assertThat(types).containsAllEntriesOf(Map.ofEntries(
                Map.entry("quote.policy_id", "uuid null"),
                Map.entry("quote.policy_number", "character varying(20) null"),
                Map.entry("policy.id", "uuid"),
                Map.entry("policy.number", "character varying(20)"),
                Map.entry("policy.quote_id", "uuid"),
                Map.entry("policy.business_name", "character varying(200)"),
                Map.entry("policy.business_type", "character varying(20)"),
                Map.entry("policy.term_start", "date"),
                Map.entry("policy.term_end", "date"),
                Map.entry("policy.cancelled_from", "date null"),
                Map.entry("policy.created_at", "timestamp with time zone"),
                Map.entry("policy.version", "bigint"),
                Map.entry("policy_version.id", "uuid"),
                Map.entry("policy_version.policy_id", "uuid"),
                Map.entry("policy_version.number", "integer"),
                Map.entry("policy_version.insured_value", "numeric(12,2)"),
                Map.entry("policy_version.annual_premium", "numeric(12,2)"),
                Map.entry("policy_version.rate_per_thousand", "numeric"),
                Map.entry("policy_version.loading_factor", "numeric"),
                Map.entry("policy_version.effective_from", "date"),
                Map.entry("premium_movement.id", "uuid"),
                Map.entry("premium_movement.policy_id", "uuid"),
                Map.entry("premium_movement.number", "integer"),
                Map.entry("premium_movement.type", "character varying(20)"),
                Map.entry("premium_movement.effective_date", "date"),
                Map.entry("premium_movement.amount", "numeric(12,2)"),
                Map.entry("premium_movement.reason", "character varying(1000)"),
                Map.entry("premium_movement.recorded_by_id", "character varying(255)"),
                Map.entry("premium_movement.recorded_by_name", "character varying(255)"),
                Map.entry("premium_movement.recorded_at", "timestamp with time zone"),
                Map.entry("idempotency_record.id", "uuid"),
                Map.entry("idempotency_record.agent_id", "character varying(255)"),
                Map.entry("idempotency_record.idempotency_key", "uuid"),
                Map.entry("idempotency_record.operation", "character varying(30)"),
                Map.entry("idempotency_record.request_hash", "character varying(64)"),
                Map.entry("idempotency_record.policy_id", "uuid"),
                Map.entry("idempotency_record.created_at", "timestamp with time zone")));
    }

    // R02_AC2

    @Test
    void R02_AC2_the_last_valid_day_is_accepted() {
        String quote = api.retailQuote("Last Day Shop", "2027-02-21");

        clock.set("2027-01-22T22:59:59Z");

        JsonNode policy = api.issued(quote);
        assertThat(policy.path("termStart").asString()).isEqualTo("2027-02-21");
        assertThat(policy.path("termEnd").asString()).isEqualTo("2028-02-20");
    }

    @Test
    void R02_AC2_the_day_after_the_last_valid_day_is_rejected() {
        String quote = api.retailQuote("Late Shop", "2027-02-21");

        clock.set("2027-01-22T23:00:00Z");

        JsonNode problem = assertRejected(quote, () -> api.issue(quote, newKey()), 422, "QUOTE_EXPIRED");
        assertThat(problem.get("params")).isEqualTo(JSON.readTree("{\"validUntil\": \"2027-01-22\"}"));
        assertThat(api.openQuote(quote).path("status").asString()).isEqualTo("EXPIRED");
    }

    @Test
    void R02_AC2_an_unknown_quote_is_not_found() {
        String unknown = UUID.randomUUID().toString();

        assertRejected(unknown, () -> api.issue(unknown, newKey()), 404, "QUOTE_NOT_FOUND");
    }

    // R02_AC3

    @Test
    void R02_AC3_a_quote_is_issued_only_once() {
        String quote = api.retailQuote("Once Shop", TODAY);
        JsonNode before = api.openQuote(quote);
        assertThat(before.has("policy")).isFalse();
        JsonNode policy = api.issued(quote);

        assertRejected(quote, () -> api.issue(quote, newKey()), 409, "QUOTE_ALREADY_ISSUED");

        assertThat(DATABASE.totalsOf(quote)).isEqualTo("1 1 1 1");
        assertIssuedAs(api.openQuote(quote), policy);
        clock.set("2027-01-23T09:00:00Z");
        assertIssuedAs(api.openQuote(quote), policy);
        assertRejected(quote, () -> api.issue(quote, newKey()), 409, "QUOTE_ALREADY_ISSUED");
    }

    @Test
    void R02_AC3_two_simultaneous_requests_with_different_keys_create_one_policy() throws Exception {
        String quote = api.retailQuote("Race Shop", TODAY);

        List<HttpResponse<String>> answers = DATABASE.together(List.of(quote),
                List.of(() -> api.issueLater(quote, newKey()), () -> api.issueLater(quote, newKey())));

        JsonNode policy = issued(withStatus(answers, 201));
        problem(withStatus(answers, 409), 409, "QUOTE_ALREADY_ISSUED");
        assertThat(DATABASE.totalsOf(quote)).isEqualTo("1 1 1 1");
        assertIssuedAs(api.openQuote(quote), policy);
        assertThat(api.openPolicy(id(policy))).isEqualTo(policy);
    }

    @Test
    void R02_AC3_the_database_is_the_last_defence() {
        List<String> unique = DATABASE.query("""
                select i.indrelid::regclass::text || ' ' || string_agg(a.attname, ' ' order by a.attname) as columns
                from pg_index i join pg_attribute a on a.attrelid = i.indrelid and a.attnum = any(i.indkey)
                where i.indisunique and not i.indisprimary and i.indpred is null group by i.indexrelid, i.indrelid
                """).stream().map(row -> row.get("columns")).toList();
        assertThat(unique).contains("policy number", "policy quote_id", "policy_version number policy_id",
                "premium_movement number policy_id", "idempotency_record agent_id idempotency_key", "quote policy_id");

        List<String> references = DATABASE.query("""
                select conrelid::regclass::text || ' ' || confdeltype::text as reference
                from pg_constraint where contype = 'f' and confrelid = 'policy'::regclass
                """).stream().map(row -> row.get("reference")).toList();
        assertThat(references).as("a: no action, r: restrict").allMatch(reference -> reference.matches("\\w+ [ar]"));
        assertThat(references.stream().map(reference -> reference.split(" ")[0]))
                .contains("policy_version", "premium_movement", "idempotency_record");
    }

    @ParameterizedTest
    @ValueSource(strings = {"policy_id = gen_random_uuid()", "policy_number = 'NC-999999'"})
    void R02_AC3_a_quote_has_both_the_id_and_the_number_of_its_policy_or_none(String half) {
        String quote = api.retailQuote("Half Shop", TODAY);

        Throwable rejected = catchThrowable(
                () -> DATABASE.execute("update quote set " + half + " where id = ?::uuid", quote));

        assertThat(rejected).isInstanceOfSatisfying(SQLException.class,
                error -> assertThat(error.getSQLState()).as("check violation").isEqualTo("23514"));
    }

    // R02_AC4

    @Test
    void R02_AC4_the_same_key_returns_the_same_policy() {
        String quote = api.retailQuote("Repeated Shop", TODAY);
        String key = newKey();
        HttpResponse<String> first = api.issue(quote, key);
        JsonNode policy = issued(first);

        assertReplayed(api.issue(quote, key), first);
        // The hash is of the values, not of the text.
        assertReplayed(api.issueWithBody("{ \"quoteId\" :\n  \"" + quote + "\" }", key), first);
        clock.set("2027-01-23T09:00:00Z");
        assertReplayed(api.issue(quote, key), first);

        assertThat(DATABASE.totalsOf(quote)).isEqualTo("1 1 1 1");
        assertThat(api.openPolicy(id(policy))).isEqualTo(policy);
        Map<String, String> stored = DATABASE.query(
                "select * from idempotency_record where idempotency_key = ?::uuid", key).getFirst();
        assertThat(stored).containsEntry("agent_id", "agent-a").containsEntry("operation", "ISSUE_POLICY")
                .containsEntry("policy_id", id(policy));
        assertThat(stored.get("request_hash")).matches("[0-9a-fA-F]{64}");
    }

    @Test
    void R02_AC4_two_simultaneous_requests_with_the_same_key_get_the_same_policy() throws Exception {
        String quote = api.retailQuote("Double Shop", TODAY);
        String key = newKey();

        List<HttpResponse<String>> answers = DATABASE.together(List.of(quote),
                List.of(() -> api.issueLater(quote, key), () -> api.issueLater(quote, key)));

        List<HttpResponse<String>> replayed = answers.stream().filter(IssuePolicyAcceptanceTest::isReplayed).toList();
        assertThat(replayed).as("%s", answers).hasSize(1);
        HttpResponse<String> first = answers.stream().filter(answer -> !isReplayed(answer)).findFirst().orElseThrow();
        issued(first);
        assertReplayed(replayed.getFirst(), first);
        assertThat(DATABASE.totalsOf(quote)).isEqualTo("1 1 1 1");
    }

    @Test
    void R02_AC4_the_same_key_with_another_quote_is_rejected() {
        String key = newKey();
        issued(api.issue(api.retailQuote("Key Shop", TODAY), key));
        String other = api.retailQuote("Other Shop", TODAY);
        String unknown = UUID.randomUUID().toString();

        assertRejected(other, () -> api.issue(other, key), 422, "IDEMPOTENCY_KEY_REUSED");
        assertRejected(unknown, () -> api.issue(unknown, key), 422, "IDEMPOTENCY_KEY_REUSED");

        api.issued(other);
    }

    @Test
    void R02_AC4_two_simultaneous_requests_with_the_same_key_and_other_quotes_issue_one() throws Exception {
        String one = api.retailQuote("One Shop", TODAY);
        String two = api.retailQuote("Two Shop", TODAY);
        String key = newKey();

        List<HttpResponse<String>> answers = DATABASE.together(List.of(one, two),
                List.of(() -> api.issueLater(one, key), () -> api.issueLater(two, key)));

        String winner = issued(withStatus(answers, 201)).path("quoteId").asString();
        problem(withStatus(answers, 422), 422, "IDEMPOTENCY_KEY_REUSED");
        String loser = winner.equals(one) ? two : one;
        assertThat(DATABASE.totalsOf(winner)).isEqualTo("1 1 1 1");
        assertThat(DATABASE.totalsOf(loser)).isEqualTo("0 0 0 0");
        assertThat(api.openQuote(loser).path("status").asString()).isEqualTo("READY");
        assertThat(api.openQuote(loser).has("policy")).isFalse();
        api.issued(loser);
    }

    @Test
    void R02_AC4_a_key_is_required() {
        String quote = api.retailQuote("Keyless Shop", TODAY);
        String body = "{\"quoteId\": \"" + quote + "\"}";

        assertRejected(quote, () -> api.issueWithoutKey(body), 400, "IDEMPOTENCY_KEY_REQUIRED");
        assertRejected(quote, () -> api.issueWithBody(body, ""), 400, "IDEMPOTENCY_KEY_REQUIRED");
        // The key is checked before the body.
        assertRejected(quote, () -> api.issueWithoutKey("{}"), 400, "IDEMPOTENCY_KEY_REQUIRED");
    }

    @Test
    void R02_AC4_a_key_that_is_not_a_uuid_is_invalid() {
        String quote = api.retailQuote("Wrong Key Shop", TODAY);

        JsonNode problem = assertRejected(quote, () -> api.issue(quote, "my-key"), 400, "VALIDATION_FAILED");

        assertThat(fieldsAndCodes(problem)).containsExactly("Idempotency-Key INVALID_VALUE");
    }

    @ParameterizedTest
    @CsvSource(delimiter = '|', value = {
        "{}                          | REQUIRED",
        "{\"quoteId\": null}         | REQUIRED",
        "{\"quoteId\": \"NC-000001\"} | INVALID_VALUE"
    })
    void R02_AC4_a_wrong_quote_id_is_invalid(String body, String code) {
        String quote = api.retailQuote("Wrong Body Shop", TODAY);

        JsonNode problem = assertRejected(quote, () -> api.issueWithBody(body, newKey()), 400, "VALIDATION_FAILED");

        assertThat(fieldsAndCodes(problem)).containsExactly("quoteId " + code);
    }

    @Test
    void R02_AC4_a_key_can_be_used_again_after_a_rejected_request() {
        String key = newKey();
        String issued = api.retailQuote("Issued Shop", TODAY);
        api.issued(issued);
        String quote = api.retailQuote("Free Key Shop", TODAY);

        problem(api.issueWithBody("{}", key), 400, "VALIDATION_FAILED");
        problem(api.issue(UUID.randomUUID().toString(), key), 404, "QUOTE_NOT_FOUND");
        problem(api.issue(issued, key), 409, "QUOTE_ALREADY_ISSUED");

        HttpResponse<String> response = api.issue(quote, key);
        assertThat(issued(response).path("quoteId").asString()).isEqualTo(quote);
        assertThat(isReplayed(response)).isFalse();
    }

    // R02_AC5

    @ParameterizedTest
    @ValueSource(strings = {"2026-12-23T23:30:00Z", "2026-12-24T09:00:00Z", "2027-01-22T22:59:59Z"})
    void R02_AC5_a_quote_cannot_be_issued_after_its_start_date(String now) {
        String quote = api.retailQuote("Started Shop", TODAY);

        clock.set(now);

        JsonNode problem = assertRejected(quote, () -> api.issue(quote, newKey()), 422, "QUOTE_START_DATE_PASSED");
        assertThat(problem.get("params")).isEqualTo(JSON.readTree("{\"startDate\": \"2026-12-23\"}"));
    }

    @Test
    void R02_AC5_the_start_date_itself_is_accepted_until_midnight_in_madrid() {
        String quote = api.retailQuote("Midnight Shop", TODAY);

        clock.set("2026-12-23T22:59:59Z");

        assertInForce(api.issued(quote), "IN_FORCE", "ACTIVE");
    }

    @Test
    void R02_AC5_an_expired_quote_is_expired_even_if_its_start_date_passed() {
        String quote = api.retailQuote("Old Shop", TODAY);

        clock.set("2027-01-23T09:00:00Z");

        assertRejected(quote, () -> api.issue(quote, newKey()), 422, "QUOTE_EXPIRED");
    }

    // R02_AC6

    @ParameterizedTest
    @CsvSource({
        "2027-01-15T09:00:00Z, 2027-03-01, 2028-02-29, 366",
        "2026-12-23T09:00:00Z, 2027-01-01, 2027-12-31, 365",
        "2028-02-01T09:00:00Z, 2028-02-29, 2029-02-27, 365"
    })
    void R02_AC6_the_term_ends_one_day_before_the_same_date_of_the_next_year(
            String now, String start, String end, long days) {
        clock.set(now);

        JsonNode policy = api.issued(api.retailQuote("Term Shop", start));

        assertThat(policy.path("termStart").asString()).isEqualTo(start);
        assertThat(policy.path("termEnd").asString()).isEqualTo(end);
        assertThat(ChronoUnit.DAYS.between(LocalDate.parse(start), LocalDate.parse(end)) + 1).isEqualTo(days);
        assertThat(api.openPolicy(id(policy))).isEqualTo(policy);
    }

    // NFR1_AC2

    @ParameterizedTest
    @ValueSource(strings = {
        "update premium_movement set amount = 0.00",
        "update premium_movement set reason = reason",
        "delete from premium_movement",
        "truncate premium_movement",
        "truncate policy cascade"
    })
    void NFR1_AC2_a_movement_cannot_be_changed_or_deleted_with_sql(String change) {
        String quote = api.retailQuote("Audited Shop", TODAY);
        JsonNode policy = api.issued(quote);
        Map<String, String> totals = DATABASE.totals();

        Throwable rejected = catchThrowable(() -> DATABASE.execute(change));

        assertThat(rejected).isInstanceOf(SQLException.class).hasMessageContaining("premium_movement");
        assertThat(DATABASE.totals()).isEqualTo(totals);
        assertThat(api.openPolicy(id(policy))).isEqualTo(policy);
    }

    // Helpers

    /** Nothing is stored and the quote does not change. */
    private static JsonNode assertRejected(
            String quoteId, Supplier<HttpResponse<String>> request, int status, String code) {
        Map<String, String> totals = DATABASE.totals();
        List<Map<String, String>> quote = quoteRow(quoteId);

        JsonNode problem = problem(request.get(), status, code);

        assertThat(DATABASE.totals()).isEqualTo(totals);
        assertThat(quoteRow(quoteId)).isEqualTo(quote);
        return problem;
    }

    private static List<Map<String, String>> quoteRow(String quoteId) {
        return DATABASE.query("select * from quote where id = ?::uuid", quoteId);
    }

    private static void assertReplayed(HttpResponse<String> response, HttpResponse<String> first) {
        assertThat(issued(response)).isEqualTo(body(first));
        assertThat(response.headers().allValues("Idempotency-Replayed")).containsExactly("true");
        for (String header : List.of("Location", "ETag")) {
            assertThat(response.headers().allValues(header)).hasSize(1).isEqualTo(first.headers().allValues(header));
        }
    }

    private static boolean isReplayed(HttpResponse<String> response) {
        return response.headers().firstValue("Idempotency-Replayed").isPresent();
    }

    private static HttpResponse<String> withStatus(List<HttpResponse<String>> answers, int status) {
        List<HttpResponse<String>> found = answers.stream().filter(answer -> answer.statusCode() == status).toList();
        assertThat(found).as("answers with %s in %s", status, answers.stream().map(HttpResponse::body).toList()).hasSize(1);
        return found.getFirst();
    }

    private static void assertIssuedAs(JsonNode quote, JsonNode policy) {
        assertThat(quote.path("status").asString()).isEqualTo("ISSUED");
        assertThat(quote.path("policy")).isEqualTo(
                JSON.valueToTree(Map.of("id", id(policy), "number", policy.path("number").asString())));
    }

    /** The state is the one of the only version. */
    private static void assertInForce(JsonNode policy, String state, String status) {
        assertThat(policy.path("status").asString()).isEqualTo(status);
        assertThat(policy.has("premiumInForce")).as("always present").isTrue();
        if (state.equals("IN_FORCE")) {
            assertThat(policy.path("premiumInForce").asString()).isEqualTo("630.00");
        } else {
            assertThat(policy.path("premiumInForce").isNull()).isTrue();
        }
        assertThat(policy.path("versions").path(0).path("state").asString()).isEqualTo(state);
    }

    private static String id(JsonNode policy) {
        return policy.path("id").asString();
    }
}
