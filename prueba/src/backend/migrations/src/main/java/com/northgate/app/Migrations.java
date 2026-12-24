package com.northgate.app;

import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.Base64;
import javax.crypto.Mac;
import javax.crypto.SecretKeyFactory;
import javax.crypto.spec.PBEKeySpec;
import javax.crypto.spec.SecretKeySpec;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.WebApplicationType;
import org.springframework.boot.autoconfigure.ImportAutoConfiguration;
import org.springframework.boot.flyway.autoconfigure.FlywayAutoConfiguration;
import org.springframework.boot.flyway.autoconfigure.FlywayConfigurationCustomizer;
import org.springframework.context.annotation.Bean;
import org.springframework.core.env.Environment;

/**
 * The step of compose.yaml that runs the migrations, with the owner of the tables, and ends. So the backend never has
 * that password. It starts only Flyway and serves no HTTP. Not a {@code @Configuration}: the scan of the backend must
 * not find it.
 *
 * <p>The password of the user of the backend, {@code DB_APP_PASSWORD}, never leaves this process: PostgreSQL gets only
 * its SCRAM verifier, which is what it stores anyway. A statement that is stopped can reach a log.
 */
@ImportAutoConfiguration(FlywayAutoConfiguration.class)
public final class Migrations {

    /** The ones of PostgreSQL. */
    private static final int ITERATIONS = 4096;

    private static final int SALT_BYTES = 16;
    private static final int KEY_BITS = 256;
    private static final String HMAC = "HmacSHA256";

    public static void main(String[] args) {
        var application = new SpringApplication(Migrations.class);
        application.setWebApplicationType(WebApplicationType.NONE);
        application.run(args).close();
    }

    /** How beforeMigrate.sql gets the verifier. Without a password it gets nothing. */
    @Bean
    // initSql: its replacement, a callback afterConnect, is for the update of Flyway that removes it.
    @SuppressWarnings("deprecation")
    FlywayConfigurationCustomizer verifierOfTheBackendUser(Environment environment) {
        return flyway -> {
            String password = environment.getProperty("DB_APP_PASSWORD", "");
            if (!password.isEmpty()) {
                var salt = new byte[SALT_BYTES];
                new SecureRandom().nextBytes(salt);
                // A verifier has only Base64, digits and separators: nothing that could end the string.
                flyway.initSql("set northgate.app_password = '" + verifier(password, salt) + "'");
            }
        };
    }

    /**
     * SCRAM-SHA-256 of RFC 5802, as PostgreSQL writes it. With the JDK only: the driver is for persistence (ARC-11).
     * It does not apply SASLprep, which changes nothing in an ASCII password such as the ones of run.sh.
     */
    static String verifier(String password, byte[] salt) {
        var key = new PBEKeySpec(password.toCharArray(), salt, ITERATIONS, KEY_BITS);
        try {
            byte[] salted = SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256")
                    .generateSecret(key)
                    .getEncoded();
            byte[] storedKey = MessageDigest.getInstance("SHA-256").digest(hmac(salted, "Client Key"));
            var base64 = Base64.getEncoder();
            return "SCRAM-SHA-256$" + ITERATIONS + ":" + base64.encodeToString(salt) + "$"
                    + base64.encodeToString(storedKey) + ":" + base64.encodeToString(hmac(salted, "Server Key"));
        } catch (GeneralSecurityException e) {
            throw new IllegalStateException("Java cannot calculate a SCRAM-SHA-256 verifier", e);
        } finally {
            key.clearPassword();
        }
    }

    private static byte[] hmac(byte[] key, String text) throws GeneralSecurityException {
        var mac = Mac.getInstance(HMAC);
        mac.init(new SecretKeySpec(key, HMAC));
        return mac.doFinal(text.getBytes(StandardCharsets.UTF_8));
    }
}
