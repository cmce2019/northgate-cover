package com.northgate.policy.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.northgate.policy.model.PolicyId;
import com.northgate.policy.model.PolicyNumber;
import com.northgate.policy.model.PolicyStatus;
import com.northgate.policy.port.PolicySearchQuery;
import com.northgate.policy.port.PolicySort;
import com.northgate.policy.port.SortDirection;
import com.northgate.policy.result.PolicyPage;
import com.northgate.policy.result.PolicySummary;
import com.northgate.rating.contract.BusinessType;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;

class SearchPoliciesTest {

    private static final PolicySummary ROW = new PolicySummary(
            new PolicyId(UUID.randomUUID()),
            PolicyNumber.of(1),
            "Corner Shop",
            BusinessType.RETAIL_SHOP,
            PolicyStatus.ACTIVE,
            LocalDate.parse("2026-12-23"),
            LocalDate.parse("2027-12-22"));

    @Test
    void R06_AC2_today_is_the_date_in_the_business_time_zone() {
        var asked = new ArrayList<Object>();
        PolicySearchQuery query = (text, status, sort, direction, today, page, size) -> {
            asked.add(text);
            asked.add(status);
            asked.add(today);
            return new PolicyPage(List.of(ROW), page, size, 1);
        };
        var clock = Clock.fixed(Instant.parse("2027-12-22T23:00:00Z"), ZoneOffset.UTC);
        var search = new SearchPolicies(query, clock, ZoneId.of("Europe/Madrid"));

        PolicyPage page = search.search("corner", PolicyStatus.EXPIRED, null, SortDirection.ASC, 2, 10);

        assertThat(asked).containsExactly("corner", PolicyStatus.EXPIRED, LocalDate.parse("2027-12-23"));
        assertThat(page).isEqualTo(new PolicyPage(List.of(ROW), 2, 10, 1));
    }

    @Test
    void S19_AC1_the_search_asks_the_query_for_the_order_of_the_request() {
        var asked = new ArrayList<String>();
        PolicySearchQuery query = (text, status, sort, direction, today, page, size) -> {
            asked.add(sort + " " + direction);
            return new PolicyPage(List.of(), page, size, 0);
        };
        var search = new SearchPolicies(query, Clock.systemUTC(), ZoneId.of("Europe/Madrid"));

        search.search(null, null, PolicySort.TERM_END, SortDirection.DESC, 0, 20);
        search.search(null, null, PolicySort.NUMBER, SortDirection.ASC, 0, 20);

        assertThat(asked).containsExactly("TERM_END DESC", "NUMBER ASC");
    }

    @Test
    void R06_AC3_a_page_counts_its_pages() {
        assertThat(new PolicyPage(List.of(), 0, 20, 45).totalPages()).isEqualTo(3);
        assertThat(new PolicyPage(List.of(), 0, 20, 40).totalPages()).isEqualTo(2);
        assertThat(new PolicyPage(List.of(), 0, 20, 0).totalPages()).isZero();
    }

    @Test
    void R06_AC1_the_rows_of_a_page_cannot_be_changed() {
        var rows = new ArrayList<>(List.of(ROW));
        var page = new PolicyPage(rows, 0, 20, 1);
        rows.clear();

        assertThat(page.items()).containsExactly(ROW);
        assertThatThrownBy(() -> page.items().add(ROW)).isInstanceOf(UnsupportedOperationException.class);
    }
}
