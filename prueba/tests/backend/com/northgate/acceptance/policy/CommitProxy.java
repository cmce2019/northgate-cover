package com.northgate.acceptance.policy;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Between the API and PostgreSQL. It passes everything on, and on request it loses the answer to one commit: PostgreSQL
 * has stored the change, and the API sees only a closed connection.
 */
final class CommitProxy {

    /** The end of the message with which PostgreSQL confirms a commit. The one of a rollback has another text. */
    private static final String COMMITTED = "COMMIT\0";

    private final ServerSocket server;
    private final URI database;
    private final AtomicBoolean loseNext = new AtomicBoolean();

    /** @param jdbcUrl the address of the database, as {@code jdbc:postgresql://host:port/name} */
    CommitProxy(String jdbcUrl) {
        database = URI.create(jdbcUrl.substring("jdbc:".length()));
        try {
            server = new ServerSocket(0, 50, InetAddress.getByName("127.0.0.1"));
        } catch (IOException e) {
            throw new AssertionError("The proxy did not start", e);
        }
        Thread.ofVirtual().start(this::accept);
    }

    /** The address of the same database through this proxy. */
    String jdbcUrl() {
        String query = database.getRawQuery() == null ? "" : "?" + database.getRawQuery();
        return "jdbc:postgresql://127.0.0.1:" + server.getLocalPort() + database.getRawPath() + query;
    }

    void loseNextCommitAnswer() {
        loseNext.set(true);
    }

    /** False when the answer that had to be lost was lost. */
    boolean stillWaitsForCommit() {
        return loseNext.get();
    }

    void loseNothing() {
        loseNext.set(false);
    }

    @SuppressWarnings("resource") // The copies close both sockets
    private void accept() {
        while (true) {
            try {
                Socket api = server.accept();
                Socket postgres = new Socket(database.getHost(), database.getPort());
                api.setTcpNoDelay(true);
                postgres.setTcpNoDelay(true);
                Thread.ofVirtual().start(() -> copy(api, postgres, false));
                Thread.ofVirtual().start(() -> copy(postgres, api, true));
            } catch (IOException e) {
                throw new AssertionError("The proxy could not connect", e);
            }
        }
    }

    /** Until one side closes its connection. Then the other one is closed too. */
    private void copy(Socket from, Socket to, boolean answers) {
        try (from; to) {
            InputStream input = from.getInputStream();
            OutputStream output = to.getOutputStream();
            byte[] buffer = new byte[64 * 1024];
            int length = input.read(buffer);
            while (length >= 0) {
                if (answers && confirmsCommit(buffer, length) && loseNext.compareAndSet(true, false)) {
                    return;
                }
                output.write(buffer, 0, length);
                length = input.read(buffer);
            }
        } catch (IOException _) {
            // The other copy closed the sockets.
        }
    }

    private static boolean confirmsCommit(byte[] bytes, int length) {
        return new String(bytes, 0, length, StandardCharsets.ISO_8859_1).contains(COMMITTED);
    }
}
