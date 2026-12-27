package com.northgate.acceptance;

import java.math.BigInteger;
import java.net.http.HttpRequest;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.PrivateKey;
import java.security.Signature;
import java.security.interfaces.RSAPublicKey;
import java.time.Duration;
import java.time.Instant;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import tools.jackson.databind.json.JsonMapper;

/**
 * Access tokens for the tests, signed with a key of this run. The API reads the public key over HTTP and checks each token as in
 * production, so a test can also send a wrong one, which Keycloak would never give. Never put a token in the message of a failure.
 */
public final class Tokens {

    /** The issuer and the audience that the API expects when nothing is configured. */
    public static final String ISSUER = "http://localhost:8080/auth/realms/northgate";
    public static final String AUDIENCE = "northgate-api";

    private static final String KEYS = "OIDC_JWK_SET_URI";
    private static final String KEY_ID = "key-of-the-tests";
    private static final JsonMapper JSON = JsonMapper.builder().build();
    private static final KeyPair PAIR = newKeyPair();
    private static final String OLD_KEY_ID = "old-key-of-the-tests";
    private static final KeyPair OLD_PAIR = newKeyPair();
    /** Longer than any run of the tests. */
    private static final Duration VALID = Duration.ofHours(6);
    private static final Map<List<String>, String> BEARERS = new ConcurrentHashMap<>();

    private Tokens() {}

    /**
     * Tells every API that starts from now on in this JVM where the keys are. {@link Postgres} calls it, because no API starts without a
     * database. An argument of one start is stronger.
     */
    public static void publish() {
        System.setProperty(KEYS, Published.SERVER.url());
    }

    /** The value of the header {@code Authorization} for an agent. */
    public static String bearer(String id, String name) {
        return BEARERS.computeIfAbsent(List.of(id, name), agent -> bearer(sign(claims(id, name))));
    }

    public static String bearer(String token) {
        return "Bearer " + token;
    }

    /** The agent of every test that needs only one. */
    public static String agentA() {
        return bearer("agent-a", "Agent A");
    }

    /** Sends the request as that agent. */
    public static HttpRequest.Builder asAgentA(HttpRequest.Builder request) {
        return request.header("Authorization", agentA());
    }

    /** What the login server writes in the token of an agent. A test changes it to make a wrong one. */
    public static Map<String, Object> claims(String id, String name) {
        Instant now = Instant.now();
        Map<String, Object> claims = new LinkedHashMap<>();
        claims.put("iss", ISSUER);
        claims.put("aud", AUDIENCE);
        claims.put("azp", "northgate-web");
        claims.put("sub", id);
        claims.put("name", name);
        claims.put("roles", List.of("agent"));
        claims.put("iat", now.getEpochSecond());
        claims.put("exp", now.plus(VALID).getEpochSecond());
        return claims;
    }

    public static String sign(Map<String, ?> claims) {
        return sign(claims, KEY_ID, PAIR.getPrivate());
    }

    /** With the key that the login server had before it changed to the one of {@link #sign(Map)}: {@link KeyServer.Mode#HAS_OLD_KEY}. */
    public static String signWithOldKey(Map<String, ?> claims) {
        return sign(claims, OLD_KEY_ID, OLD_PAIR.getPrivate());
    }

    /** With the ID of the published key, and signed with another one. */
    public static String signWithAnotherKey(Map<String, ?> claims) {
        return sign(claims, KEY_ID, newKeyPair().getPrivate());
    }

    /** With a key that nobody published, and its ID. */
    public static String signWithUnknownKey(Map<String, ?> claims) {
        return sign(claims, "key-of-nobody", newKeyPair().getPrivate());
    }

    /** {@code alg} is a way to write {@code none}. */
    public static String unsigned(Map<String, ?> claims, String alg) {
        return part(Map.of("alg", alg, "typ", "JWT")) + "." + part(claims) + ".";
    }

    /** Signed with the public key as if it were a secret, which a check that trusts the header would accept. */
    public static String signWithThePublicKeyAsSecret(Map<String, ?> claims) {
        String text = part(Map.of("alg", "HS256", "typ", "JWT", "kid", KEY_ID)) + "." + part(claims);
        try {
            var mac = javax.crypto.Mac.getInstance("HmacSHA256");
            mac.init(new javax.crypto.spec.SecretKeySpec(PAIR.getPublic().getEncoded(), "HmacSHA256"));
            return text + "." + base64(mac.doFinal(text.getBytes(StandardCharsets.US_ASCII)));
        } catch (GeneralSecurityException e) {
            throw new IllegalStateException(e);
        }
    }

    /** The signature of a correct token, with other claims. */
    public static String withOtherClaims(String token, Map<String, ?> claims) {
        String[] parts = token.split("\\.");
        return parts[0] + "." + part(claims) + "." + parts[2];
    }

    /** The key set, as the login server publishes it. */
    static String publicKeys() {
        return publicKeys(KEY_ID, PAIR);
    }

    /** The key set before the change of keys. */
    static String oldPublicKeys() {
        return publicKeys(OLD_KEY_ID, OLD_PAIR);
    }

    private static String publicKeys(String keyId, KeyPair pair) {
        var key = (RSAPublicKey) pair.getPublic();
        return JSON.writeValueAsString(Map.of("keys", List.of(Map.of("kty", "RSA", "use", "sig", "alg", "RS256", "kid", keyId,
                "n", base64(unsigned(key.getModulus())), "e", base64(unsigned(key.getPublicExponent()))))));
    }

    private static String sign(Map<String, ?> claims, String keyId, PrivateKey key) {
        String text = part(Map.of("alg", "RS256", "typ", "JWT", "kid", keyId)) + "." + part(claims);
        try {
            Signature signature = Signature.getInstance("SHA256withRSA");
            signature.initSign(key);
            signature.update(text.getBytes(StandardCharsets.US_ASCII));
            return text + "." + base64(signature.sign());
        } catch (GeneralSecurityException e) {
            throw new IllegalStateException(e);
        }
    }

    private static KeyPair newKeyPair() {
        try {
            KeyPairGenerator generator = KeyPairGenerator.getInstance("RSA");
            generator.initialize(2048);
            return generator.generateKeyPair();
        } catch (GeneralSecurityException e) {
            throw new IllegalStateException(e);
        }
    }

    private static String part(Map<String, ?> values) {
        return base64(JSON.writeValueAsBytes(values));
    }

    private static String base64(byte[] bytes) {
        return Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
    }

    /** {@code BigInteger} adds a zero byte in front when the first bit is set. */
    private static byte[] unsigned(BigInteger number) {
        byte[] bytes = number.toByteArray();
        return bytes[0] == 0 ? java.util.Arrays.copyOfRange(bytes, 1, bytes.length) : bytes;
    }

    /** Started with the first use, and open until the JVM ends. */
    private static final class Published {
        private static final KeyServer SERVER = new KeyServer();
    }
}
