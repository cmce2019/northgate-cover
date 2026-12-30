package com.northgate.shared;

/** The agent who does the current request. Text and no domain type, because {@code app} implements it. */
public interface CurrentAgent {

    String id();

    String name();
}
