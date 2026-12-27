package com.northgate.quoting.request;

import com.northgate.quoting.model.QuoteTerms;
import com.northgate.quoting.validation.IsoDate;
import com.northgate.quoting.validation.KnownBusinessType;
import com.northgate.rating.contract.BusinessType;
import com.northgate.shared.Money;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.time.LocalDate;

/** All fields are text, so that one answer can name every wrong one. The name and the amount lose their outer spaces first. */
public record CreateQuoteRequest(
        @NotBlank @Size(max = 200) @Pattern(regexp = "\\P{Cc}*")
        String businessName,

        @NotBlank @KnownBusinessType String businessType,

        @NotBlank @Pattern(regexp = "\\d{1,9}(\\.\\d{1,2})?")
        String insuredValue,

        @NotBlank @IsoDate String startDate) {

    public CreateQuoteRequest {
        businessName = businessName == null ? null : businessName.strip();
        insuredValue = insuredValue == null ? null : insuredValue.strip();
    }

    /** Only after validation. */
    public QuoteTerms toDomain() {
        return new QuoteTerms(
                businessName, BusinessType.valueOf(businessType), Money.of(insuredValue), LocalDate.parse(startDate));
    }
}
