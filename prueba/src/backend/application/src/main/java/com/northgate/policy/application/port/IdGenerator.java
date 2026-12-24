package com.northgate.policy.application.port;

import java.util.UUID;

public interface IdGenerator {

    UUID newId();
}
