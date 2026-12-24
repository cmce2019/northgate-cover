package com.northgate.app;

import org.springframework.boot.SpringApplication;
import org.springframework.boot.WebApplicationType;
import org.springframework.boot.autoconfigure.ImportAutoConfiguration;
import org.springframework.boot.flyway.autoconfigure.FlywayAutoConfiguration;

/**
 * The step of compose.yaml that runs the migrations, with the owner of the tables, and ends. So the backend never has
 * that password. It starts only Flyway and serves no HTTP. Not a {@code @Configuration}: the scan of the backend must
 * not find it.
 */
@ImportAutoConfiguration(FlywayAutoConfiguration.class)
public final class Migrations {

    public static void main(String[] args) {
        var application = new SpringApplication(Migrations.class);
        application.setWebApplicationType(WebApplicationType.NONE);
        application.run(args).close();
    }
}
