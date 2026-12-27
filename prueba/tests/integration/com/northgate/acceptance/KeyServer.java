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

/** Publishes the public key of {@link Tokens} as the login server does. It can also be stopped, freeze, fail, or never finish. */
public final class KeyServer implements AutoCloseable {

    /**
     * What it does with a request. {@code DRIPS} answers 200 and then sends a space, which JSON allows, each 500 ms without end: no
     * single read is slow. An answer that has begun goes on so after another mode, until the API closes its connection or this is closed.
     */
    public enum Mode { ANSWERS, FREEZES, FAILS, DRIPS }

    private final InetSocketAddress address;
    private final CountDownLatch closed = new CountDownLatch(1);
    private final AtomicInteger dripping = new AtomicInteger();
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
        try (exchange) {
            if (mode == Mode.FREEZES) {
                closed.await();
                return;
            }
            if (mode == Mode.DRIPS) {
                drip(exchange);
                return;
            }
            byte[] body = (mode == Mode.FAILS ? "{\"error\":\"unknown_error\"}" : Tokens.publicKeys())
                    .getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().set("Content-Type", "application/json");
            exchange.sendResponseHeaders(mode == Mode.FAILS ? 500 : 200, body.length);
            exchange.getResponseBody().write(body);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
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
