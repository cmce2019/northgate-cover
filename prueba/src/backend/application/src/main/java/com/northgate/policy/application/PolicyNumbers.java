package com.northgate.policy.application;

import com.northgate.policy.domain.PolicyNumber;

public interface PolicyNumbers {

    /** A number that no other policy has. Gaps are allowed. */
    PolicyNumber next();
}
