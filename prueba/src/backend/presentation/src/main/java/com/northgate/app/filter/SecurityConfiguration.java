package com.northgate.app.filter;

import com.nimbusds.jose.JWSAlgorithm;
import com.nimbusds.jose.jwk.source.JWKSource;
import com.nimbusds.jose.jwk.source.JWKSourceBuilder;
import com.nimbusds.jose.proc.JWSVerificationKeySelector;
import com.nimbusds.jose.proc.SecurityContext;
import com.nimbusds.jose.util.DefaultResourceRetriever;
import com.northgate.app.version.ApiVersions;
import java.net.MalformedURLException;
import java.net.URI;
import java.net.URL;
import java.time.Duration;
import java.util.List;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.boot.security.oauth2.server.resource.autoconfigure.JwkSetUriJwtDecoderBuilderCustomizer;
import org.springframework.boot.security.oauth2.server.resource.autoconfigure.OAuth2ResourceServerProperties;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.security.config.Customizer;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.annotation.web.configurers.AbstractHttpConfigurer;
import org.springframework.security.config.annotation.web.configurers.HeadersConfigurer;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.oauth2.core.DelegatingOAuth2TokenValidator;
import org.springframework.security.oauth2.core.OAuth2TokenValidator;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.jwt.JwtClaimValidator;
import org.springframework.security.web.AuthenticationEntryPoint;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.access.AccessDeniedHandler;
import org.springframework.security.web.firewall.RequestRejectedHandler;
import org.springframework.web.servlet.HandlerExceptionResolver;

/**
 * Who may ask what: every address needs the access token of an agent, except the health check. The API only checks
 * tokens. It keeps no session and no cookie.
 */
@Configuration(proxyBeanMethods = false)
class SecurityConfiguration {

    private static final int LONGEST_AGENT_VALUE = 255;

    /** One chain without a matcher of its own, so an address that nobody thought of is closed too. */
    @Bean
    SecurityFilterChain everyAddress(
            HttpSecurity http, @Qualifier("handlerExceptionResolver") HandlerExceptionResolver exceptions)
            throws Exception {
        // The error format of every other failure. The header gives no reason.
        AuthenticationEntryPoint unauthenticated = (request, response, failure) -> {
            response.setHeader("WWW-Authenticate", "Bearer");
            exceptions.resolveException(request, response, null, failure);
        };
        AccessDeniedHandler forbidden =
                (request, response, failure) -> exceptions.resolveException(request, response, null, failure);
        return http.authorizeHttpRequests(
                        requests -> requests.requestMatchers(ApiVersions.HEALTH, ApiVersions.HEALTH + "/*")
                                .permitAll()
                                .anyRequest()
                                .hasRole("agent"))
                .oauth2ResourceServer(server -> server.jwt(Customizer.withDefaults())
                        .authenticationEntryPoint(unauthenticated)
                        .accessDeniedHandler(forbidden))
                .exceptionHandling(handling ->
                        handling.authenticationEntryPoint(unauthenticated).accessDeniedHandler(forbidden))
                .sessionManagement(sessions -> sessions.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
                // There is no cookie that another site could use.
                .csrf(AbstractHttpConfigurer::disable)
                .cors(AbstractHttpConfigurer::disable)
                .logout(AbstractHttpConfigurer::disable)
                .requestCache(AbstractHttpConfigurer::disable)
                // CorrelationFilter sets it, and reference data has its own.
                .headers(headers -> headers.cacheControl(HeadersConfigurer.CacheControlConfig::disable))
                .build();
    }

    /**
     * The firewall of Spring refuses some addresses and methods before it looks at the token. Without this bean the
     * answer is a 401 also with a good token, which would end the session of the page.
     */
    @Bean
    RequestRejectedHandler refusedByTheFirewall(
            @Qualifier("handlerExceptionResolver") HandlerExceptionResolver exceptions) {
        return (request, response, failure) -> exceptions.resolveException(request, response, null, failure);
    }

    /**
     * Added to the checks of Spring, which accept a token without an end. A token without an agent would make a change
     * without an author.
     */
    @Bean
    OAuth2TokenValidator<Jwt> tokensEndAndNameTheirAgent() {
        return new DelegatingOAuth2TokenValidator<>(List.of(
                new JwtClaimValidator<Object>("exp", end -> end != null),
                new JwtClaimValidator<Object>("sub", SecurityConfiguration::canBeStored),
                new JwtClaimValidator<Object>("name", SecurityConfiguration::canBeStored)));
    }

    /** PostgreSQL cannot store a zero byte. */
    private static boolean canBeStored(Object value) {
        return value instanceof String text
                && !text.isBlank()
                && text.length() <= LONGEST_AGENT_VALUE
                && text.indexOf('\0') < 0;
    }

    /**
     * How the keys of the login server are read. The reader of Spring asks one request after the other and forgets the
     * keys after 5 minutes (E04_AC8). This one waits at most 4 s: 1 s for another request that is reading them, and
     * 3 s for the whole reading, the search for the address included (E29_AC1). It reads them again only when a token
     * names a key that it does not know.
     */
    @Bean
    JwkSetUriJwtDecoderBuilderCustomizer keysOfTheLogin(OAuth2ResourceServerProperties properties)
            throws MalformedURLException {
        URL url = URI.create(properties.getJwt().getJwkSetUri()).toURL();
        var reader = new DefaultResourceRetriever(1_000, 2_000, JWKSourceBuilder.DEFAULT_HTTP_SIZE_LIMIT);
        JWKSource<SecurityContext> keys = JWKSourceBuilder.<SecurityContext>create(
                        url, new KeyReader(reader, Duration.ofSeconds(3)))
                .cache(JWKSourceBuilder.DEFAULT_CACHE_TIME_TO_LIVE, 1_000)
                .cacheForever()
                .refreshAheadCache(false)
                .rateLimited(false)
                .build();
        return builder -> builder.jwtProcessorCustomizer(
                processor -> processor.setJWSKeySelector(new JWSVerificationKeySelector<>(JWSAlgorithm.RS256, keys)));
    }
}
