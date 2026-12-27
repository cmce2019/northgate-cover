package com.northgate.policy.infrastructure.web.response;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.util.ArrayList;
import org.junit.jupiter.api.Test;

class PolicyResponseTest {

    @Test
    void R02_AC1_a_policy_response_copies_its_versions_and_movements() {
        var versions = new ArrayList<PolicyResponse.VersionResponse>();
        var movements = new ArrayList<PolicyResponse.MovementResponse>();
        var response = new PolicyResponse(
                null, null, null, null, null, null, null, null, null, null, null, versions, movements);

        versions.add(new PolicyResponse.VersionResponse(1, null, null, null, null, null));
        movements.add(new PolicyResponse.MovementResponse(null, null, null, null, null, null, null));

        assertThat(response.versions()).isEmpty();
        assertThat(response.movements()).isEmpty();
        assertThatThrownBy(() -> response.versions().clear()).isInstanceOf(UnsupportedOperationException.class);
        assertThatThrownBy(() -> response.movements().clear()).isInstanceOf(UnsupportedOperationException.class);
    }
}
