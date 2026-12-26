# Runs one row of "Every case" of E10: started by aks-steps.spec.ts, without network, provider or account.
FROM hashicorp/terraform:1.17.3@sha256:6d6999dfef9c3b8c2e2b34bd13cd8c5f856b17565933d505c62add4893891a0f
ENV CHECKPOINT_DISABLE=1 TF_IN_AUTOMATION=1 TF_CLI_ARGS=-no-color
WORKDIR /work/first
COPY variables.tf resources.tf terraform.tfvars ./
COPY cases.sh create.sh destroy.sh /work/
ARG CASE
RUN --network=none sh /work/cases.sh "$CASE"
