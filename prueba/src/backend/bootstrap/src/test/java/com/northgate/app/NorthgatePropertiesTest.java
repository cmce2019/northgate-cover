package com.northgate.app;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowable;

import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.WebApplicationType;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.context.annotation.Configuration;

@ExtendWith(OutputCaptureExtension.class)
class NorthgatePropertiesTest {

    @Configuration(proxyBeanMethods = false)
    @EnableConfigurationProperties(NorthgateProperties.class)
    static class OnlyProperties {}

    @ParameterizedTest(name = "{0}=\"{1}\"")
    @CsvSource({
        "NORTHGATE_TIME_ZONE, '',              northgate.time-zone",
        "NORTHGATE_TIME_ZONE, Europe/Atlantis, northgate.time-zone",
        "NORTHGATE_AGENT_ID, '   ',            northgate.agent.id",
        "NORTHGATE_AGENT_NAME, '',             northgate.agent.name"
    })
    void R01_AC1_does_not_start_and_names_the_wrong_property(
            String variable, String value, String property, CapturedOutput output) {
        var application = new SpringApplication(OnlyProperties.class);
        application.setWebApplicationType(WebApplicationType.NONE);

        Throwable failure = catchThrowable(
                () -> application.run("--" + variable + "=" + value).close());

        assertThat(failure).isNotNull();
        assertThat(output).contains(property);
    }
}
