package com.northgate.acceptance.demo;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.stream.Stream;

/**
 * The tables of S09.md. The days are counted from the day of the command. The annual premiums are calculated by hand with the rates of R01, and
 * the pro rata amounts with the rule of R03 and R04. {@link #OF_365_DAYS} has those calculated by hand.
 */
final class DemoRows {

    static final String A = "Alba Marsh";
    static final String B = "Bruno Field";

    /** Every movement of the policies with a change, when no term has a 29 February. */
    static final Map<String, List<String>> OF_365_DAYS = Map.of(
            "Old Quay Stationery", List.of("252.00", "26.75"), // 63.00 x 155 days
            "Juniper Yard Joinery", List.of("3960.00", "-917.26"), // -2,160.00 x 155
            "Marlow Court Dental Rooms", List.of("150.00", "-71.92"), // 150.00 x 175
            "Harbour Lane Books", List.of("630.00", "376.96"), // R03_AC1
            "Pebble Bay Outfitters", List.of("630.00", "376.96", "-379.73"), // R04_AC1
            "Linden Mill Upholstery", List.of("450.05", "215.73"), // 449.95 x 175
            "Finch Row Interiors", List.of("630.00", "383.18", "-383.18", "-405.62"), // 756.00 x 185, and 630.00 x 235
            "Birch Hill Accounts", List.of("150.00", "0.00"),
            "Saffron Steps", List.of("612.00", "-612.00"));

    /**
     * @param inForce the annual premium in force on the day of the command. {@code null} for none
     * @param reviewed whether another agent had to approve the quote
     */
    record PolicyRow(String name, String type, String value, String agent, int quoteDay, int startDay, String premium, String status,
            String inForce, boolean reviewed, List<Change> changes) {

        LocalDate start(LocalDate today) {
            return today.plusDays(startDay);
        }

        /** One year. From 29 February it ends on 27 February (A5). */
        LocalDate end(LocalDate today) {
            return start(today).plusYears(1).minusDays(1);
        }

        String other() {
            return agent.equals(A) ? B : A;
        }

        /** Each movement in one line: type, day of the record, author, effective date, amount and reason. */
        List<String> movements(LocalDate today) {
            List<String> lines = new ArrayList<>();
            lines.add(line("ISSUE", today.plusDays(quoteDay), agent, start(today), premium, "Issued from its quote"));
            String annual = premium;
            for (Change change : changes) {
                LocalDate day = today.plusDays(change.day());
                LocalDate effective = today.plusDays(change.effectiveDay());
                if (change.premium() != null) {
                    lines.add(line("ENDORSEMENT", day, other(), effective, share(change.premium(), annual, effective, today), change.reason()));
                    annual = change.premium();
                    continue;
                }
                Change before = lines.size() > 1 ? changes.getFirst() : null;
                if (before != null && before.effectiveDay() > change.effectiveDay()) {
                    LocalDate reversed = today.plusDays(before.effectiveDay());
                    lines.add(line("ENDORSEMENT", day, agent, reversed, share(premium, before.premium(), reversed, today),
                            "Reversal: " + change.reason()));
                    annual = premium;
                }
                lines.add(line("CANCELLATION", day, agent, effective, share("0.00", annual, effective, today), change.reason()));
            }
            return lines;
        }

        /** Each version in one line: number, insured value, annual premium, first day and state. */
        List<String> versions(LocalDate today) {
            List<String> states = switch (name) {
                case "Old Quay Stationery" -> List.of("NOT_IN_FORCE", "NOT_IN_FORCE");
                case "Copper Lane Studio", "Marlow Court Dental Rooms", "Saffron Steps" -> List.of("NOT_IN_FORCE");
                case "Willow Bridge Cycles" -> List.of("SCHEDULED");
                case "Linden Mill Upholstery" -> List.of("IN_FORCE", "SCHEDULED");
                case "Finch Row Interiors" -> List.of("IN_FORCE", "REVERSED");
                case "Juniper Yard Joinery", "Harbour Lane Books", "Pebble Bay Outfitters", "Birch Hill Accounts" ->
                    List.of("NOT_IN_FORCE", "IN_FORCE");
                default -> List.of("IN_FORCE");
            };
            List<String> lines = new ArrayList<>(List.of(String.join(" | ", "1", value, premium, start(today).toString(), states.getFirst())));
            changes.stream().filter(change -> change.premium() != null).forEach(change -> lines.add(String.join(" | ", "2", change.value(),
                    change.premium(), today.plusDays(change.effectiveDay()).toString(), states.getLast())));
            return lines;
        }

        /** The difference for the days left of the term, with the effective date, rounded once. */
        private String share(String after, String before, LocalDate from, LocalDate today) {
            long left = ChronoUnit.DAYS.between(from, end(today)) + 1;
            long term = ChronoUnit.DAYS.between(start(today), end(today)) + 1;
            return new BigDecimal(after).subtract(new BigDecimal(before)).multiply(BigDecimal.valueOf(left))
                    .divide(BigDecimal.valueOf(term), 2, RoundingMode.HALF_UP).toPlainString();
        }

        static String line(String type, LocalDate day, String author, LocalDate effective, String amount, String reason) {
            return String.join(" | ", type, day.toString(), author, effective.toString(), amount, reason);
        }
    }

    /** @param premium the new annual premium. {@code null} for a cancellation */
    record Change(int day, int effectiveDay, String value, String premium, String reason) {}

    /** @param review what the other agent decided and wrote. {@code null} without a review */
    record QuoteRow(String name, String type, String value, String agent, int quoteDay, int startDay, String premium, String status,
            List<String> reasons, String review) {}

    static final List<PolicyRow> POLICIES = Stream.of(
            List.of(
                    policy("Old Quay Stationery", "RETAIL_SHOP", "120000.00", A, -410, -400, "252.00", "EXPIRED", null,
                            new Change(-200, -190, "150000.00", "315.00", "More stock")),
                    policy("Copper Lane Studio", "OFFICE", "10000.00", B, -385, -380, "150.00", "EXPIRED", null),
                    policy("Tern Street Bakery", "RESTAURANT", "250000.00", A, -360, -350, "850.00", "ACTIVE", "850.00"),
                    reviewed("Juniper Yard Joinery", "WORKSHOP", "800000.00", A, -302, -300, "3960.00", "1800.00",
                            new Change(-100, -90, "400000.00", "1800.00", "One hall sold")),
                    policy("Marlow Court Dental Rooms", "OFFICE", "90000.00", B, -250, -250, "150.00", "CANCELLED", null,
                            new Change(-60, -60, null, null, "Business closed")),
                    policy("Harbour Lane Books", "RETAIL_SHOP", "300000.00", A, -184, -183, "630.00", "ACTIVE", "1386.00",
                            new Change(0, 0, "600000.00", "1386.00", "New stock room")),
                    policy("Pebble Bay Outfitters", "RETAIL_SHOP", "300000.00", B, -184, -183, "630.00", "CANCELLED", "1386.00",
                            new Change(0, 0, "600000.00", "1386.00", "Second floor"),
                            new Change(0, 82, null, null, "The business moves abroad")),
                    policy("Linden Mill Upholstery", "WORKSHOP", "100010.00", A, -150, -150, "450.05", "ACTIVE", "450.05",
                            new Change(-20, 40, "200000.00", "900.00", "New machines")),
                    policy("Finch Row Interiors", "RETAIL_SHOP", "300000.00", B, -121, -120, "630.00", "CANCELLED", "630.00",
                            new Change(-30, 60, "600000.00", "1386.00", "Bigger shop"),
                            new Change(-2, 10, null, null, "Sold to another owner")),
                    policy("Birch Hill Accounts", "OFFICE", "10000.00", A, -90, -90, "150.00", "ACTIVE", "150.00",
                            new Change(-5, -5, "20000.00", "150.00", "New desks")),
                    reviewed("Granite Wharf Metalwork", "WORKSHOP", "2000000.00", B, -45, -44, "9900.00", "9900.00")),
            List.of(
                    fill("Ash Lane Florist", "RETAIL_SHOP", "40000.00", A, -40, "150.00"),
                    fill("Beacon Tea Rooms", "RESTAURANT", "65000.00", B, -37, "221.00"),
                    fill("Cedar Court Architects", "OFFICE", "90000.00", A, -34, "150.00"),
                    fill("Dove Hill Framing", "WORKSHOP", "115000.00", B, -31, "517.50"),
                    fill("Elm Gate Optics", "RETAIL_SHOP", "140000.00", A, -28, "294.00"),
                    fill("Fern Dale Kitchen", "RESTAURANT", "165000.00", B, -25, "561.00"),
                    fill("Gull Point Surveyors", "OFFICE", "190000.00", A, -22, "228.00"),
                    fill("Hazel Grove Car Repairs", "WORKSHOP", "215000.00", B, -19, "967.50"),
                    fill("Ivy Mews Records", "RETAIL_SHOP", "240000.00", A, -16, "504.00"),
                    fill("Kestrel Grill", "RESTAURANT", "265000.00", B, -13, "901.00")),
            List.of(
                    policy("Saffron Steps", "RESTAURANT", "180000.00", A, -10, 20, "612.00", "CANCELLED", null,
                            new Change(-3, 20, null, null, "Opening called off")),
                    policy("Willow Bridge Cycles", "RETAIL_SHOP", "75000.00", B, -4, 30, "157.50", "ACTIVE", null))).flatMap(List::stream).toList();

    static final List<QuoteRow> QUOTES = List.of(
            new QuoteRow("Quarry Road Antiques", "RETAIL_SHOP", "220000.00", B, -31, 25, "462.00", "EXPIRED", List.of(), null),
            new QuoteRow("Slate Row Studio", "OFFICE", "60000.00", A, -10, -3, "150.00", "START_DATE_PASSED", List.of(), null),
            new QuoteRow("Drift Lane Welding", "WORKSHOP", "900000.00", B, -5, 9, "4455.00", "REJECTED", List.of("HIGH_RISK_BUSINESS"),
                    "REJECTED | No fire doors yet"),
            new QuoteRow("Lantern Hall Kitchen", "RESTAURANT", "750000.00", A, -3, 12, "2805.00", "READY", List.of("HIGH_RISK_BUSINESS"),
                    "APPROVED | Sprinklers checked on site"),
            new QuoteRow("Thistle Forge", "WORKSHOP", "1500000.00", A, -2, 21, "7425.00", "PENDING_REVIEW",
                    List.of("HIGH_RISK_BUSINESS", "HIGH_VALUE"), null),
            new QuoteRow("Heron Mill Conference Rooms", "OFFICE", "1200000.00", B, -1, 10, "1584.00", "PENDING_REVIEW", List.of("HIGH_VALUE"),
                    null),
            new QuoteRow("The Copper Ladle", "RESTAURANT", "600000.00", A, -1, 7, "2244.00", "PENDING_REVIEW", List.of("HIGH_RISK_BUSINESS"),
                    null),
            new QuoteRow("Rowan Square Notaries", "OFFICE", "150000.00", A, 0, 14, "180.00", "READY", List.of(), null));

    private DemoRows() {}

    private static PolicyRow policy(String name, String type, String value, String agent, int quoteDay, int startDay, String premium,
            String status, String inForce, Change... changes) {
        return new PolicyRow(name, type, value, agent, quoteDay, startDay, premium, status, inForce, false, List.of(changes));
    }

    private static PolicyRow reviewed(String name, String type, String value, String agent, int quoteDay, int startDay, String premium,
            String inForce, Change... changes) {
        return new PolicyRow(name, type, value, agent, quoteDay, startDay, premium, "ACTIVE", inForce, true, List.of(changes));
    }

    private static PolicyRow fill(String name, String type, String value, String agent, int day, String premium) {
        return policy(name, type, value, agent, day, day, premium, "ACTIVE", premium);
    }
}
