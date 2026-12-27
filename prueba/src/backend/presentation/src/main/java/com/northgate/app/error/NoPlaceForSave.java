package com.northgate.app.error;

/** Enough saves run already, and none ended while this one waited. */
public class NoPlaceForSave extends RuntimeException {

    public NoPlaceForSave() {
        super("No place for a save");
    }
}
