package com.northgate.acceptance.errors;

import com.northgate.shared.ViolationKind;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Digits;
import jakarta.validation.constraints.Email;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.TimeUnit;
import org.springframework.context.annotation.Profile;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.dao.OptimisticLockingFailureException;
import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * Endpoints that fail on purpose. The profile keeps them out of every other test, because the component scan of
 * com.northgate also finds test classes.
 */
@RestController
@Profile(ErrorProbe.PROFILE)
@RequestMapping("/api/v1/error-probe")
class ErrorProbe {

    static final String PROFILE = "error-probe";

    enum Colour { RED, GREEN }

    record Payload(
            @NotBlank @Size(max = 3) @Pattern(regexp = "[A-Z]+") String code,
            @NotNull @Min(1) @Max(5) Integer amount,
            @Email String contact,
            @Pattern(regexp = "[a-z]+") @Email String reference,
            @Digits(integer = 1, fraction = 0) @Max(5) BigDecimal ratio,
            LocalDate date,
            Colour colour,
            UUID quoteId) {}

    record Filter(
            @NotNull Colour colour,
            @Min(0) @Max(10) Integer page,
            @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate from) {}

    @GetMapping("/violations/rule")
    void rule() {
        throw new ProbeViolation("INSURED_VALUE_OUT_OF_RANGE", ViolationKind.RULE,
                "The insured value must be between 10000.00 and 2000000.00.", "insuredValue",
                Map.of("min", "10000.00", "max", "2000000.00"));
    }

    @GetMapping("/violations/not-found")
    void notFound() {
        throw new ProbeViolation("POLICY_NOT_FOUND", ViolationKind.NOT_FOUND, "There is no such policy.", null, Map.of());
    }

    @GetMapping("/violations/conflict")
    void conflict() {
        throw new ProbeViolation("QUOTE_ALREADY_ISSUED", ViolationKind.CONFLICT, "The quote has a policy.", null, Map.of());
    }

    @GetMapping("/violations/stale")
    void stale() {
        throw new ProbeViolation("POLICY_CHANGED", ViolationKind.STALE, "The policy has changed.", null, Map.of());
    }

    @PostMapping("/bodies")
    Map<String, String> body(@Valid @RequestBody Payload payload) {
        return Map.of("code", payload.code());
    }

    @GetMapping("/filters")
    Map<String, String> filter(@Valid Filter filter) {
        return Map.of("colour", filter.colour().name());
    }

    @GetMapping("/items/{itemId}")
    Map<String, String> item(@PathVariable UUID itemId) {
        return Map.of("id", itemId.toString());
    }

    @PostMapping("/keys")
    Map<String, String> key(@RequestHeader("Idempotency-Key") UUID key) {
        return Map.of("key", key.toString());
    }

    @GetMapping("/failures/optimistic-lock")
    void optimisticLock() {
        throw new OptimisticLockingFailureException("row 17 of table policy");
    }

    @GetMapping("/failures/duplicate-key")
    void duplicateKey() {
        throw new DuplicateKeyException("unique index policy_quote_id_key");
    }

    @GetMapping("/failures/integrity")
    void integrity() {
        throw new DataIntegrityViolationException("null value in column secret_column");
    }

    @GetMapping("/failures/unexpected")
    void unexpected() {
        throw new IllegalStateException("outer-probe-text",
                new IllegalArgumentException("select secret_column from policy"));
    }

    @PostMapping("/failures/unexpected-with-body")
    void unexpectedWithBody(@RequestBody Map<String, String> body) {
        throw new IllegalStateException("failure after reading " + body.size() + " values");
    }

    @GetMapping("/cached")
    ResponseEntity<Map<String, String>> cached() {
        return ResponseEntity.ok().cacheControl(CacheControl.maxAge(300, TimeUnit.SECONDS)).body(Map.of("a", "b"));
    }
}
