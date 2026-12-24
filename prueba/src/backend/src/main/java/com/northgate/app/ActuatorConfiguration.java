package com.northgate.app;

import java.util.List;
import org.springframework.boot.actuate.endpoint.web.EndpointMediaTypes;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.MediaType;

@Configuration(proxyBeanMethods = false)
class ActuatorConfiguration {

    /** The contract promises {@code application/json}. The default of Spring is a type of its own. */
    @Bean
    EndpointMediaTypes endpointMediaTypes() {
        List<String> json = List.of(MediaType.APPLICATION_JSON_VALUE);
        return new EndpointMediaTypes(json, json);
    }
}
