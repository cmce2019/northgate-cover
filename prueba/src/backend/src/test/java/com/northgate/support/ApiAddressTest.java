package com.northgate.support;

import static org.assertj.core.api.Assertions.assertThat;

import java.net.InetAddress;
import java.net.UnknownHostException;
import org.apache.coyote.AbstractProtocol;
import org.junit.jupiter.api.Test;
import org.springframework.boot.autoconfigure.ImportAutoConfiguration;
import org.springframework.boot.builder.SpringApplicationBuilder;
import org.springframework.boot.tomcat.TomcatWebServer;
import org.springframework.boot.tomcat.autoconfigure.servlet.TomcatServletWebServerAutoConfiguration;
import org.springframework.boot.web.server.context.WebServerApplicationContext;
import org.springframework.context.annotation.Configuration;

class ApiAddressTest {

    // macOS can give port 0 on every address a port that another program has on 127.0.0.1, and that program then gets
    // the requests of the test.
    @Test
    void RISK_10_the_api_started_by_a_java_test_listens_only_on_the_loopback_address() throws UnknownHostException {
        try (var context = new SpringApplicationBuilder(WebServerOnly.class).run("--server.port=0")) {
            var server = (TomcatWebServer) ((WebServerApplicationContext) context).getWebServer();
            var protocol =
                    (AbstractProtocol<?>) server.getTomcat().getConnector().getProtocolHandler();

            assertThat(protocol.getAddress()).isEqualTo(InetAddress.getByName("127.0.0.1"));
        }
    }

    @Configuration(proxyBeanMethods = false)
    @ImportAutoConfiguration(TomcatServletWebServerAutoConfiguration.class)
    static class WebServerOnly {}
}
