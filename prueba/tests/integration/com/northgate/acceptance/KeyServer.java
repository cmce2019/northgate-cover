package com.northgate.acceptance;

import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;

/** Publishes the public key of {@link Tokens} as the login server does. It can also be stopped, freeze, fail, be slow, or never finish. */
public final class KeyServer implements AutoCloseable {

    /**
     * What it does with a request. {@code DRIPS} answers 200 and then sends a space, which JSON allows, each 500 ms without end: no
     * single read is slow. An answer that has begun goes on so after another mode, until the API closes its connection or this is closed.
     *
     * <p>{@code SLOW} gives the correct keys after 1.5 s, which is slow and not broken: the API waits 2 s for each byte and 3 s for
     * everything. It begins its answer after 1 s, so that a busy machine may be a whole second late and the API still gets the keys.
     * {@code HAS_OLD_KEY} answers at once with the key from before a change, and without the one of {@link Tokens#sign}.
     */
    public enum Mode { ANSWERS, FREEZES, FAILS, DRIPS, SLOW, HAS_OLD_KEY }

    private final InetSocketAddress address;
    private final CountDownLatch closed = new CountDownLatch(1);
    private final AtomicInteger dripping = new AtomicInteger();
    private final AtomicInteger readings = new AtomicInteger();
    private HttpServer server;
    private volatile Mode mode = Mode.ANSWERS;

    public KeyServer() {
        server = listen(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0));
        address = server.getAddress();
    }

    /** The address for {@code OIDC_JWK_SET_URI}. It stays the same after a stop. */
    public String url() {
        return "http://127.0.0.1:" + address.getPort() + "/certs";
    }

    public void becomes(Mode next) {
        mode = next;
    }

    /** The answers of {@code DRIPS} that somebody is reading now. After a reader has gone, it takes about a second to notice. */
    public int dripping() {
        return dripping.get();
    }

    /** How often somebody asked for the keys since this was created, whatever the answer was. */
    public int readings() {
        return readings.get();
    }

    /** From now on nothing listens on its port. */
    public void stop() {
        server.stop(0);
    }

    public void startAgain() {
        server = listen(address);
    }

    @Override
    public void close() {
        closed.countDown();
        stop();
    }

    private HttpServer listen(InetSocketAddress on) {
        try {
            HttpServer created = HttpServer.create(on, 0);
            // A request that freezes keeps its thread.
            created.setExecutor(Executors.newVirtualThreadPerTaskExecutor());
            created.createContext("/certs", this::answer);
            created.start();
            return created;
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }

    private void answer(HttpExchange exchange) throws IOException {
        readings.incrementAndGet();
        try (exchange) {
            if (mode == Mode.FREEZES) {
                closed.await();
                return;
            }
            if (mode == Mode.DRIPS) {
                drip(exchange);
                return;
            }
            if (mode == Mode.SLOW) {
                answerSlowly(exchange);
                return;
            }
            byte[] body = (switch (mode) {
                case FAILS -> "{\"error\":\"unknown_error\"}";
                case HAS_OLD_KEY -> Tokens.oldPublicKeys();
                default -> Tokens.publicKeys();
            }).getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().set("Content-Type", "application/json");
            exchange.sendResponseHeaders(mode == Mode.FAILS ? 500 : 200, body.length);
            exchange.getResponseBody().write(body);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
    }

    private void answerSlowly(HttpExchange exchange) throws IOException, InterruptedException {
        if (closed.await(1_000, TimeUnit.MILLISECONDS)) {
            return;
        }
        exchange.getResponseHeaders().set("Content-Type", "application/json");
        exchange.sendResponseHeaders(200, 0);
        exchange.getResponseBody().write(' ');
        exchange.getResponseBody().flush();
        if (!closed.await(500, TimeUnit.MILLISECONDS)) {
            exchange.getResponseBody().write(Tokens.publicKeys().getBytes(StandardCharsets.UTF_8));
        }
    }

    /** Ends with an {@code IOException} when the reader has closed its connection. */
    private void drip(HttpExchange exchange) throws IOException, InterruptedException {
        dripping.incrementAndGet();
        try {
            exchange.getResponseHeaders().set("Content-Type", "application/json");
            exchange.sendResponseHeaders(200, 0);
            do {
                exchange.getResponseBody().write(' ');
                exchange.getResponseBody().flush();
            } while (!closed.await(500, TimeUnit.MILLISECONDS));
        } finally {
            dripping.decrementAndGet();
        }
    }
}
