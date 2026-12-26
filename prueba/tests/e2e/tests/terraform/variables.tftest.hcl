# Values that must work, for every run that does not say another one.
variables {
  subscription_id   = "00000000-0000-0000-0000-000000000000"
  image             = "registry.example.com/northgate-api@sha256:0000000000000000000000000000000000000000000000000000000000000000"
  login_issuer      = "https://login.example.com/northgate"
  login_audience    = "northgate-api"
  monthly_budget    = 25
  budget_email      = "budget@example.com"
  allowed_addresses = ["192.0.2.0/24", "192.0.2.7/32"]
}
