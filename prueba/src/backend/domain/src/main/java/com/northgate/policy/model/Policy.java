package com.northgate.policy.model;

import com.northgate.policy.error.EffectiveDateOutOfRange;
import com.northgate.policy.error.InsuredValueUnchanged;
import com.northgate.policy.error.PolicyCancelled;
import com.northgate.policy.error.PolicyExpired;
import com.northgate.quoting.contract.ConvertedQuote;
import com.northgate.rating.contract.BusinessType;
import com.northgate.rating.contract.PremiumRating;
import com.northgate.rating.contract.RatedPremium;
import com.northgate.shared.Agent;
import com.northgate.shared.Explanation;
import com.northgate.shared.Money;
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
    private LocalDate cancelledFrom;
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
        var version = new PolicyVersion(1, quote.insuredValue(), quote.premium(), term.start(), false);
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

    /**
     * Insures another value from a date on. Endorsements which take effect after the date are taken back first, and then
     * the premium of the days left changes by the difference to the version of that date. With the value of that version
     * it only takes back the later ones. The rating is asked last: it rejects a value outside the limits, and every
     * other rule comes first.
     *
     * @throws com.northgate.shared.BusinessRuleViolation the first rule that the change breaks
     */
    public void endorse(
            Money insuredValue,
            LocalDate effectiveDate,
            String reason,
            Agent author,
            Instant now,
            LocalDate today,
            Supplier<MovementId> movementIds,
            PremiumRating rating) {
        Explanation.require(reason);
        requireActive(today);
        requireDateInTerm(effectiveDate, today);
        PolicyVersion before = versionInForceOn(effectiveDate).orElseThrow();
        if (insuredValue.compareTo(before.insuredValue()) == 0) {
            if (before.equals(newest())) {
                throw new InsuredValueUnchanged();
            }
            reverseAfter(effectiveDate, reason, author, now, movementIds);
            return;
        }
        RatedPremium premium = rating.rate(businessType(), insuredValue);
        reverseAfter(effectiveDate, reason, author, now, movementIds);
        versions.add(new PolicyVersion(versions.size() + 1, insuredValue, premium, effectiveDate, false));
        movements.add(new PremiumMovement(
                movementIds.get(),
                MovementType.ENDORSEMENT,
                effectiveDate,
                additionalPremium(before, versions.getLast()),
                reason,
                author,
                now));
    }

    /**
     * Ends the cover: the date is the first day without it. Endorsements which take effect after the date are reversed,
     * newest first, and then the premium in force on the date is refunded for the days left.
     *
     * @throws com.northgate.shared.BusinessRuleViolation the first rule that the change breaks
     */
    public void cancel(
            LocalDate effectiveDate,
            String reason,
            Agent author,
            Instant now,
            LocalDate today,
            Supplier<MovementId> movementIds) {
        Explanation.require(reason);
        requireActive(today);
        requireDateInTerm(effectiveDate, today);
        // Before the date of the cancellation, which changes which version is in force.
        Money annual = versionInForceOn(effectiveDate).orElseThrow().premium().annualPremium();
        reverseAfter(effectiveDate, reason, author, now, movementIds);
        movements.add(new PremiumMovement(
                movementIds.get(),
                MovementType.CANCELLATION,
                effectiveDate,
                term().proRata(annual, effectiveDate).negate(),
                reason,
                author,
                now));
        cancelledFrom = effectiveDate;
    }

    /** Reverses the endorsements that take effect after the date, newest first, each with the opposite of its amount. */
    private void reverseAfter(
            LocalDate date, String reason, Agent author, Instant now, Supplier<MovementId> movementIds) {
        for (PolicyVersion version = newest(); version.effectiveFrom().isAfter(date); version = newest()) {
            versions.set(version.number() - 1, version.asReversed());
            movements.add(new PremiumMovement(
                    movementIds.get(),
                    MovementType.ENDORSEMENT,
                    version.effectiveFrom(),
                    additionalPremium(newest(), version).negate(),
                    "Reversal of the endorsement from " + version.effectiveFrom() + " (version " + version.number()
                            + "): " + reason,
                    author,
                    now));
        }
    }

    /** What an endorsement adds for the days left. A reversal finds the same amount: both versions never change. */
    private Money additionalPremium(PolicyVersion before, PolicyVersion after) {
        Money difference =
                after.premium().annualPremium().minus(before.premium().annualPremium());
        return term().proRata(difference, after.effectiveFrom());
    }

    /** Without the reversed ones. The first version is never reversed: it starts with the term. */
    private PolicyVersion newest() {
        return versions.stream()
                .filter(version -> !version.reversed())
                .max(Comparator.comparingInt(PolicyVersion::number))
                .orElseThrow();
    }

    private void requireActive(LocalDate today) {
        PolicyStatus status = status(today);
        if (status == PolicyStatus.CANCELLED) {
            throw new PolicyCancelled();
        }
        if (status == PolicyStatus.EXPIRED) {
            throw new PolicyExpired();
        }
    }

    /** Within the term and not in the past. */
    private void requireDateInTerm(LocalDate date, LocalDate today) {
        LocalDate first = today.isAfter(term().start()) ? today : term().start();
        if (date.isBefore(first) || date.isAfter(term().end())) {
            throw new EffectiveDateOutOfRange(first, term().end());
        }
    }

    public PolicyStatus status(LocalDate today) {
        return PolicyStatus.of(cancelledFrom, term().end(), today);
    }

    /**
     * Empty exactly when a version is in force on the date. A cancellation that is effective before the term starts is
     * the reason also then, because the policy never starts.
     */
    public Optional<NoPremiumReason> noPremiumReasonOn(LocalDate date) {
        LocalDate fromStart = date.isBefore(term().start()) ? term().start() : date;
        if (cancelledFrom != null && !fromStart.isBefore(cancelledFrom)) {
            return Optional.of(NoPremiumReason.CANCELLED);
        }
        if (date.isBefore(term().start())) {
            return Optional.of(NoPremiumReason.NOT_STARTED);
        }
        return date.isAfter(term().end()) ? Optional.of(NoPremiumReason.ENDED) : Optional.empty();
    }

    /** Empty outside the term and from the date of the cancellation. */
    public Optional<PolicyVersion> versionInForceOn(LocalDate date) {
        if (noPremiumReasonOn(date).isPresent()) {
            return Optional.empty();
        }
        return versions.stream()
                .filter(version ->
                        !version.reversed() && !version.effectiveFrom().isAfter(date))
                .max(Comparator.comparingInt(PolicyVersion::number));
    }

    /** One state for each version, in the order of {@link #versions()}. */
    public List<VersionState> versionStatesOn(LocalDate date) {
        return versions.stream().map(version -> stateOn(version, date)).toList();
    }

    /**
     * A change never starts before an earlier one that is not reversed, so a version that is ever in force is so on its
     * first day.
     */
    private VersionState stateOn(PolicyVersion version, LocalDate date) {
        if (version.reversed()) {
            return VersionState.REVERSED;
        }
        if (isInForceOn(version, date)) {
            return VersionState.IN_FORCE;
        }
        boolean comesLater = version.effectiveFrom().isAfter(date) && isInForceOn(version, version.effectiveFrom());
        return comesLater ? VersionState.SCHEDULED : VersionState.NOT_IN_FORCE;
    }

    private boolean isInForceOn(PolicyVersion version, LocalDate date) {
        return versionInForceOn(date).filter(version::equals).isPresent();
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
