package com.northgate.app.filter;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.northgate.app.LimitsProperties;
import com.northgate.app.error.NoPlaceForSave;
import com.northgate.app.version.ApiVersions;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import java.io.IOException;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;

class SaveLimitFilterTest {

    private static final int SAVES = 5;

    private static final LimitsProperties LIMITS = new LimitsProperties(10, 2, 3, 5, 6, SAVES, 1);

    private SaveLimitFilter filter = new SaveLimitFilter(LIMITS, new ApiVersions());
    private final ExecutorService threads = Executors.newCachedThreadPool();
    private final CountDownLatch end = new CountDownLatch(1);

    @AfterEach
    void stop() {
        end.countDown();
        threads.close();
    }

    private void send(String method, String path, FilterChain chain) throws ServletException, IOException {
        var request = new MockHttpServletRequest(method, path);
        request.setServletPath(path);
        filter.doFilter(request, new MockHttpServletResponse(), chain);
    }

    private boolean reaches(String method, String path) throws ServletException, IOException {
        List<String> reached = new ArrayList<>();
        send(method, path, (request, response) -> reached.add(path));
        return !reached.isEmpty();
    }

    /** Returns when every one of them holds its place. */
    private List<CompletableFuture<Void>> running(String method, int requests) throws InterruptedException {
        var inside = new CountDownLatch(requests);
        List<CompletableFuture<Void>> running = new ArrayList<>();
        for (int i = 0; i < requests; i++) {
            running.add(CompletableFuture.runAsync(
                    () -> {
                        try {
                            send(method, "/api/v1/quotes", (request, response) -> {
                                inside.countDown();
                                awaitEnd();
                            });
                        } catch (ServletException | IOException e) {
                            throw new IllegalStateException(e);
                        }
                    },
                    threads));
        }
        assertThat(inside.await(5, TimeUnit.SECONDS)).isTrue();
        return running;
    }

    private void awaitEnd() {
        try {
            assertThat(end.await(10, TimeUnit.SECONDS)).isTrue();
        } catch (InterruptedException e) {
            throw new IllegalStateException(e);
        }
    }

    @Test
    void S36_AC5_a_save_of_every_supported_version_needs_a_place_and_of_another_version_none() throws Exception {
        filter = new SaveLimitFilter(LIMITS, new ApiVersions(List.of("1", "2")));
        running("POST", SAVES);

        assertThatThrownBy(() -> reaches("POST", "/api/v2/policies")).isInstanceOf(NoPlaceForSave.class);
        assertThat(reaches("POST", "/api/v3/policies")).isTrue();
    }

    @Test
    void S13_AC3_the_sixth_save_waits_and_is_rejected() throws Exception {
        running("POST", SAVES);
        long start = System.nanoTime();

        assertThatThrownBy(() -> reaches("POST", "/api/v1/policies")).isInstanceOf(NoPlaceForSave.class);

        assertThat(System.nanoTime() - start).isGreaterThanOrEqualTo(TimeUnit.SECONDS.toNanos(1));
    }

    @Test
    void S13_AC3_a_save_takes_the_place_of_one_that_ends() throws Exception {
        List<CompletableFuture<Void>> saves = running("POST", SAVES);
        end.countDown();
        saves.forEach(CompletableFuture::join);

        assertThat(reaches("POST", "/api/v1/policies")).isTrue();
    }

    @Test
    void S13_AC3_the_place_is_free_again_after_an_error() throws Exception {
        for (int i = 0; i <= SAVES; i++) {
            assertThatThrownBy(() -> send("POST", "/api/v1/quotes", (request, response) -> {
                        throw new IOException("lost");
                    }))
                    .isInstanceOf(IOException.class);
        }
    }

    @ParameterizedTest
    @CsvSource({"GET, /api/v1/policies", "POST, /api/v2/quotes", "POST, /other"})
    void S13_AC3_only_a_save_of_the_api_needs_a_place(String method, String path) throws Exception {
        running("POST", SAVES);

        assertThat(reaches(method, path)).isTrue();
    }

    @Test
    void S13_AC3_a_read_never_takes_a_place() throws Exception {
        running("GET", SAVES);

        assertThat(reaches("POST", "/api/v1/quotes")).isTrue();
    }
}
