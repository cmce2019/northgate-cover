# The login that the backend gets (E13_AC11). The API reads these three names since E04.
run "login_of_the_other_tests" {
  assert {
    condition     = try(local.verifier_api_env.OIDC_ISSUER_URI.value, "none") == "https://login.example.com/northgate"
    error_message = "OIDC_ISSUER_URI of the backend is not login_issuer: ${try(local.verifier_api_env.OIDC_ISSUER_URI.value, "none")}"
  }
  assert {
    condition     = try(local.verifier_api_env.OIDC_AUDIENCE.value, "none") == "northgate-api"
    error_message = "OIDC_AUDIENCE of the backend is not login_audience: ${try(local.verifier_api_env.OIDC_AUDIENCE.value, "none")}"
  }
  assert {
    condition     = try(local.verifier_api_env.OIDC_JWK_SET_URI.value, "none") == "https://login.example.com/northgate/discovery/v2.0/keys"
    error_message = "OIDC_JWK_SET_URI of an issuer without /v2.0 is wrong: ${try(local.verifier_api_env.OIDC_JWK_SET_URI.value, "none")}"
  }
}

run "login_of_entra_id" {
  variables {
    login_issuer   = "https://login.microsoftonline.com/00000000-0000-0000-0000-000000000000/v2.0"
    login_audience = "00000000-0000-0000-0000-000000000000"
  }
  assert {
    # Exactly as the tokens name it.
    condition     = try(local.verifier_api_env.OIDC_ISSUER_URI.value, "none") == "https://login.microsoftonline.com/00000000-0000-0000-0000-000000000000/v2.0"
    error_message = "OIDC_ISSUER_URI of the backend is not login_issuer: ${try(local.verifier_api_env.OIDC_ISSUER_URI.value, "none")}"
  }
  assert {
    condition     = try(local.verifier_api_env.OIDC_AUDIENCE.value, "none") == "00000000-0000-0000-0000-000000000000"
    error_message = "OIDC_AUDIENCE of the backend is not login_audience: ${try(local.verifier_api_env.OIDC_AUDIENCE.value, "none")}"
  }
  assert {
    condition     = try(local.verifier_api_env.OIDC_JWK_SET_URI.value, "none") == "https://login.microsoftonline.com/00000000-0000-0000-0000-000000000000/discovery/v2.0/keys"
    error_message = "OIDC_JWK_SET_URI is not the address of the keys of Entra ID: ${try(local.verifier_api_env.OIDC_JWK_SET_URI.value, "none")}"
  }
}

run "only_the_end_of_the_issuer_changes" {
  variables {
    login_issuer = "https://login.example.com/v2.0/tenant/v2.0"
  }
  assert {
    condition     = try(local.verifier_api_env.OIDC_JWK_SET_URI.value, "none") == "https://login.example.com/v2.0/tenant/discovery/v2.0/keys"
    error_message = "OIDC_JWK_SET_URI loses more than the /v2.0 at the end: ${try(local.verifier_api_env.OIDC_JWK_SET_URI.value, "none")}"
  }
}

run "issuer_without_https" {
  command = plan
  variables {
    login_issuer = "http://login.example.com/northgate"
  }
  expect_failures = [var.login_issuer]
}

# The backend compares the issuer letter by letter: everything would be created, and each request would give 401.
run "issuer_with_a_slash_at_the_end" {
  command = plan
  variables {
    login_issuer = "https://login.example.com/northgate/v2.0/"
  }
  expect_failures = [var.login_issuer]
}

run "issuer_with_a_space_at_the_end" {
  command = plan
  variables {
    login_issuer = "https://login.example.com/northgate/v2.0 "
  }
  expect_failures = [var.login_issuer]
}
