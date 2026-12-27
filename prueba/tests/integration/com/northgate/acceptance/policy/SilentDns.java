package com.northgate.acceptance.policy;

import java.net.InetAddress;
import java.net.UnknownHostException;
import java.net.spi.InetAddressResolver;
import java.net.spi.InetAddressResolver.LookupPolicy;
import java.net.spi.InetAddressResolverProvider;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.stream.Stream;

/**
 * How Java finds addresses in a JVM that {@link KeysWithoutAddressAcceptanceTest} starts, never in the one of the tests. It does with one
 * name what the C library of the image does when no DNS answers: it waits 5 s, also after an interrupt, and then does not know the name.
 */
public final class SilentDns extends InetAddressResolverProvider {

    static final String NAME = "login-server.test";
    /** The system property with a path. As soon as that file exists, the name has an address. */
    static final String ANSWERS = "northgate.test.dns-answers";

    private static final Duration WAIT = Duration.ofSeconds(5);

    @Override
    public String name() {
        return "silent for " + NAME;
    }

    @Override
    public InetAddressResolver get(Configuration configuration) {
        InetAddressResolver usual = configuration.builtinResolver();
        return new InetAddressResolver() {
            @Override
            public Stream<InetAddress> lookupByName(String host, LookupPolicy policy) throws UnknownHostException {
                if (!NAME.equals(host)) {
                    return usual.lookupByName(host, policy);
                }
                if (Files.exists(Path.of(System.getProperty(ANSWERS)))) {
                    return Stream.of(InetAddress.ofLiteral("127.0.0.1"));
                }
                waitToTheEnd();
                throw new UnknownHostException(host);
            }

            @Override
            public String lookupByAddress(byte[] address) throws UnknownHostException {
                return usual.lookupByAddress(address);
            }
        };
    }

    private static void waitToTheEnd() {
        long end = System.nanoTime() + WAIT.toNanos();
        boolean interrupted = false;
        for (long left = WAIT.toNanos(); left > 0; left = end - System.nanoTime()) {
            try {
                Thread.sleep(Duration.ofNanos(left));
            } catch (InterruptedException e) {
                interrupted = true;
            }
        }
        if (interrupted) {
            Thread.currentThread().interrupt();
        }
    }
}
