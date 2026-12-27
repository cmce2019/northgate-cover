package com.northgate.acceptance.login;

import jakarta.servlet.Filter;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.boot.web.servlet.FilterRegistrationBean;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Profile;
import org.springframework.core.Ordered;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.servlet.DispatcherServlet;

/**
 * Endpoints that somebody could add later. The profile keeps them out of every other test, because the component scan of com.northgate
 * also finds test classes.
 */
@RestController
@Profile(EndpointProbe.PROFILE)
class EndpointProbe {

    static final String PROFILE = "endpoint-probe";
    static final String UNPROTECTED = "/api/v1/unprotected-probe";
    static final String LATER = "/api/v1/later-probe";
    static final String ELSEWHERE = "/later/probe";

    @GetMapping(UNPROTECTED)
    String unprotected() {
        return "\"open\"";
    }

    @PostMapping(LATER)
    String later() {
        return "\"later\"";
    }

    @GetMapping(ELSEWHERE)
    String elsewhere() {
        return "\"elsewhere\"";
    }

    /** Takes one address past every check of the application, so that the test has something to find. */
    @Configuration(proxyBeanMethods = false)
    @Profile(PROFILE)
    static class NoProtection {

        @Bean
        FilterRegistrationBean<Filter> aroundEveryCheck(ObjectProvider<DispatcherServlet> servlet) {
            var registration = new FilterRegistrationBean<Filter>((request, response, chain) -> {
                if (((HttpServletRequest) request).getRequestURI().equals(UNPROTECTED)) {
                    servlet.getObject().service(request, response);
                } else {
                    chain.doFilter(request, response);
                }
            });
            // Before the security filter of Spring, which is at -100.
            registration.setOrder(Ordered.HIGHEST_PRECEDENCE + 1);
            return registration;
        }
    }
}
