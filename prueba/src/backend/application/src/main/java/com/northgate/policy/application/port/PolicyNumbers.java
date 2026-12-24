package com.northgate.policy.application.port;

import com.northgate.policy.domain.model.PolicyNumber;

public interface PolicyNumbers {

    /** A number that no other policy has. Gaps are allowed. */
    PolicyNumber next();
}
