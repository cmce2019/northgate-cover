package com.northgate.quoting.request;

import com.northgate.quoting.model.QuoteTerms;
import com.northgate.quoting.validation.IsoDate;
import com.northgate.quoting.validation.KnownBusinessType;
import com.northgate.quoting.validation.MaxCharacters;
import com.northgate.quoting.validation.ReadableText;
import com.northgate.rating.contract.BusinessType;
import com.northgate.shared.Money;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;
import java.time.LocalDate;

/**
 * All fields are text, so that one answer can name every wrong one. The name is read as {@link ReadableText} says, and
 * the amount loses its outer spaces.
 */
public record CreateQuoteRequest(
        @NotBlank @MaxCharacters(200) @Pattern(regexp = "[^\\p{Cc}\\p{Cs}]*")
        String businessName,

        @NotBlank @KnownBusinessType String businessType,

        @NotBlank @Pattern(regexp = "\\d{1,9}(\\.\\d{1,2})?")
        String insuredValue,

        @NotBlank @IsoDate String startDate) {

    public CreateQuoteRequest {
        businessName = ReadableText.of(businessName);
        insuredValue = insuredValue == null ? null : insuredValue.strip();
    }

    /** Only after validation. */
    public QuoteTerms toDomain() {
        return new QuoteTerms(
                businessName, BusinessType.valueOf(businessType), Money.of(insuredValue), LocalDate.parse(startDate));
    }
}
