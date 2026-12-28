package com.northgate.policy.request;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.northgate.policy.model.PolicyId;
import com.northgate.policy.model.PolicyNumber;
import com.northgate.policy.model.PolicyStatus;
import com.northgate.policy.port.SortDirection;
import com.northgate.policy.response.PolicyPageResponse;
import com.northgate.policy.result.PolicyPage;
import com.northgate.policy.result.PolicySummary;
import com.northgate.rating.contract.BusinessType;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

class PolicySearchRequestTest {

    @Test
    void R06_AC3_the_default_is_the_first_page_of_20() {
        var request = new PolicySearchRequest(null, null, null, null, null, null);

        assertThat(request.q()).isNull();
        assertThat(request.page()).isZero();
        assertThat(request.size()).isEqualTo(20);
    }

    @Test
    void R06_AC1_the_outer_spaces_of_the_text_do_not_count() {
        assertThat(new PolicySearchRequest("  Corner  Shop ", null, null, null, null, null).q())
                .isEqualTo("Corner  Shop");
    }

    @ParameterizedTest
    @ValueSource(strings = {"", " ", "   "})
    void R06_AC1_a_blank_text_is_no_text(String text) {
        assertThat(new PolicySearchRequest(text, null, null, null, null, null).q())
                .isNull();
    }

    @Test
    void S19_AC2_a_request_without_direction_is_ascending() {
        assertThat(new PolicySearchRequest(null, null, null, null, null, null).direction())
                .isEqualTo(SortDirection.ASC);
        assertThat(new PolicySearchRequest(null, null, null, SortDirection.DESC, null, null).direction())
                .isEqualTo(SortDirection.DESC);
    }

    @Test
    void R06_AC1_a_page_response_copies_the_rows() {
        var id = UUID.randomUUID();
        var start = LocalDate.parse("2026-12-23");
        var end = LocalDate.parse("2027-12-22");
        var row = new PolicySummary(
                new PolicyId(id),
                PolicyNumber.of(123),
                "Bar",
                BusinessType.RESTAURANT,
                PolicyStatus.ACTIVE,
                start,
                end);

        var response = PolicyPageResponse.of(new PolicyPage(List.of(row), 1, 20, 21));

        assertThat(response.items())
                .containsExactly(new PolicyPageResponse.Item(
                        id, "NC-000123", "Bar", BusinessType.RESTAURANT, PolicyStatus.ACTIVE, start, end));
        assertThat(response.page()).isEqualTo(1);
        assertThat(response.size()).isEqualTo(20);
        assertThat(response.totalItems()).isEqualTo(21);
        assertThat(response.totalPages()).isEqualTo(2);
        assertThatThrownBy(() -> response.items().clear()).isInstanceOf(UnsupportedOperationException.class);
    }
}
