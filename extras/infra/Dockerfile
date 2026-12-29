# The checks of extras/infra/, started by check.sh. Each one is a step of the build: nothing mounts a folder, no container stays
# and this image never runs.
FROM hashicorp/terraform:1.17.3@sha256:6d6999dfef9c3b8c2e2b34bd13cd8c5f856b17565933d505c62add4893891a0f

# The plugin cache: all folders use one copy of the large provider of Azure.
ENV TF_IN_AUTOMATION=1 TF_CLI_ARGS=-no-color CHECKPOINT_DISABLE=1 TF_PLUGIN_CACHE_DIR=/plugins
# A step added here needs --network=none too: on Linux each step with a network adds an interface to the machine, and a
# browser that is loading a page there gives up its requests (E30). Only init has one, to download the providers.
RUN --network=none mkdir /plugins
WORKDIR /infra

# Only what says which providers: Docker keeps them until one of these files changes, so only that needs the network.
COPY bootstrap/versions.tf bootstrap/.terraform.lock.hcl bootstrap/
COPY container-apps/versions.tf container-apps/.terraform.lock.hcl container-apps/
COPY aks/versions.tf aks/.terraform.lock.hcl aks/
RUN terraform -chdir=bootstrap init -backend=false -input=false -lockfile=readonly \
 && terraform -chdir=container-apps init -backend=false -input=false -lockfile=readonly \
 && terraform -chdir=aks init -backend=false -input=false -lockfile=readonly

# Each folder by its name, so that nothing else that lies here enters the image. A new folder with Terraform needs its
# line here.
COPY bootstrap bootstrap
COPY container-apps container-apps
COPY aks aks
RUN --network=none terraform fmt -check -diff -recursive
# Without credentials: validate asks nobody, and each test simulates its providers.
RUN --network=none terraform -chdir=bootstrap validate && terraform -chdir=bootstrap test
RUN --network=none terraform -chdir=container-apps validate && terraform -chdir=container-apps test
RUN --network=none terraform -chdir=aks validate && terraform -chdir=aks test
