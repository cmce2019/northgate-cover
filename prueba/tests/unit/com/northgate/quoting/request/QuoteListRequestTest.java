package com.northgate.quoting.request;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.northgate.quoting.model.Agent;
import com.northgate.quoting.model.QuoteStatus;
import com.northgate.quoting.port.SortDirection;
import com.northgate.quoting.response.QuotePageResponse;
import com.northgate.quoting.response.QuoteResponse;
import com.northgate.quoting.result.QuotePage;
import com.northgate.quoting.result.QuoteSummary;
import com.northgate.rating.contract.BusinessType;
import com.northgate.shared.Money;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;

class QuoteListRequestTest {

    @Test
    void R07_AC8_the_default_is_the_first_page_of_20() {
        var request = new QuoteListRequest(null, null, null, null, null);

        assertThat(request.page()).isZero();
        assertThat(request.size()).isEqualTo(20);
    }

    @Test
    void S19_AC2_a_request_without_direction_is_ascending() {
        assertThat(new QuoteListRequest(null, null, null, null, null).direction())
                .isEqualTo(SortDirection.ASC);
        assertThat(new QuoteListRequest(null, null, SortDirection.DESC, null, null).direction())
                .isEqualTo(SortDirection.DESC);
    }

    @Test
    void R07_AC8_a_page_response_copies_the_rows_as_text_amounts() {
        var id = UUID.randomUUID();
        var day = LocalDate.parse("2027-01-22");
        var row = new QuoteSummary(
                id,
                "Bar",
                BusinessType.RESTAURANT,
                Money.of("600000"),
                Money.of("2244"),
                day,
                day,
                QuoteStatus.READY,
                new Agent("agent-a", "Agent A"));

        QuotePageResponse response = QuotePageResponse.of(new QuotePage(List.of(row), 1, 20, 21));

        assertThat(response)
                .isEqualTo(new QuotePageResponse(
                        List.of(new QuotePageResponse.Item(
                                id,
                                "Bar",
                                BusinessType.RESTAURANT,
                                "600000.00",
                                "2244.00",
                                day,
                                day,
                                QuoteStatus.READY,
                                new QuoteResponse.AgentResponse("agent-a", "Agent A"))),
                        1,
                        20,
                        21,
                        2));
        assertThatThrownBy(() -> response.items().clear()).isInstanceOf(UnsupportedOperationException.class);
    }
}
