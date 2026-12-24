package com.northgate.quoting.infrastructure.web.controller;

import com.northgate.quoting.application.service.GetReferenceData;
import com.northgate.quoting.infrastructure.web.response.ReferenceDataResponse;
import java.time.Duration;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
class ReferenceDataController {

    private static final Duration CACHED_FOR = Duration.ofMinutes(5);

    private final GetReferenceData referenceData;

    ReferenceDataController(GetReferenceData referenceData) {
        this.referenceData = referenceData;
    }

    /** The only answer that a browser may keep. */
    @GetMapping("/api/v1/reference-data")
    ResponseEntity<ReferenceDataResponse> get() {
        return ResponseEntity.ok()
                .cacheControl(CacheControl.maxAge(CACHED_FOR))
                .body(ReferenceDataResponse.of(referenceData.get()));
    }
}
