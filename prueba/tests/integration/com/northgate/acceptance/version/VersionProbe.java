package com.northgate.acceptance.version;

import org.springframework.context.annotation.Profile;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * One endpoint that has a version 2 and two that have only version 1. The profile keeps them out of every other test, because the
 * component scan of com.northgate also finds test classes.
 */
@RestController
@Profile(VersionProbe.PROFILE)
@RequestMapping(path = "/version-probe", version = "1")
class VersionProbe {

    static final String PROFILE = "version-probe";

    @GetMapping("/changed/{id}")
    String first() {
        return "\"first\"";
    }

    @GetMapping(path = "/changed/{id}", version = "2")
    String second() {
        return "\"second\"";
    }

    @GetMapping("/unchanged")
    String unchanged() {
        return "\"unchanged\"";
    }

    @PostMapping("/unchanged")
    String saved() {
        return "\"saved\"";
    }
}
