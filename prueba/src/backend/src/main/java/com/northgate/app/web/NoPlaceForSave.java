package com.northgate.app.web;

/** Enough saves run already, and none ended while this one waited. */
class NoPlaceForSave extends RuntimeException {

    NoPlaceForSave() {
        super("No place for a save");
    }
}
