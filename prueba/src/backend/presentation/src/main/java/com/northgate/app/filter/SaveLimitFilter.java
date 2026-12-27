package com.northgate.app.filter;

import com.northgate.app.LimitsProperties;
import com.northgate.app.error.NoPlaceForSave;
import com.northgate.app.version.ApiVersions;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.util.concurrent.Semaphore;
import java.util.concurrent.TimeUnit;
import org.springframework.core.annotation.Order;
import org.springframework.http.HttpMethod;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

/**
 * Lets only a few saves run at once, fewer than there are connections. Saves that wait for a lock then never take the
 * connections that reads need. A save uses one connection at a time.
 */
@Component
// After the security filter, which is at -100: a request without a valid token never takes a place (S13).
// CorrelationFilter, before both, answers the rejection.
@Order(0)
class SaveLimitFilter extends OncePerRequestFilter {

    private final ApiVersions versions;
    private final Semaphore places;
    private final int waitSeconds;

    SaveLimitFilter(LimitsProperties limits, ApiVersions versions) {
        this.versions = versions;
        // Fair: the save that waited longest goes first.
        this.places = new Semaphore(limits.saves(), true);
        this.waitSeconds = limits.saveSeconds();
    }

    /** Every {@code POST} of the API saves. The path is the one that Tomcat decoded and normalized. */
    @Override
    protected boolean shouldNotFilter(HttpServletRequest request) {
        return !HttpMethod.POST.matches(request.getMethod()) || !versions.isApi(request.getServletPath());
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
            throws ServletException, IOException {
        takePlace();
        try {
            chain.doFilter(request, response);
        } finally {
            places.release();
        }
    }

    private void takePlace() {
        try {
            if (!places.tryAcquire(waitSeconds, TimeUnit.SECONDS)) {
                throw new NoPlaceForSave();
            }
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new NoPlaceForSave();
        }
    }
}
