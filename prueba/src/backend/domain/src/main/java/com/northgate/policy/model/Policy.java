package com.northgate.policy.model;

import com.northgate.quoting.contract.ConvertedQuote;
import com.northgate.rating.contract.BusinessType;
import com.northgate.rating.contract.PremiumRating;
import com.northgate.rating.contract.RatedPremium;
import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import java.util.function.Supplier;

/** The insurance of one business for one term, with every version and premium movement it had. */
public final class Policy {

    private final Header header;
    private final LocalDate cancelledFrom;
    private final List<PolicyVersion> versions;
    private final List<PremiumMovement> movements;
    private final long revision;

    private Policy(
            Header header,
            LocalDate cancelledFrom,
            List<PolicyVersion> versions,
            List<PremiumMovement> movements,
            long revision) {
        this.header = header;
        this.cancelledFrom = cancelledFrom;
        this.versions = new ArrayList<>(versions);
        this.movements = new ArrayList<>(movements);
        this.revision = revision;
    }

    /** The premium is the one of the quote: nothing is rated again. */
    public static Policy issueFrom(
            PolicyId id,
            PolicyNumber number,
            ConvertedQuote quote,
            Agent author,
            Instant now,
            Supplier<MovementId> movementIds) {
        Term term = Term.startingOn(quote.startDate());
        var header = new Header(id, number, quote.quoteId(), quote.businessName(), quote.businessType(), term, now);
        var version = new PolicyVersion(1, quote.insuredValue(), quote.premium(), term.start());
        var issue = new PremiumMovement(
                movementIds.get(),
                MovementType.ISSUE,
                term.start(),
                quote.premium().annualPremium(),
                "Issued from quote " + quote.quoteId(),
                author,
                now);
        return new Policy(header, null, List.of(version), List.of(issue), 0);
    }

    /**
     * A stored policy. Nothing is checked.
     *
     * @param cancelledFrom {@code null} when the policy is not cancelled
     */
    public static Policy restore(
            Header header,
            LocalDate cancelledFrom,
            List<PolicyVersion> versions,
            List<PremiumMovement> movements,
            long revision) {
        return new Policy(header, cancelledFrom, versions, movements, revision);
    }

    public PolicyStatus status(LocalDate today) {
        if (cancelledFrom != null) {
            return PolicyStatus.CANCELLED;
        }
        return today.isAfter(term().end()) ? PolicyStatus.EXPIRED : PolicyStatus.ACTIVE;
    }

    /** Empty outside the term and from the date of the cancellation. */
    public Optional<PolicyVersion> versionInForceOn(LocalDate date) {
        if (!term().contains(date) || (cancelledFrom != null && !date.isBefore(cancelledFrom))) {
            return Optional.empty();
        }
        return versions.stream()
                .filter(version -> !version.effectiveFrom().isAfter(date))
                .max(Comparator.comparingInt(PolicyVersion::number));
    }

    public PolicyId id() {
        return header.id();
    }

    public PolicyNumber number() {
        return header.number();
    }

    public UUID quoteId() {
        return header.quoteId();
    }

    public String businessName() {
        return header.businessName();
    }

    public BusinessType businessType() {
        return header.businessType();
    }

    public Term term() {
        return header.term();
    }

    public Instant createdAt() {
        return header.createdAt();
    }

    public Optional<LocalDate> cancelledFrom() {
        return Optional.ofNullable(cancelledFrom);
    }

    /** Oldest first. */
    public List<PolicyVersion> versions() {
        return List.copyOf(versions);
    }

    /** In the order they were recorded. */
    public List<PremiumMovement> movements() {
        return List.copyOf(movements);
    }

    /** How many times the stored policy has changed. 0 for a new one. */
    public long revision() {
        return revision;
    }

    /** What is fixed when the policy is issued. */
    public record Header(
            PolicyId id,
            PolicyNumber number,
            UUID quoteId,
            String businessName,
            BusinessType businessType,
            Term term,
            Instant createdAt) {}
}
