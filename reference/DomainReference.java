import java.math.*; import java.time.*; import java.time.temporal.ChronoUnit; import java.util.*;
enum BusinessType { OFFICE, RETAIL_SHOP, RESTAURANT, WORKSHOP }
record Money(BigDecimal amount) {
    Money { amount = amount.setScale(2, RoundingMode.HALF_UP); }
    static Money of(String v) { return new Money(new BigDecimal(v)); }
    Money minus(Money o) { return new Money(amount.subtract(o.amount)); }
    Money negate() { return new Money(amount.negate()); }
}
record Term(LocalDate start, LocalDate end) {
    Term { if (end.isBefore(start)) throw new IllegalArgumentException("end before start"); }
    static Term startingOn(LocalDate s) { return new Term(s, s.plusYears(1).minusDays(1)); }
    boolean contains(LocalDate d) { return !d.isBefore(start) && !d.isAfter(end); }
    long days() { return ChronoUnit.DAYS.between(start, end) + 1; }
    long daysRemainingFrom(LocalDate d) {
        if (!contains(d)) throw new IllegalArgumentException("date outside term");
        return ChronoUnit.DAYS.between(d, end) + 1;
    }
    Money proRata(Money annual, LocalDate from) {
        return new Money(annual.amount().multiply(BigDecimal.valueOf(daysRemainingFrom(from)))
            .divide(BigDecimal.valueOf(days()), 2, RoundingMode.HALF_UP));
    }
}
record RatingTable(Map<BusinessType, BigDecimal> ratePerThousand, BigDecimal loadingThreshold,
                   BigDecimal loadingFactor, Money minimum) {
    RatingTable {
        ratePerThousand = Map.copyOf(ratePerThousand);
        if (!ratePerThousand.keySet().containsAll(EnumSet.allOf(BusinessType.class)))
            throw new IllegalArgumentException("every business type needs a rate");
    }
}
final class PremiumCalculator {
    private static final BigDecimal THOUSAND = BigDecimal.valueOf(1000);
    private final RatingTable table;
    PremiumCalculator(RatingTable table) { this.table = table; }
    Money annualPremium(BusinessType type, Money insuredValue) {
        BigDecimal base = insuredValue.amount().multiply(table.ratePerThousand().get(type)).divide(THOUSAND);
        BigDecimal loaded = insuredValue.amount().compareTo(table.loadingThreshold()) > 0
            ? base.multiply(table.loadingFactor()) : base;
        return new Money(loaded.max(table.minimum().amount()));
    }
}
public class DomainReference {
    static void eq(Object a, Object b) { if (!a.equals(b)) throw new AssertionError(a + " != " + b); }
    public static void main(String[] x) {
        var c = new PremiumCalculator(new RatingTable(Map.of(BusinessType.OFFICE, new BigDecimal("1.20"),
            BusinessType.RETAIL_SHOP, new BigDecimal("2.10"), BusinessType.RESTAURANT, new BigDecimal("3.40"),
            BusinessType.WORKSHOP, new BigDecimal("4.50")), new BigDecimal("500000"), new BigDecimal("1.10"), Money.of("150")));
        eq(c.annualPremium(BusinessType.OFFICE, Money.of("10000")), Money.of("150.00"));
        eq(c.annualPremium(BusinessType.RETAIL_SHOP, Money.of("500000")), Money.of("1050.00"));
        eq(c.annualPremium(BusinessType.RETAIL_SHOP, Money.of("500000.01")), Money.of("1155.00"));
        eq(c.annualPremium(BusinessType.WORKSHOP, Money.of("2000000")), Money.of("9900.00"));
        var t = Term.startingOn(LocalDate.of(2027, 1, 1)); eq(t.end(), LocalDate.of(2027, 12, 31)); eq(t.days(), 365L);
        var a = c.annualPremium(BusinessType.RETAIL_SHOP, Money.of("300000")); var b = c.annualPremium(BusinessType.RETAIL_SHOP, Money.of("600000"));
        eq(a, Money.of("630")); eq(b, Money.of("1386"));
        eq(t.proRata(b.minus(a), t.end().minusDays(181)), Money.of("376.96"));
        eq(t.proRata(b, t.end().minusDays(99)).negate(), Money.of("-379.73"));
        eq(Term.startingOn(LocalDate.of(2027, 3, 1)).days(), 366L);
        eq(t.proRata(b, t.start()), b);
        eq(Term.startingOn(LocalDate.of(2028, 2, 29)).end(), LocalDate.of(2029, 2, 27));
        System.out.println("all reference amounts OK");
    }
}
