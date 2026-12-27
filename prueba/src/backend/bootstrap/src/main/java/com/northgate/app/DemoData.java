package com.northgate.app;

import com.northgate.app.DemoPolicies.Agent;
import java.net.URI;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalTime;
import java.time.ZoneId;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.function.IntConsumer;
import java.util.stream.Collectors;
import org.springframework.boot.Banner;
import org.springframework.boot.builder.SpringApplicationBuilder;
import org.springframework.context.ConfigurableApplicationContext;
import org.springframework.context.support.GenericApplicationContext;
import org.springframework.core.env.MapPropertySource;
import org.springframework.security.oauth2.jwt.BadJwtException;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.jwt.JwtDecoder;

/**
 * What {@code ./run.sh demo} runs in a container of its own, which ends afterwards: a second start of the application,
 * with another clock, which sends itself the requests of the page. Not a {@code @Configuration}: the scan of the
 * application must not find it.
 */
public final class DemoData {

    /** An earlier day starts here, and each request is one minute later, so the order of the requests is kept. */
    private static final LocalTime MORNING = LocalTime.of(9, 0);

    /**
     * Before every other setting, so that no variable and no argument opens the server to others: this application
     * accepts its two agents without the login server. The management server would be a second one.
     */
    private static final Map<String, Object> ONLY_THIS_CONTAINER =
            Map.of("server.address", "127.0.0.1", "server.port", "0", "management.server.port", "-1");

    private DemoData() {}

    public static void main(String[] args) {
        run(Clock.systemUTC(), args);
    }

    /** @param time of the start: it is "today", and the time of everything of day 0 */
    static void run(Clock time, String... args) {
        Instant start = time.instant();
        var clock = new DemoClock(start);
        // Made here and written nowhere: they leave the process only through its own address.
        Map<Agent, String> tokens = Map.of(
                Agent.ALBA,
                UUID.randomUUID().toString(),
                Agent.BRUNO,
                UUID.randomUUID().toString());
        boolean added;
        try (ConfigurableApplicationContext application = new SpringApplicationBuilder(NorthgateApplication.class)
                .bannerMode(Banner.Mode.OFF)
                .properties("logging.level.root=warn")
                .initializers(context -> prepare((GenericApplicationContext) context, clock, tokens))
                .run(args)) {
            var environment = application.getEnvironment();
            URI api = URI.create("http://127.0.0.1:" + environment.getProperty("local.server.port")
                    + environment.getProperty("management.endpoints.web.base-path"));
            ZoneId zone = application.getBean(ZoneId.class);
            LocalDate today = LocalDate.ofInstant(start, zone);
            added = new DemoRequests(api, tokens, today, timeline(clock, start, today, zone)).add();
        }
        // After the end, so that it is the last line.
        System.out.println(added ? "Demo data added." : "This copy already has quotes, so nothing was added.");
    }

    private static IntConsumer timeline(DemoClock clock, Instant start, LocalDate today, ZoneId zone) {
        int[] minutes = {0};
        return day -> clock.set(
                day == 0
                        ? start
                        : today.plusDays(day)
                                .atTime(MORNING)
                                .atZone(zone)
                                .toInstant()
                                .plusSeconds(60L * minutes[0]++));
    }

    private static void prepare(GenericApplicationContext context, DemoClock clock, Map<Agent, String> tokens) {
        context.getEnvironment().getPropertySources().addFirst(new MapPropertySource("demo", ONLY_THIS_CONTAINER));
        context.registerBean("demoClock", Clock.class, () -> clock, definition -> definition.setPrimary(true));
        context.registerBean("demoTokens", JwtDecoder.class, () -> decoder(tokens));
    }

    /** In place of the one of the login server, which Spring then does not create. The role is still checked. */
    private static JwtDecoder decoder(Map<Agent, String> tokens) {
        Map<String, Agent> agents =
                tokens.entrySet().stream().collect(Collectors.toMap(Map.Entry::getValue, Map.Entry::getKey));
        return token -> {
            Agent agent = agents.get(token);
            if (agent == null) {
                throw new BadJwtException("Not one of the two agents of this process");
            }
            return Jwt.withTokenValue(token)
                    .header("alg", "none")
                    .subject(agent.id())
                    .claim("name", agent.displayName())
                    .claim("roles", List.of("agent"))
                    .build();
        };
    }
}
