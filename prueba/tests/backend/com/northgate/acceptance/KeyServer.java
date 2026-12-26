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

/** Publishes the public key of {@link Tokens} as the login server does. It can also be stopped, freeze, or fail. */
public final class KeyServer implements AutoCloseable {

    /** What it does with a request. */
    public enum Mode { ANSWERS, FREEZES, FAILS }

    private final InetSocketAddress address;
    private final CountDownLatch closed = new CountDownLatch(1);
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
            byte[] body = (mode == Mode.FAILS ? "{\"error\":\"unknown_error\"}" : Tokens.publicKeys())
                    .getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().set("Content-Type", "application/json");
            exchange.sendResponseHeaders(mode == Mode.FAILS ? 500 : 200, body.length);
            exchange.getResponseBody().write(body);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
    }
}
