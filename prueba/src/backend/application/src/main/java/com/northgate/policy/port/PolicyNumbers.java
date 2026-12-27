package com.northgate.policy.port;

import com.northgate.policy.model.PolicyNumber;

public interface PolicyNumbers {

    /** A number that no other policy has. Gaps are allowed. */
    PolicyNumber next();
}
