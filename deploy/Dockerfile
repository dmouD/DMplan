FROM golang:1.27.5-alpine AS builder
WORKDIR /src
COPY go.mod go.sum ./
COPY cmd/dmplan-sync/*.go ./cmd/dmplan-sync/
COPY internal/syncproto/*.go ./internal/syncproto/
COPY internal/syncserver/*.go ./internal/syncserver/
# The standalone service only needs the standard library.
RUN --network=none CGO_ENABLED=0 GOTOOLCHAIN=local GOPROXY=off \
    go build -mod=readonly -trimpath -o /dmplan-sync ./cmd/dmplan-sync

FROM scratch
COPY --from=builder /dmplan-sync /dmplan-sync
USER 10001:10001
EXPOSE 8787
ENTRYPOINT ["/dmplan-sync"]
CMD ["serve", "-data", "/data", "-listen", "0.0.0.0:8787"]
