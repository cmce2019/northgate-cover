package com.northgate.quoting.infrastructure.web;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.util.ArrayList;
import java.util.List;
import org.junit.jupiter.api.Test;

class QuoteResponseTest {

    @Test
    void R01_AC1_a_quote_response_copies_its_review_reasons() {
        var reasons = new ArrayList<QuoteResponse.ReviewReason>();
        var response = new QuoteResponse(null, null, null, null, null, null, null, null, null, null, reasons, null);

        reasons.add(new QuoteResponse.ReviewReason("code", "threshold"));

        assertThat(response.reviewReasons()).isEmpty();
        List<QuoteResponse.ReviewReason> copy = response.reviewReasons();
        assertThatThrownBy(copy::clear).isInstanceOf(UnsupportedOperationException.class);
    }
}
