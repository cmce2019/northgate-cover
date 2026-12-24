package com.northgate.policy.application.result;

/**
 * The answer to a request to change a policy.
 *
 * @param replayed an earlier request with the same key made the change
 */
public record Changed(PolicyDetails details, boolean replayed) {}
