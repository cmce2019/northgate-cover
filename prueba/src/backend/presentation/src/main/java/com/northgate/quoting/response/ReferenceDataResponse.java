package com.northgate.quoting.infrastructure.web.response;

import com.northgate.quoting.application.result.ReferenceData;
import com.northgate.rating.api.BusinessType;
import java.util.List;

/** {@code ReferenceData} in the contract. */
public record ReferenceDataResponse(
        List<TypeResponse> businessTypes,
        String minInsuredValue,
        String maxInsuredValue,
        int maxStartDaysAhead,
        int quoteValidityDays,
        String businessTimeZone) {

    public ReferenceDataResponse {
        businessTypes = List.copyOf(businessTypes);
    }

    record TypeResponse(BusinessType code, String name, String ratePerThousand) {}

    public static ReferenceDataResponse of(ReferenceData data) {
        var types = data.businessTypes().stream()
                .map(type -> new TypeResponse(
                        type.type(), nameOf(type.type()), type.ratePerThousand().toPlainString()))
                .toList();
        return new ReferenceDataResponse(
                types,
                data.minInsuredValue().toString(),
                data.maxInsuredValue().toString(),
                data.rules().maxStartDaysAhead(),
                data.rules().validityDays(),
                data.businessTimeZone().getId());
    }

    /** Without {@code default}: a new type without a name does not compile. */
    private static String nameOf(BusinessType type) {
        return switch (type) {
            case OFFICE -> "Office";
            case RETAIL_SHOP -> "Retail shop";
            case RESTAURANT -> "Restaurant";
            case WORKSHOP -> "Workshop";
        };
    }
}
