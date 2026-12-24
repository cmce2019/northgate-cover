package com.northgate.quoting.infrastructure.web.request;

import com.northgate.quoting.domain.model.QuoteRequest;
import com.northgate.quoting.infrastructure.web.validation.IsoDate;
import com.northgate.quoting.infrastructure.web.validation.KnownBusinessType;
import com.northgate.rating.api.BusinessType;
import com.northgate.shared.Money;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.time.LocalDate;

/** All fields are text, so that one answer can name every wrong one. The name loses its outer spaces first. */
public record CreateQuoteRequest(
        @NotBlank @Size(max = 200) @Pattern(regexp = "\\P{Cc}*")
        String businessName,

        @NotBlank @KnownBusinessType String businessType,

        @NotBlank @Pattern(regexp = "\\d{1,9}(\\.\\d{1,2})?")
        String insuredValue,

        @NotBlank @IsoDate String startDate) {

    public CreateQuoteRequest {
        businessName = businessName == null ? null : businessName.strip();
    }

    /** Only after validation. */
    public QuoteRequest toDomain() {
        return new QuoteRequest(
                businessName, BusinessType.valueOf(businessType), Money.of(insuredValue), LocalDate.parse(startDate));
    }
}
