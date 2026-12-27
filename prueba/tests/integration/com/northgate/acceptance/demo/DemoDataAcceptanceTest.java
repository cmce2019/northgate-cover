package com.northgate.acceptance.demo;

import static com.northgate.acceptance.demo.DemoRows.A;
import static com.northgate.acceptance.demo.DemoRows.B;
import static com.northgate.acceptance.demo.DemoRows.OF_365_DAYS;
import static com.northgate.acceptance.demo.DemoRows.POLICIES;
import static com.northgate.acceptance.demo.DemoRows.QUOTES;
import static org.assertj.core.api.Assertions.assertThat;

import com.northgate.acceptance.demo.DemoCommand.Ended;
import com.northgate.acceptance.demo.DemoRows.PolicyRow;
import com.northgate.acceptance.demo.DemoRows.QuoteRow;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.List;
import java.util.Map;
import java.util.function.Function;
import java.util.stream.Collectors;
import java.util.stream.Stream;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * The data of {@code ./run.sh demo}, read with the application that serves agents. {@code readme/commands.spec.ts} runs the command itself, with
 * the containers and the page.
 */
class DemoDataAcceptanceTest {

    private static final ZoneId MADRID = ZoneId.of("Europe/Madrid");
    /** In Madrid it is 12:00 on 15 January. */
    private static final Instant NOON = Instant.parse("2027-01-15T11:00:00Z");
    private static final Map<String, Long> QUOTES_BY_STATUS =
            Map.of("ISSUED", 23L, "PENDING_REVIEW", 3L, "READY", 2L, "REJECTED", 1L, "EXPIRED", 1L, "START_DATE_PASSED", 1L);
    private static final Map<String, Long> POLICIES_BY_STATUS = Map.of("ACTIVE", 17L, "CANCELLED", 4L, "EXPIRED", 2L);

    private static DemoDatabase database;
    private static DemoReader reader;

    @BeforeAll
    static void start() {
        database = new DemoDatabase();
        // It also creates the tables.
        reader = DemoReader.withMovedClock(database);
    }

    @AfterAll
    static void stop() {
        if (reader != null) {
            reader.close();
        }
        database.close();
    }

    @BeforeEach
    void newCopy() {
        database.empty();
    }

    /** Now, with the application as it is. The README test shows that the real command does the same, in its container. */
    @Test
    void S09_AC1_S09_AC5_only_the_command_adds_the_data_and_the_application_shows_it() {
        try (DemoReader ordinary = DemoReader.ordinary(database)) {
            assertThat(ordinary.context.getBeansOfType(Clock.class).values()).as("clocks of the application").containsExactly(Clock.systemUTC());
            assertThat(ordinary.context.getBeansOfType(Object.class).values().stream().map(bean -> bean.getClass().getName())
                    .filter(name -> name.startsWith("com.northgate.app.Demo"))).as("parts of the command in the application").isEmpty();
            assertThat(ordinary.list("/quotes")).as("quotes before the command").isEmpty();
            Instant now = Instant.now();

            DemoCommand.runAt(now, database.arguments());

            assertThat(counts(ordinary.list("/quotes"))).isEqualTo(QUOTES_BY_STATUS);
            assertThat(counts(ordinary.list("/policies"))).isEqualTo(POLICIES_BY_STATUS);
            JsonNode page = ordinary.get("/policies");
            assertThat(page.path("totalItems").asInt()).isEqualTo(23);
            assertThat(page.path("totalPages").asInt()).as("pages of the list of policies").isEqualTo(2);
            assertThat(times()).isNotEmpty().allMatch(time -> !time.isAfter(now), "not after " + now);
            // No status changes on the next day, so midnight may pass during the test.
            expectTables(ordinary, LocalDate.ofInstant(now, MADRID), MADRID);
        }
    }

    /** The last value has the amounts of R03_AC1 and R04_AC1, or the ones of a term with a 29 February. */
    @ParameterizedTest(name = "{0}")
    @CsvSource({
        "00:30 on 1 January, 2026-12-31T23:30:00Z, 2027-01-01, 630.00 376.96 -379.73",
        "23:59 on 29 February, 2028-02-29T22:59:30Z, 2028-02-29, 630.00 378.00 -382.48",
        "midnight after 29 February, 2028-02-29T23:00:00Z, 2028-03-01, 630.00 378.00 -382.48",
        "the hour that summer time skips, 2027-03-28T01:00:00Z, 2027-03-28, 630.00 376.96 -379.73",
        "the hour that winter time repeats, 2027-10-31T01:30:00Z, 2027-10-31, 630.00 378.00 -382.48"
    })
    void S09_AC2_S09_AC3_every_row_has_its_days_and_amounts(String name, Instant now, LocalDate today, String amounts) {
        DemoCommand.runAt(now, database.arguments());

        reader.setTime(now);
        assertThat(times()).isNotEmpty().allMatch(time -> !time.isAfter(now), "not after " + now);
        assertThat(counts(reader.list("/quotes"))).isEqualTo(QUOTES_BY_STATUS);
        assertThat(counts(reader.list("/policies"))).isEqualTo(POLICIES_BY_STATUS);
        assertThat(amounts(reader.details("/policies").get("Pebble Bay Outfitters"))).isEqualTo(List.of(amounts.split(" ")));
        expectTables(reader, today, MADRID);
    }

    /** In January 2027 every term has 365 days. */
    @Test
    void S09_AC2_the_amounts_are_the_calculated_ones_and_the_agents_the_ones_of_the_login() throws Exception {
        DemoCommand.runAt(NOON, database.arguments());

        reader.setTime(NOON);
        Map<String, JsonNode> policies = reader.details("/policies");
        assertThat(OF_365_DAYS.keySet()).allSatisfy(name -> assertThat(amounts(policies.get(name))).as(name).isEqualTo(OF_365_DAYS.get(name)));
        JsonNode realm = JsonMapper.builder().build().readTree(Files.readString(Path.of("../keycloak/northgate-realm.json")));
        List<String> logins = realm.path("users").valueStream()
                .map(user -> user.path("id").asString() + " " + user.path("firstName").asString() + " " + user.path("lastName").asString()).toList();
        assertThat(logins).hasSize(2).anyMatch(login -> login.endsWith(" " + A)).anyMatch(login -> login.endsWith(" " + B));
        assertThat(database.column("select distinct created_by_id || ' ' || created_by_name from quote")).containsExactlyInAnyOrderElementsOf(logins);
        assertThat(database.column("select distinct reviewed_by_id || ' ' || reviewed_by_name from quote where reviewed_by_id is not null"))
                .containsExactlyInAnyOrderElementsOf(logins);
        assertThat(database.column("select distinct recorded_by_id || ' ' || recorded_by_name from premium_movement"))
                .containsExactlyInAnyOrderElementsOf(logins);
    }

    @Test
    void S09_AC4_with_one_quote_of_a_person_or_a_second_time_it_adds_and_changes_nothing() {
        reader.setTime(NOON);
        reader.createQuote("Quote of a person", "2027-01-20");
        Map<String, List<String>> ofAPerson = database.everything();
        assertThat(ofAPerson.get("quote")).hasSize(1);
        DemoCommand.runAt(NOON, database.arguments());
        assertThat(database.everything()).isEqualTo(ofAPerson);

        database.empty();
        DemoCommand.runAt(NOON, database.arguments());
        Map<String, List<String>> demo = database.everything();
        assertThat(demo.get("quote")).as("without that quote").hasSize(31);
        DemoCommand.runAt(NOON.plus(Duration.ofDays(1)), database.arguments());
        assertThat(database.everything()).isEqualTo(demo);
    }

    /** The program must also end: a server that stays open would leave the person waiting. */
    @Test
    void S09_AC4_a_failure_in_the_middle_ends_with_an_error_and_the_next_time_adds_nothing() throws Exception {
        database.execute("""
                create function refuse_the_twelfth_policy() returns trigger language plpgsql as $$
                begin
                    if (select count(*) from policy) = 11 then raise exception 'S09_AC4'; end if;
                    return new;
                end $$;
                create trigger refuse_the_twelfth_policy before insert on policy for each row execute function refuse_the_twelfth_policy()
                """);
        Ended ended;
        try {
            ended = DemoCommand.run(database.environment());
        } finally {
            database.execute("drop trigger refuse_the_twelfth_policy on policy; drop function refuse_the_twelfth_policy");
        }

        assertThat(database.count("policy")).as("policies before the failure:\n" + ended.output()).isEqualTo(11);
        assertThat(ended.code()).as(ended.output()).isNotZero();
        assertThat(ended.output()).doesNotContain("Demo data added.");
        Map<String, List<String>> before = database.everything();
        DemoCommand.runAt(Instant.now(), database.arguments());
        assertThat(database.everything()).isEqualTo(before);
    }

    /** Other thresholds change what the data shows, and another zone its days. The command still ends well, with all its rows. */
    @ParameterizedTest(name = "thresholds {0} and {1}, {2}")
    @CsvSource({
        // No quote waits. There it is already 16 January.
        "2000000.00, 2000000.00, Pacific/Kiritimati, 2027-01-16, 0",
        // Every quote waits, except the smallest ones. There it is still 14 January.
        "20000.00, 20000.00, Pacific/Pago_Pago, 2027-01-14, 29"
    })
    void S09_AC1_S09_AC3_other_settings_do_not_stop_it(String highValue, String highRisk, ZoneId zone, LocalDate today, int withReasons) {
        // Pago Pago is 11 hours behind UTC, so 11:00 UTC would be midnight there.
        Instant now = NOON.minus(Duration.ofHours(1));

        DemoCommand.runAt(now, database.arguments("--northgate.review.high-value-threshold=" + highValue,
                "--northgate.review.high-risk-threshold=" + highRisk, "--northgate.time-zone=" + zone));

        assertThat(database.count("quote")).isEqualTo(31);
        assertThat(database.count("policy")).isEqualTo(23);
        assertThat(database.count("(select distinct quote_id from quote_review_reason) q")).as("quotes with a reason").isEqualTo(withReasons);
        assertThat(times()).allMatch(time -> !time.isAfter(now), "not after " + now);
        Map<String, LocalDate> days = database.column("select business_name || '|' || (created_at at time zone '" + zone + "')::date from quote")
                .stream().map(row -> row.split("\\|")).collect(Collectors.toMap(row -> row[0], row -> LocalDate.parse(row[1])));
        assertThat(days).isEqualTo(Stream.concat(POLICIES.stream().map(row -> Map.entry(row.name(), today.plusDays(row.quoteDay()))),
                QUOTES.stream().map(row -> Map.entry(row.name(), today.plusDays(row.quoteDay()))))
                .collect(Collectors.toMap(Map.Entry::getKey, Map.Entry::getValue)));
    }

    /** Every policy and quote of the story, with everything that its page shows. */
    private static void expectTables(DemoReader application, LocalDate today, ZoneId zone) {
        Map<String, JsonNode> policies = application.details("/policies");
        Map<String, JsonNode> quotes = application.details("/quotes");
        assertThat(policies.keySet()).containsExactlyInAnyOrderElementsOf(POLICIES.stream().map(PolicyRow::name).toList());
        assertThat(quotes.keySet()).containsExactlyInAnyOrderElementsOf(
                Stream.concat(POLICIES.stream().map(PolicyRow::name), QUOTES.stream().map(QuoteRow::name)).toList());
        // A higher number is a later policy, so the newest first are the rows of the table from its end.
        assertThat(application.list("/policies").stream().map(row -> row.path("businessName").asString()))
                .containsExactlyElementsOf(POLICIES.reversed().stream().map(PolicyRow::name).toList());
        assertThat(POLICIES.stream().map(row -> policies.get(row.name()).path("number").asString())).isSorted().doesNotHaveDuplicates();

        for (PolicyRow row : POLICIES) {
            JsonNode policy = policies.get(row.name());
            JsonNode quote = quotes.get(row.name());
            assertThat(texts(policy, "businessType", "status", "termStart", "termEnd", "premiumInForce")).as(row.name()).isEqualTo(
                    String.join(" | ", row.type(), row.status(), row.start(today).toString(), row.end(today).toString(), "" + row.inForce()));
            assertThat(movements(policy, zone)).as(row.name()).isEqualTo(row.movements(today));
            assertThat(versions(policy)).as(row.name()).isEqualTo(row.versions(today));
            assertThat(texts(quote, "businessType", "insuredValue", "annualPremium", "startDate", "status")).as(row.name())
                    .isEqualTo(String.join(" | ", row.type(), row.value(), row.premium(), row.start(today).toString(), "ISSUED"));
            expectAuthorAndDay(quote, row.agent(), today.plusDays(row.quoteDay()), zone);
            expectReview(quote, row.reviewed() ? "APPROVED | Seen on site" : null, row.other());
        }
        for (QuoteRow row : QUOTES) {
            JsonNode quote = quotes.get(row.name());
            assertThat(texts(quote, "businessType", "insuredValue", "annualPremium", "startDate", "status")).as(row.name()).isEqualTo(
                    String.join(" | ", row.type(), row.value(), row.premium(), today.plusDays(row.startDay()).toString(), row.status()));
            assertThat(quote.path("reviewReasons").valueStream().map(reason -> reason.path("code").asString())).as(row.name())
                    .containsExactlyInAnyOrderElementsOf(row.reasons());
            expectAuthorAndDay(quote, row.agent(), today.plusDays(row.quoteDay()), zone);
            expectReview(quote, row.review(), row.agent().equals(A) ? B : A);
        }
    }

    private static void expectAuthorAndDay(JsonNode quote, String agent, LocalDate day, ZoneId zone) {
        String name = quote.path("businessName").asString();
        assertThat(quote.path("createdBy").path("name").asString()).as(name).isEqualTo(agent);
        assertThat(day(quote.path("createdAt"), zone)).as("day of the quote of " + name).isEqualTo(day);
    }

    private static void expectReview(JsonNode quote, String expected, String reviewer) {
        String name = quote.path("businessName").asString();
        JsonNode review = quote.path("review");
        assertThat(review.isMissingNode() ? null : texts(review, "decision", "comment")).as("review of " + name).isEqualTo(expected);
        if (expected != null) {
            assertThat(review.path("reviewedBy").path("name").asString()).as("reviewer of " + name).isEqualTo(reviewer);
            assertThat(Instant.parse(review.path("reviewedAt").asString())).as("review of " + name)
                    .isAfterOrEqualTo(Instant.parse(quote.path("createdAt").asString()));
        }
    }

    /** In the order of the record. No movement is before the one before it. */
    private static List<String> movements(JsonNode policy, ZoneId zone) {
        List<JsonNode> movements = policy.path("movements").valueStream().toList();
        assertThat(movements.stream().map(movement -> Instant.parse(movement.path("recordedAt").asString()))).isSorted();
        return movements.stream().map(movement -> PolicyRow.line(movement.path("type").asString(), day(movement.path("recordedAt"), zone),
                movement.path("recordedBy").path("name").asString(), LocalDate.parse(movement.path("effectiveDate").asString()),
                movement.path("amount").asString(), reason(movement.path("reason").asString(), policy.path("quoteId").asString()))).toList();
    }

    /** Without the ID of the quote, and without the words that name the reversed version (R04_AC9). */
    private static String reason(String text, String quoteId) {
        return text.equals("Issued from quote " + quoteId) ? "Issued from its quote"
                : text.replaceFirst("^Reversal of the endorsement [^:]*:", "Reversal:");
    }

    private static List<String> versions(JsonNode policy) {
        return policy.path("versions").valueStream()
                .map(version -> texts(version, "number", "insuredValue", "annualPremium", "effectiveFrom", "state")).toList();
    }

    private static List<String> amounts(JsonNode policy) {
        return policy.path("movements").valueStream().map(movement -> movement.path("amount").asString()).toList();
    }

    private static String texts(JsonNode node, String... names) {
        return Stream.of(names).map(name -> node.path(name).isNull() ? "null" : node.path(name).asString()).collect(Collectors.joining(" | "));
    }

    private static LocalDate day(JsonNode time, ZoneId zone) {
        return LocalDate.ofInstant(Instant.parse(time.asString()), zone);
    }

    private static Map<String, Long> counts(List<JsonNode> rows) {
        return rows.stream().map(row -> row.path("status").asString()).collect(Collectors.groupingBy(Function.identity(), Collectors.counting()));
    }

    /** Every time that a table has, the oldest first. */
    private static List<Instant> times() {
        return database.column("""
                select to_char(t at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') from (
                    select created_at as t from quote union all select reviewed_at from quote where reviewed_at is not null
                    union all select created_at from policy union all select recorded_at from premium_movement
                    union all select created_at from idempotency_record) times order by t
                """).stream().map(Instant::parse).toList();
    }
}
