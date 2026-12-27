package com.northgate.acceptance.version;

import org.springframework.context.annotation.Profile;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

/** A controller that is not part of the API: no version, and an address in which the second part looks like one. */
@RestController
@Profile(VersionProbe.PROFILE)
class OutsideProbe {

    @GetMapping("/outside/probe")
    String outside() {
        return "\"outside\"";
    }
}
