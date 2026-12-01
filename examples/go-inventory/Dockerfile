FROM golang:1.25-alpine AS runner
WORKDIR /workspace
COPY go.mod go.sum ./
RUN go mod download all && chmod -R a+rX /go/pkg/mod
ENV GOTOOLCHAIN=local GOPROXY=off
COPY *.go ./
RUN go test -c -o /tmp/inventory.test && rm /tmp/inventory.test
RUN chmod -R a+rX /root/.cache/go-build && cp -a /root/.cache/go-build /opt/go-build
ENV GOCACHE=/tmp/go-cache

FROM runner AS service
RUN go build -o /usr/local/bin/inventory .
USER 65532:65532
ENTRYPOINT ["/usr/local/bin/inventory"]
