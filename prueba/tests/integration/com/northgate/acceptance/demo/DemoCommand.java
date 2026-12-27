package com.northgate.acceptance.demo;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.fail;

import java.io.IOException;
import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Method;
import java.lang.reflect.Modifier;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.TimeUnit;
import java.util.stream.Stream;
import org.springframework.boot.logging.LogLevel;
import org.springframework.boot.logging.LoggingSystem;

/**
 * What {@code ./run.sh demo} starts in a container. By name, so that all other tests compile and run without it.
 *
 * <p>The class has one static method with a {@link Clock} and the arguments of Spring. Only {@code main} calls it otherwise, with the real clock
 * (S09_AC3): so no setting and no variable of a running application can change its date.
 */
final class DemoCommand {

    private static final String CLASS = "com.northgate.app.DemoData";
    private static final long LIMIT_SECONDS = 90;

    record Ended(int code, String output) {}

    private DemoCommand() {}

    /** In this process, at another time. A failure of the command is one of the test. */
    static void runAt(Instant now, String... arguments) {
        LoggingSystem logging = LoggingSystem.get(DemoCommand.class.getClassLoader());
        Map<String, LogLevel> levels = new HashMap<>();
        logging.getLoggerConfigurations().forEach(logger -> levels.put(logger.getName(), logger.getConfiguredLevel()));
        try {
            method().invoke(null, Clock.fixed(now, ZoneOffset.UTC), arguments);
        } catch (InvocationTargetException e) {
            throw new AssertionError("The command failed: " + e.getCause(), e.getCause());
        } catch (IllegalAccessException e) {
            throw new AssertionError(e);
        } finally {
            // The command logs only warnings. In this process that would also silence the applications of the tests after this one.
            logging.getLoggerConfigurations().forEach(logger -> logging.setLogLevel(logger.getName(), levels.get(logger.getName())));
        }
    }

    /** As the container does: another process, with the real clock and settings of the environment. */
    static Ended run(Map<String, String> environment) throws IOException, InterruptedException {
        Path output = Files.createTempFile("demo-data", ".log");
        try {
            String classes = System.getProperty("surefire.test.class.path", System.getProperty("java.class.path"));
            var builder = new ProcessBuilder(Path.of(System.getProperty("java.home"), "bin", "java").toString(), CLASS)
                    .redirectErrorStream(true).redirectOutput(output.toFile());
            builder.environment().put("CLASSPATH", classes);
            builder.environment().putAll(environment);
            Process process = builder.start();
            if (!process.waitFor(LIMIT_SECONDS, TimeUnit.SECONDS)) {
                process.destroyForcibly().waitFor();
                fail("The command did not end after " + LIMIT_SECONDS + " s:\n" + Files.readString(output));
            }
            return new Ended(process.exitValue(), Files.readString(output));
        } finally {
            Files.delete(output);
        }
    }

    private static Method method() {
        Class<?> command;
        try {
            command = Class.forName(CLASS);
        } catch (ClassNotFoundException e) {
            throw new AssertionError("There is no " + CLASS + ", so no demo data", e);
        }
        List<Method> methods = Stream.of(command.getDeclaredMethods()).filter(method -> Modifier.isStatic(method.getModifiers()))
                .filter(method -> List.of(method.getParameterTypes()).equals(List.of(Clock.class, String[].class))).toList();
        assertThat(methods).as("the static method of " + CLASS + " with (Clock, String...)").hasSize(1);
        methods.getFirst().setAccessible(true);
        return methods.getFirst();
    }
}
