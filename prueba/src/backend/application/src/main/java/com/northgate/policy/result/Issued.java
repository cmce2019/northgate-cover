package com.northgate.policy.result;

/**
 * The answer to a request to issue.
 *
 * @param replayed an earlier request with the same key issued the policy
 */
public record Issued(PolicyDetails details, boolean replayed) {}
