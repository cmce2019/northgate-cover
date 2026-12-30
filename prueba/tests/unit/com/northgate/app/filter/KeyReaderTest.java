package com.northgate.app.filter;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowable;

import com.nimbusds.jose.util.Resource;
import com.nimbusds.jose.util.ResourceRetriever;
import java.io.IOException;
import java.io.InterruptedIOException;
import java.net.URI;
import java.net.URL;
import java.time.Duration;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.Timeout;

/** A reader that hangs waits for {@code end}, which nobody opens before the test is over. */
@Timeout(20)
class KeyReaderTest {
    private static final Duration SHORT = Duration.ofMillis(100);
    private static final URL ADDRESS = address();

    private final CountDownLatch end = new CountDownLatch(1);
    private final CountDownLatch reading = new CountDownLatch(1);
    private final CountDownLatch interrupted = new CountDownLatch(1);

    private final ResourceRetriever hanging = url -> {
        reading.countDown();
        try {
            end.await();
        } catch (InterruptedException e) {
            interrupted.countDown();
            throw new InterruptedIOException("interrupted");
        }
        return new Resource("too late", "application/json");
    };

    @AfterEach
    void stop() {
        end.countDown();
    }

    @Test
    void E29_AC1_a_reading_that_takes_longer_than_the_limit_is_given_up_and_interrupted() throws Exception {
        Throwable failure = catchThrowable(() -> new KeyReader(hanging, SHORT).retrieveResource(ADDRESS));

        assertThat(failure).isInstanceOf(IOException.class);
        assertThat(interrupted.await(5, TimeUnit.SECONDS)).isTrue();
    }

    private static URL address() {
        try {
            return URI.create("http://login.test/certs").toURL();
        } catch (IOException e) {
            throw new AssertionError(e);
        }
    }
}
