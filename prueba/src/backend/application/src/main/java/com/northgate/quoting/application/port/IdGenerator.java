package com.northgate.quoting.application.port;

import java.util.UUID;

public interface IdGenerator {

    UUID newId();
}
