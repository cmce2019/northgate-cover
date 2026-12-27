# The official images, from a mirror without the pull limit of Docker Hub. The digests are the same.
FROM public.ecr.aws/docker/library/node:24-alpine@sha256:deb5d6677935319519001805859a80efb24b45a7e9e291f574809f3b938eba6f AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci
COPY angular.json tsconfig.json tsconfig.app.json ./
COPY public public
COPY src src
RUN npm run build

FROM public.ecr.aws/nginx/nginx-unprivileged:1.30-alpine@sha256:f5116ed4606f3eb015dd4a8e28cb9b351476dc0ad4bc6e9f93b19cec130cdf03
COPY nginx/default.conf /etc/nginx/conf.d/default.conf
# Not in conf.d, which Nginx reads by itself: default.conf includes it where it is needed.
COPY nginx/security-headers.conf /etc/nginx/security-headers.conf
COPY --from=build /app/dist/browser /usr/share/nginx/html
