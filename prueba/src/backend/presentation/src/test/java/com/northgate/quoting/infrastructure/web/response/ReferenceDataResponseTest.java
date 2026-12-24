package com.northgate.quoting.infrastructure.web.response;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.northgate.rating.api.BusinessType;
import java.util.ArrayList;
import java.util.List;
import org.junit.jupiter.api.Test;

class ReferenceDataResponseTest {

    @Test
    void R01_AC7_a_reference_data_response_copies_its_business_types() {
        var types = new ArrayList<ReferenceDataResponse.TypeResponse>();
        var response = new ReferenceDataResponse(types, null, null, 0, 0, null);

        types.add(new ReferenceDataResponse.TypeResponse(BusinessType.OFFICE, "Office", "1.20"));

        assertThat(response.businessTypes()).isEmpty();
        List<ReferenceDataResponse.TypeResponse> copy = response.businessTypes();
        assertThatThrownBy(copy::clear).isInstanceOf(UnsupportedOperationException.class);
    }
}
