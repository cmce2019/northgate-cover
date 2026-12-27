package com.northgate.app.filter;

import static org.assertj.core.api.Assertions.assertThat;

import com.nimbusds.jose.KeySourceException;
import com.nimbusds.jose.jwk.JWK;
import com.nimbusds.jose.jwk.JWKMatcher;
import com.nimbusds.jose.jwk.JWKSelector;
import com.nimbusds.jose.jwk.JWKSet;
import com.nimbusds.jose.jwk.OctetSequenceKey;
import java.io.IOException;
import java.time.Duration;
import java.util.Arrays;
import java.util.List;
import java.util.Set;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.stream.IntStream;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.Timeout;

/**
 * What requests share while the keys of the login server are read, where a request at a time shows nothing. A reader
 * waits for {@code answer}, so a test decides when the reading ends.
 */
@Timeout(20)
class SharedKeysTest {

    private static final Duration PATIENCE = Duration.ofSeconds(5);

    private final CountDownLatch answer = new CountDownLatch(1);
    private final AtomicInteger readings = new AtomicInteger();

    /** So no thread of a failed test stays behind. */
    @AfterEach
    void stop() {
        answer.countDown();
    }

    @Test
    void E33_AC1_requests_that_wait_together_all_get_the_key_of_one_reading() throws Exception {
        var keys = new SharedKeys(() -> {
            readings.incrementAndGet();
            answer.await();
            return keys("new");
        });
        List<Request> requests = waiting(keys, 3, "new");

        answer.countDown();

        for (Request request : requests) {
            assertThat(request.found()).containsExactly("new");
        }
        assertThat(readings).hasValue(1);
    }

    @Test
    void E33_AC2_requests_that_waited_do_not_read_again_for_a_key_that_is_not_there() throws Exception {
        var keys = new SharedKeys(() -> {
            readings.incrementAndGet();
            answer.await();
            return keys("another");
        });
        List<Request> requests = waiting(keys, 3, "nobody");

        answer.countDown();

        for (Request request : requests) {
            assertThat(request.found()).isEmpty();
        }
        assertThat(readings).hasValue(1);
        // A request that comes after that reading does read: the key may be new.
        assertThat(ids(keys.get(selector("nobody"), null))).isEmpty();
        assertThat(readings).hasValue(2);
    }

    /** The first one is interrupted, because it is the one that started the reading. */
    @Test
    void E33_AC1_an_interrupted_request_ends_and_stays_interrupted_and_the_others_still_get_the_keys()
            throws Exception {
        var keys = new SharedKeys(() -> {
            readings.incrementAndGet();
            answer.await();
            return keys("new");
        });
        Request first = waiting(keys, 1, "new").getFirst();
        Request second = waiting(keys, 1, "new").getFirst();

        first.thread().interrupt();

        assertThat(first.failure()).isInstanceOf(KeySourceException.class);
        assertThat(first.stayedInterrupted()).isTrue();
        answer.countDown();
        assertThat(second.found()).containsExactly("new");
        assertThat(readings).hasValue(1);
    }

    @Test
    void E33_AC1_a_failed_reading_fails_everybody_who_waits_and_the_next_request_reads_again() throws Exception {
        var refused = new IOException("refused");
        var keys = new SharedKeys(() -> {
            if (readings.incrementAndGet() == 1) {
                answer.await();
                throw refused;
            }
            return keys("new");
        });
        List<Request> requests = waiting(keys, 3, "new");

        answer.countDown();

        List<Throwable> failures = requests.stream().map(Request::failure).toList();
        assertThat(failures)
                .allSatisfy(failure -> assertThat(failure)
                        .isInstanceOf(KeySourceException.class)
                        .hasCause(refused))
                .doesNotHaveDuplicates();
        assertThat(readings).hasValue(1);
        assertThat(ids(keys.get(selector("new"), null))).containsExactly("new");
        assertThat(readings).hasValue(2);
    }

    @Test
    void E33_AC1_a_reader_that_throws_an_error_does_not_block_the_next_request() throws Exception {
        var broken = new AssertionError("broken");
        var keys = new SharedKeys(() -> {
            if (readings.incrementAndGet() == 1) {
                throw broken;
            }
            return keys("new");
        });

        Request first = request(keys, "new");

        assertThat(first.failure()).isInstanceOf(KeySourceException.class).hasCause(broken);
        assertThat(request(keys, "new").found()).containsExactly("new");
        assertThat(readings).hasValue(2);
    }

    @Test
    void E29_AC3_a_known_key_is_given_while_a_reading_runs() throws Exception {
        var keys = new SharedKeys(() -> {
            if (readings.incrementAndGet() == 1) {
                return keys("old");
            }
            answer.await();
            return keys("new");
        });
        assertThat(ids(keys.get(selector("old"), null))).containsExactly("old");
        Request unknown = waiting(keys, 1, "new").getFirst();

        assertThat(request(keys, "old").found()).containsExactly("old");

        answer.countDown();
        assertThat(unknown.found()).containsExactly("new");
    }

    /** It finds no key in the old ones, and before it goes on another request has read the new ones. */
    @Test
    void E33_AC1_a_request_that_looked_just_before_a_reading_ended_uses_its_keys_without_another_one()
            throws Exception {
        var keys = new SharedKeys(() -> keys(readings.incrementAndGet() == 1 ? "old" : "new"));
        assertThat(ids(keys.get(selector("old"), null))).containsExactly("old");
        var looked = new CountDownLatch(1);
        var held = new AtomicBoolean();
        Request slow =
                request(keys, new JWKSelector(new JWKMatcher(null, null, null, null, Set.of("new"), false, false) {
                    @Override
                    public boolean matches(JWK key) {
                        if (held.compareAndSet(false, true)) {
                            looked.countDown();
                            await(answer);
                        }
                        return super.matches(key);
                    }
                }));
        assertThat(looked.await(PATIENCE.toSeconds(), TimeUnit.SECONDS)).isTrue();
        assertThat(ids(keys.get(selector("new"), null))).containsExactly("new");

        answer.countDown();

        assertThat(slow.found()).containsExactly("new");
        assertThat(readings).hasValue(2);
    }

    /** A request in a thread of its own, as the API has one for each. */
    private record Request(Thread thread, CompletableFuture<List<String>> result, CompletableFuture<Boolean> mark) {

        List<String> found() throws Exception {
            return result.get(PATIENCE.toSeconds(), TimeUnit.SECONDS);
        }

        Throwable failure() {
            try {
                throw new AssertionError("It found " + found());
            } catch (ExecutionException e) {
                return e.getCause();
            } catch (Exception e) {
                throw new AssertionError(e);
            }
        }

        boolean stayedInterrupted() throws Exception {
            return mark.get(PATIENCE.toSeconds(), TimeUnit.SECONDS);
        }
    }

    private static Request request(SharedKeys keys, String id) {
        return request(keys, selector(id));
    }

    private static Request request(SharedKeys keys, JWKSelector selector) {
        var result = new CompletableFuture<List<String>>();
        var mark = new CompletableFuture<Boolean>();
        Thread thread = Thread.ofPlatform().daemon().start(() -> {
            try {
                result.complete(ids(keys.get(selector, null)));
            } catch (Throwable failure) {
                result.completeExceptionally(failure);
            }
            mark.complete(Thread.currentThread().isInterrupted());
        });
        return new Request(thread, result, mark);
    }

    /**
     * Requests that all wait for the reading: it cannot end before the test lets it, and a thread that waits for it has
     * nothing else to wait for.
     */
    private static List<Request> waiting(SharedKeys keys, int count, String id) {
        List<Request> requests =
                IntStream.range(0, count).mapToObj(i -> request(keys, id)).toList();
        long end = System.nanoTime() + PATIENCE.toNanos();
        while (!requests.stream().allMatch(request -> request.thread().getState() == Thread.State.WAITING)) {
            assertThat(System.nanoTime())
                    .as("every request waits for the reading")
                    .isLessThan(end);
            Thread.onSpinWait();
        }
        return requests;
    }

    private static void await(CountDownLatch latch) {
        try {
            latch.await();
        } catch (InterruptedException e) {
            throw new AssertionError(e);
        }
    }

    private static JWKSelector selector(String id) {
        return new JWKSelector(new JWKMatcher.Builder().keyID(id).build());
    }

    private static List<String> ids(List<JWK> keys) {
        return keys.stream().map(JWK::getKeyID).toList();
    }

    private static JWKSet keys(String... ids) {
        return new JWKSet(Arrays.stream(ids)
                .map(id -> (JWK)
                        new OctetSequenceKey.Builder(new byte[32]).keyID(id).build())
                .toList());
    }
}
