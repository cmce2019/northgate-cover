package com.northgate.acceptance.policy;

import static com.northgate.acceptance.policy.CancellationClient.Cancellation.CLOSED;
import static com.northgate.acceptance.policy.EndorsementClient.Change.FIRST;
import static com.northgate.acceptance.policy.EndorsementClient.endorsed;
import static com.northgate.acceptance.policy.EndorsementClient.etag;
import static com.northgate.acceptance.policy.PolicyClient.JSON;
import static com.northgate.acceptance.policy.PolicyClient.body;
import static com.northgate.acceptance.policy.PolicyClient.issued;
import static com.northgate.acceptance.policy.PreviewClient.Kind.CANCELLATION;
import static com.northgate.acceptance.policy.PreviewClient.Kind.ENDORSEMENT;
import static org.assertj.core.api.Assertions.assertThat;

import com.northgate.acceptance.policy.CancellationClient.Cancellation;
import com.northgate.acceptance.policy.EndorsementClient.Change;
import com.northgate.acceptance.policy.PreviewClient.Kind;
import com.northgate.app.NorthgateApplication;
import java.net.http.HttpResponse;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.SpringBootTest.WebEnvironment;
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
                 "amount": "376.96", "reversals": []}
                """));
    }

    @Test
    void S23_AC2_S23_AC3_a_cancellation_that_reverses_two_endorsements_newest_first() {
        assertCancelsAsPreviewed(endorsedTwice("Twice Reversed Shop"), 2, "2027-06-06", cancellationPreview(
                "2027-06-06", 200, 365, "2027-06-05", "-345.21",
                List.of(reversal("2027-09-14", "207.12"), reversal("2027-06-24", "-376.96")), "-515.05"));
    }

    @Test
    void S23_AC2_S23_AC3_an_earlier_endorsement_takes_back_the_scheduled_one() {
        String id = policyP2("Changed Plans Shop");
        Change earlier = FIRST.withValue("400000.00").on("2027-06-06");

        JsonNode preview = previewed(previews.endorsement(id, 1, earlier));
        JsonNode policy = endorsed(endorsements.endorse(id, 1, earlier));

        // Retail, 400,000: 840.00 a year. 200 days are left: 115.07.
        assertThat(preview).isEqualTo(JSON.readTree("""
                {"effectiveDate": "2027-06-06", "daysRemaining": 200, "daysInTerm": 365,
                 "before": {"insuredValue": "300000.00", "annualPremium": "630.00"},
                 "after": {"insuredValue": "400000.00", "annualPremium": "840.00"},
                 "amount": "-261.89", "reversals": [{"effectiveDate": "2027-06-24", "amount": "-376.96"}]}
                """));
        assertThat(movementsOf(id).stream().skip(2))
                .containsExactly("ENDORSEMENT 2027-06-24 -376.96", "ENDORSEMENT 2027-06-06 115.07");
        assertThat(policy.path("versions").valueStream().map(version -> version.path("state").asString()))
                .containsExactly("IN_FORCE", "REVERSED", "SCHEDULED");
        assertThat(policies.openPolicy(id)).isEqualTo(policy);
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

    // Expected answers

    private static JsonNode endorsementPreview(String date, int days, int term, String oldValue, String oldPremium,
            String newValue, String newPremium, String amount) {
        return JSON.readTree("""
                {"effectiveDate": "%s", "daysRemaining": %d, "daysInTerm": %d,
                 "before": {"insuredValue": "%s", "annualPremium": "%s"},
                 "after": {"insuredValue": "%s", "annualPremium": "%s"}, "amount": "%s", "reversals": []}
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

    private static String id(JsonNode policy) {
        return policy.path("id").asString();
    }
}
