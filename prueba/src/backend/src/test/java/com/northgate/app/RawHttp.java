package com.northgate.app;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.List;
import java.util.Locale;
import java.util.stream.Collectors;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/** Sends a request byte by byte: HTTP clients repair or refuse the broken requests that these tests need. */
public final class RawHttp {

    public record Answer(int status, List<String> headers, String body) {

        public String header(String name) {
            String start = name.toLowerCase(Locale.ROOT) + ":";
            return headers.stream()
                    .filter(line -> line.toLowerCase(Locale.ROOT).startsWith(start))
                    .map(line -> line.substring(start.length()).strip())
                    .collect(Collectors.joining(", "));
        }

        /** The JSON object in the body, also when it arrives in chunks. */
        public JsonNode json() {
            int from = body.indexOf('{');
            if (from < 0) {
                throw new AssertionError("No JSON in the answer " + status + ": " + body);
            }
            return JsonMapper.builder().build().readTree(body.substring(from, body.lastIndexOf('}') + 1));
        }
    }

    private RawHttp() {}

    /** @param request the lines of the request head and, after an empty line, the body */
    public static Answer send(String host, int port, String request) {
        try (var socket = new Socket(host, port)) {
            socket.setSoTimeout(10_000);
            socket.getOutputStream().write(request.getBytes(StandardCharsets.ISO_8859_1));
            String answer = new String(socket.getInputStream().readAllBytes(), StandardCharsets.UTF_8);
            int end = answer.indexOf("\r\n\r\n");
            List<String> head = Arrays.asList(answer.substring(0, end).split("\r\n"));
            return new Answer(
                    Integer.parseInt(head.getFirst().split(" ")[1]),
                    head.subList(1, head.size()),
                    answer.substring(end + 4));
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }

    public static String request(String requestLine, String... headers) {
        var request = new StringBuilder(requestLine).append("\r\n");
        for (String header : headers) {
            request.append(header).append("\r\n");
        }
        return request.append("Connection: close\r\n\r\n").toString();
    }
}
