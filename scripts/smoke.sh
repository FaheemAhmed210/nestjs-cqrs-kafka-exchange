#!/usr/bin/env bash
# End-to-end check of the docker compose stack: place a trade through the API,
# then wait for the separate consumer service to print it from Kafka.
set -euo pipefail
API=${API:-http://localhost:3000}
post() { curl -sf -X POST "$API$1" -H 'content-type: application/json' -d "$2"; echo; }

post /accounts/maker/deposits '{"asset":"BTC","amount":"1"}'
post /accounts/taker/deposits '{"asset":"USDT","amount":"70000"}'
post /orders '{"accountId":"maker","side":"sell","price":"65000","quantity":"0.5"}'
post /orders '{"accountId":"taker","side":"buy","price":"65000","quantity":"0.5"}'

for _ in $(seq 1 30); do
  if docker compose logs consumer 2>/dev/null | grep -q "trade 0.5000 BTC @ 65000.00 USDT"; then
    echo "Consumer received the trade from Kafka."
    exit 0
  fi
  sleep 2
done

echo "Consumer did not receive the trade within 60s" >&2
docker compose logs consumer >&2
exit 1
