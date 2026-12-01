#!/bin/sh
set -eu
cd "$(dirname "$0")/../examples/go-inventory"
docker compose up -d --wait db redis
docker build --target runner --tag agent-workflow-inventory-qa:local .
