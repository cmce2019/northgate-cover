package com.northgate.quoting.infrastructure.web;

import com.northgate.quoting.domain.QuoteRequest;
import com.northgate.rating.api.BusinessType;
import com.northgate.shared.Money;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.time.LocalDate;

/** All fields are text, so that one answer can name every wrong one. The name loses its outer spaces first. */
record CreateQuoteRequest(
        @NotBlank @Size(max = 200) @Pattern(regexp = "\\P{Cc}*")
        String businessName,

        @NotBlank @KnownBusinessType String businessType,

        @NotBlank @Pattern(regexp = "\\d{1,9}(\\.\\d{1,2})?")
        String insuredValue,

        @NotBlank @IsoDate String startDate) {

    CreateQuoteRequest {
        businessName = businessName == null ? null : businessName.strip();
    }

    /** Only after validation. */
    QuoteRequest toDomain() {
        return new QuoteRequest(
                businessName, BusinessType.valueOf(businessType), Money.of(insuredValue), LocalDate.parse(startDate));
    }
}
