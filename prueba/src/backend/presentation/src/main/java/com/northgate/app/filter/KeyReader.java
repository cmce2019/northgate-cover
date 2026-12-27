package com.northgate.app.filter;

import com.nimbusds.jose.util.Resource;
import com.nimbusds.jose.util.ResourceRetriever;
import java.io.IOException;
import java.io.InterruptedIOException;
import java.net.URL;
import java.time.Duration;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.FutureTask;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;

/**
 * Gives the whole reading of the keys one limit. The limits of the other reader count each step on its own, and none
 * counts the search for the address of the login server, which can take 5 s by itself (E29_AC1).
 *
 * <p>The reading runs in a virtual thread, because an interrupt then closes a socket that connects or reads. A search
 * for the address goes on until the C library ends it.
 */
class KeyReader implements ResourceRetriever {

    private final ResourceRetriever reader;
    private final Duration limit;

    KeyReader(ResourceRetriever reader, Duration limit) {
        this.reader = reader;
        this.limit = limit;
    }

    /** Every failure is an {@code IOException}, which becomes a 503. */
    @Override
    public Resource retrieveResource(URL url) throws IOException {
        FutureTask<Resource> reading = new FutureTask<>(() -> reader.retrieveResource(url));
        Thread.ofVirtual().name("keys-of-the-login").start(reading);
        try {
            return reading.get(limit.toMillis(), TimeUnit.MILLISECONDS);
        } catch (TimeoutException e) {
            reading.cancel(true);
            throw new IOException("The keys of the login server did not arrive within " + limit, e);
        } catch (InterruptedException e) {
            reading.cancel(true);
            Thread.currentThread().interrupt();
            throw new InterruptedIOException("Interrupted while reading the keys of the login server");
        } catch (ExecutionException e) {
            if (e.getCause() instanceof IOException failure) {
                throw failure;
            }
            throw new IOException("The keys of the login server could not be read", e.getCause());
        }
    }
}
