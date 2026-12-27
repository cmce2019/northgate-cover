package com.northgate.app;

import java.util.List;

/**
 * The data of {@code ./run.sh demo}: the tables of S09, in their order, so that a higher policy number is a later issue.
 * Days are counted from the day of the command. All names are invented.
 */
final class DemoPolicies {

    /** The agents of the login, as {@code northgate-realm.json} has them. */
    enum Agent {
        ALBA("5f0c6a52-0d1e-4c57-9a37-6d1c1b0a0001", "Alba Marsh"),
        BRUNO("5f0c6a52-0d1e-4c57-9a37-6d1c1b0a0002", "Bruno Field");

        private final String id;
        private final String displayName;

        Agent(String id, String displayName) {
            this.id = id;
            this.displayName = displayName;
        }

        String id() {
            return id;
        }

        String displayName() {
            return displayName;
        }

        Agent other() {
            return this == ALBA ? BRUNO : ALBA;
        }
    }

    /** A policy is issued on the day of its quote and by the same agent. The start is the first day of its term. */
    record PolicyRow(
            String name, String type, String value, Agent agent, int quoteDay, int startDay, List<Change> changes) {

        PolicyRow {
            changes = List.copyOf(changes);
        }
    }

    /** @param value the new insured value. {@code null} for a cancellation */
    record Change(int day, int effectiveDay, String value, String reason) {}

    /** A quote that has no policy. */
    record QuoteRow(String name, String type, String value, Agent agent, int quoteDay, int startDay, Review review) {}

    /** What the other agent decides, if the quote waits for a review. */
    record Review(String decision, String comment) {}

    /** The comment of the reviews of the quotes that become policies. */
    static final Review SEEN_ON_SITE = new Review("APPROVED", "Seen on site");

    private static final String OFFICE = "OFFICE";
    private static final String RETAIL = "RETAIL_SHOP";
    private static final String RESTAURANT = "RESTAURANT";
    private static final String WORKSHOP = "WORKSHOP";

    static final List<PolicyRow> POLICIES = List.of(
            policy(
                    "Old Quay Stationery",
                    RETAIL,
                    "120000.00",
                    Agent.ALBA,
                    -410,
                    -400,
                    endorsement(-200, -190, "150000.00", "More stock")),
            policy("Copper Lane Studio", OFFICE, "10000.00", Agent.BRUNO, -385, -380),
            policy("Tern Street Bakery", RESTAURANT, "250000.00", Agent.ALBA, -360, -350),
            policy(
                    "Juniper Yard Joinery",
                    WORKSHOP,
                    "800000.00",
                    Agent.ALBA,
                    -302,
                    -300,
                    endorsement(-100, -90, "400000.00", "One hall sold")),
            policy(
                    "Marlow Court Dental Rooms",
                    OFFICE,
                    "90000.00",
                    Agent.BRUNO,
                    -250,
                    -250,
                    cancellation(-60, -60, "Business closed")),
            policy(
                    "Harbour Lane Books",
                    RETAIL,
                    "300000.00",
                    Agent.ALBA,
                    -184,
                    -183,
                    endorsement(0, 0, "600000.00", "New stock room")),
            policy(
                    "Pebble Bay Outfitters",
                    RETAIL,
                    "300000.00",
                    Agent.BRUNO,
                    -184,
                    -183,
                    endorsement(0, 0, "600000.00", "Second floor"),
                    cancellation(0, 82, "The business moves abroad")),
            policy(
                    "Linden Mill Upholstery",
                    WORKSHOP,
                    "100010.00",
                    Agent.ALBA,
                    -150,
                    -150,
                    endorsement(-20, 40, "200000.00", "New machines")),
            policy(
                    "Finch Row Interiors",
                    RETAIL,
                    "300000.00",
                    Agent.BRUNO,
                    -121,
                    -120,
                    endorsement(-30, 60, "600000.00", "Bigger shop"),
                    cancellation(-2, 10, "Sold to another owner")),
            policy(
                    "Birch Hill Accounts",
                    OFFICE,
                    "10000.00",
                    Agent.ALBA,
                    -90,
                    -90,
                    endorsement(-5, -5, "20000.00", "New desks")),
            policy("Granite Wharf Metalwork", WORKSHOP, "2000000.00", Agent.BRUNO, -45, -44),
            fill("Ash Lane Florist", RETAIL, "40000.00", Agent.ALBA, -40),
            fill("Beacon Tea Rooms", RESTAURANT, "65000.00", Agent.BRUNO, -37),
            fill("Cedar Court Architects", OFFICE, "90000.00", Agent.ALBA, -34),
            fill("Dove Hill Framing", WORKSHOP, "115000.00", Agent.BRUNO, -31),
            fill("Elm Gate Optics", RETAIL, "140000.00", Agent.ALBA, -28),
            fill("Fern Dale Kitchen", RESTAURANT, "165000.00", Agent.BRUNO, -25),
            fill("Gull Point Surveyors", OFFICE, "190000.00", Agent.ALBA, -22),
            fill("Hazel Grove Car Repairs", WORKSHOP, "215000.00", Agent.BRUNO, -19),
            fill("Ivy Mews Records", RETAIL, "240000.00", Agent.ALBA, -16),
            fill("Kestrel Grill", RESTAURANT, "265000.00", Agent.BRUNO, -13),
            policy(
                    "Saffron Steps",
                    RESTAURANT,
                    "180000.00",
                    Agent.ALBA,
                    -10,
                    20,
                    cancellation(-3, 20, "Opening called off")),
            policy("Willow Bridge Cycles", RETAIL, "75000.00", Agent.BRUNO, -4, 30));

    static final List<QuoteRow> QUOTES = List.of(
            new QuoteRow("Quarry Road Antiques", RETAIL, "220000.00", Agent.BRUNO, -31, 25, null),
            new QuoteRow("Slate Row Studio", OFFICE, "60000.00", Agent.ALBA, -10, -3, null),
            new QuoteRow(
                    "Drift Lane Welding",
                    WORKSHOP,
                    "900000.00",
                    Agent.BRUNO,
                    -5,
                    9,
                    new Review("REJECTED", "No fire doors yet")),
            new QuoteRow(
                    "Lantern Hall Kitchen",
                    RESTAURANT,
                    "750000.00",
                    Agent.ALBA,
                    -3,
                    12,
                    new Review("APPROVED", "Sprinklers checked on site")),
            new QuoteRow("Thistle Forge", WORKSHOP, "1500000.00", Agent.ALBA, -2, 21, null),
            new QuoteRow("Heron Mill Conference Rooms", OFFICE, "1200000.00", Agent.BRUNO, -1, 10, null),
            new QuoteRow("The Copper Ladle", RESTAURANT, "600000.00", Agent.ALBA, -1, 7, null),
            new QuoteRow("Rowan Square Notaries", OFFICE, "150000.00", Agent.ALBA, 0, 14, null));

    private DemoPolicies() {}

    private static PolicyRow policy(
            String name, String type, String value, Agent agent, int quoteDay, int startDay, Change... changes) {
        return new PolicyRow(name, type, value, agent, quoteDay, startDay, List.of(changes));
    }

    /** One of the ten that fill the second page: its cover starts on the day of its quote. */
    private static PolicyRow fill(String name, String type, String value, Agent agent, int day) {
        return policy(name, type, value, agent, day, day);
    }

    private static Change endorsement(int day, int effectiveDay, String value, String reason) {
        return new Change(day, effectiveDay, value, reason);
    }

    private static Change cancellation(int day, int effectiveDay, String reason) {
        return new Change(day, effectiveDay, null, reason);
    }
}
