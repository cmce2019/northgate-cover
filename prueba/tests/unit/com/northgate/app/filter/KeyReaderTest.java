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
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.Timeout;

/** A reader that hangs waits for {@code end}, which nobody opens before the test is over. */
@Timeout(20)
class KeyReaderTest {

    private static final Duration SHORT = Duration.ofMillis(100);
    private static final Duration LONG = Duration.ofSeconds(10);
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

    @Test
    void E29_AC3_the_answer_of_a_reader_in_time_is_passed_on_unchanged() throws Exception {
        var keys = new Resource("{\"keys\":[]}", "application/json");

        Resource answer = new KeyReader(url -> url.equals(ADDRESS) ? keys : null, LONG).retrieveResource(ADDRESS);

        assertThat(answer).isSameAs(keys);
    }

    @Test
    void E29_AC1_the_failure_of_a_reader_in_time_is_passed_on_unchanged() {
        var refused = new IOException("refused");
        ResourceRetriever failing = url -> {
            throw refused;
        };

        Throwable failure = catchThrowable(() -> new KeyReader(failing, LONG).retrieveResource(ADDRESS));

        assertThat(failure).isSameAs(refused);
    }

    /** Only an {@code IOException} becomes a 503. */
    @Test
    void E29_AC1_every_other_failure_of_the_reader_is_an_io_failure_too() {
        var broken = new IllegalStateException("broken");
        ResourceRetriever failing = url -> {
            throw broken;
        };

        Throwable failure = catchThrowable(() -> new KeyReader(failing, LONG).retrieveResource(ADDRESS));

        assertThat(failure).isInstanceOf(IOException.class).hasCause(broken);
    }

    @Test
    void E29_AC1_an_interrupted_request_stops_the_reading_and_stays_interrupted() throws Exception {
        var seen = new CompletableFuture<Boolean>();
        var failure = new CompletableFuture<Throwable>();
        Thread request = Thread.ofPlatform().start(() -> {
            failure.complete(catchThrowable(() -> new KeyReader(hanging, LONG).retrieveResource(ADDRESS)));
            seen.complete(Thread.currentThread().isInterrupted());
        });
        assertThat(reading.await(5, TimeUnit.SECONDS)).isTrue();

        request.interrupt();

        assertThat(failure.get(5, TimeUnit.SECONDS)).isInstanceOf(InterruptedIOException.class);
        assertThat(seen.get(5, TimeUnit.SECONDS)).isTrue();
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
