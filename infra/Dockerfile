# The checks of infra/, started by check.sh. Each one is a step of the build: nothing mounts a folder, no container stays
# and this image never runs.
FROM hashicorp/terraform:1.17.3@sha256:6d6999dfef9c3b8c2e2b34bd13cd8c5f856b17565933d505c62add4893891a0f

# The plugin cache: all folders use one copy of the large provider of Azure.
ENV TF_IN_AUTOMATION=1 TF_CLI_ARGS=-no-color CHECKPOINT_DISABLE=1 TF_PLUGIN_CACHE_DIR=/plugins
RUN mkdir /plugins
WORKDIR /infra

# Only what says which providers: Docker keeps them until one of these files changes, so only that needs the network.
COPY bootstrap/versions.tf bootstrap/.terraform.lock.hcl bootstrap/
COPY container-apps/versions.tf container-apps/.terraform.lock.hcl container-apps/
COPY aks/versions.tf aks/.terraform.lock.hcl aks/
RUN terraform -chdir=bootstrap init -backend=false -input=false -lockfile=readonly \
 && terraform -chdir=container-apps init -backend=false -input=false -lockfile=readonly \
 && terraform -chdir=aks init -backend=false -input=false -lockfile=readonly

COPY . .
RUN terraform fmt -check -diff -recursive
# Without credentials: validate asks nobody, and each test simulates its providers.
RUN terraform -chdir=bootstrap validate && terraform -chdir=bootstrap test
RUN terraform -chdir=container-apps validate && terraform -chdir=container-apps test
RUN terraform -chdir=aks validate && terraform -chdir=aks test
