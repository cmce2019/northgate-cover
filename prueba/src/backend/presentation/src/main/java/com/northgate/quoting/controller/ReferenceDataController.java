package com.northgate.quoting.controller;

import com.northgate.quoting.response.ReferenceDataResponse;
import com.northgate.quoting.service.GetReferenceData;
import java.time.Duration;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping(path = "/reference-data", version = "1")
class ReferenceDataController {

    private static final Duration CACHED_FOR = Duration.ofMinutes(5);

    private final GetReferenceData referenceData;

    ReferenceDataController(GetReferenceData referenceData) {
        this.referenceData = referenceData;
    }

    /** The only answer that a browser may keep. */
    @GetMapping
    ResponseEntity<ReferenceDataResponse> get() {
        return ResponseEntity.ok()
                .cacheControl(CacheControl.maxAge(CACHED_FOR))
                .body(ReferenceDataResponse.of(referenceData.get()));
    }
}
