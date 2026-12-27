package com.northgate.app.filter;

import com.nimbusds.jose.KeySourceException;
import com.nimbusds.jose.jwk.JWK;
import com.nimbusds.jose.jwk.JWKSelector;
import com.nimbusds.jose.jwk.JWKSet;
import com.nimbusds.jose.jwk.source.JWKSource;
import com.nimbusds.jose.proc.SecurityContext;
import java.util.List;
import java.util.concurrent.Callable;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.FutureTask;

/**
 * The keys of the login server, and the reading of them that runs now. All who need newer keys wait for that one reading
 * and get its result, a failure too (E33). So a request takes part in one reading at most. A failure is not remembered.
 *
 * <p>A wait has no limit of its own: a shorter one than that of the reader would refuse requests while the reading still
 * can succeed. So the reader must end.
 */
class SharedKeys implements JWKSource<SecurityContext> {

    private final Callable<JWKSet> reader;
    private volatile JWKSet known = new JWKSet();
    private FutureTask<JWKSet> reading; // guarded by this

    SharedKeys(Callable<JWKSet> reader) {
        this.reader = reader;
    }

    @Override
    public List<JWK> get(JWKSelector selector, SecurityContext context) throws KeySourceException {
        JWKSet before = known;
        List<JWK> found = selector.select(before);
        return found.isEmpty() ? selector.select(newerThan(before)) : found;
    }

    // Whether a reading has ended since then, also one that found the same keys: equals would not tell.
    @SuppressWarnings("ReferenceEquality")
    private JWKSet newerThan(JWKSet before) throws KeySourceException {
        FutureTask<JWKSet> joined;
        synchronized (this) {
            if (known != before) {
                return known;
            }
            if (reading == null) {
                // In a thread of its own: an interrupted request must not end the reading of the others.
                var started = new FutureTask<>(this::read);
                // Before the field gets it: if no thread starts, nobody later waits for something that never ends.
                Thread.ofVirtual().name("keys-for-every-request").start(started);
                reading = started;
            }
            joined = reading;
        }
        try {
            return joined.get();
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new KeySourceException("Interrupted while waiting for the keys of the login server", e);
        } catch (ExecutionException e) {
            // One for each request: two threads must not share an exception.
            throw new KeySourceException("The keys of the login server could not be read", e.getCause());
        }
    }

    /**
     * Keeps the keys and forgets the reading before those who wait wake up. Otherwise a request right after a failure
     * could still get it.
     */
    private JWKSet read() throws Exception {
        JWKSet read = null;
        try {
            read = reader.call();
            return read;
        } finally {
            synchronized (this) {
                if (read != null) {
                    known = read;
                }
                reading = null;
            }
        }
    }
}
