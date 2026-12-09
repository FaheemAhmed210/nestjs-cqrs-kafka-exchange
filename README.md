# nestjs-cqrs-kafka-exchange

[![CI](https://github.com/FaheemAhmed210/nestjs-cqrs-kafka-exchange/actions/workflows/ci.yml/badge.svg)](https://github.com/FaheemAhmed210/nestjs-cqrs-kafka-exchange/actions/workflows/ci.yml)
![NestJS](https://img.shields.io/badge/NestJS-12-E0234E?logo=nestjs&logoColor=white)
![Kafka](https://img.shields.io/badge/Kafka-KRaft-231F20?logo=apachekafka&logoColor=white)
![License](https://img.shields.io/badge/license-MIT-lightgrey)

**A small crypto exchange backend in NestJS.** It has a price-time matching engine, a CQRS split between commands and read models, exact bigint balances with no floating point anywhere near money, and every domain event streamed to Kafka for downstream services.

It's small enough to read in an afternoon and strict where it matters. A randomized test runs 3,000 orders and cancels and checks after **every** step that no money was created or lost, the book never crossed, and locked funds equal exactly what open orders can still spend.

## Why

I've built exchange backends as NestJS microservices with CQRS and Kafka, including an exchange core, accounts and an assets manager, for a centralised crypto exchange. This repository is a clean, from-scratch, open-source version of the core design. It contains no client code.

## Architecture

```mermaid
flowchart LR
  C[Client] -- POST /orders, /deposits, DELETE /orders/:id --> CB[CommandBus]
  CB --> H[Command handlers]
  H --> E[(Write side<br/>OrderBook + Ledger)]
  H -- domain events with<br/>gap-free sequence --> EB[EventBus]
  EB --> P1[OrdersProjection]
  EB --> P2[TradesProjection]
  EB --> S[EventStreamer]
  S --> K[(Kafka<br/>exchange.events)]
  K --> D[trade-consumer<br/>separate service]
  C -- GET /orders, /trades, /balances --> QB[QueryBus]
  QB --> P1
  QB --> P2
  QB --> E
```

- **Commands** (`PlaceOrder`, `CancelOrder`, `Deposit`) change state. Each handler reserves funds, matches, settles and *then* publishes events, all with no `await` in between, so a command is applied atomically on Node's single thread.
- **Events** (`FundsDeposited`, `OrderAccepted`, `TradeExecuted`, `OrderClosed`) carry a gap-free `sequence`. Read models are built only from events.
- **Queries** read the projections. The order book is read straight from the engine, which is its source of truth.
- **Kafka**: events are keyed by market, so they stay in order on one partition. The producer is idempotent with one request in flight, and sends are chained, so topic order always matches `sequence`. The consumer is a separate process that de-duplicates by `sequence` (at-least-once delivery).

## Design decisions

| Decision | Why |
|---|---|
| **bigint minor units, fixed scales** | Price has 2 decimals and quantity 4, so `price × quantity` is exact at 6 decimals. USDT is stored at scale 6 and BTC at 4, so every trade settles with integer maths and no rounding. |
| **Reserve before matching** | A buy locks `limit × qty` USDT and a sell locks `qty` BTC. Insufficient funds fail before the book is touched, so a rejected order changes nothing. |
| **Trade at the maker's price** | A buyer who crossed at a higher limit gets the difference back immediately (price improvement). |
| **Self-trade prevention** | An account never matches against itself. The incoming order stops and its remainder is released. |
| **GTC and IOC** | GTC rests the remainder. IOC expires it and releases the funds, so an aggressive IOC works as a market order with a price cap. |
| **Pure matching engine** | `OrderBook` has no I/O, clock or randomness. The same inputs always give the same trades, so it can be replayed from the event log. |
| **Domain errors, mapped at the edge** | Handlers throw domain errors, and one exception filter maps them to 400, 403, 404, 409 or 422. |

## Run it

With Docker (Kafka, API and consumer):

```bash
docker compose up --build
```

Without Docker (events still go to `GET /events`):

```bash
npm install
npm run build
npm start
```

Then place a trade:

```bash
curl -X POST localhost:3000/accounts/alice/deposits -H 'content-type: application/json' -d '{"asset":"USDT","amount":"100000"}'
curl -X POST localhost:3000/accounts/bob/deposits   -H 'content-type: application/json' -d '{"asset":"BTC","amount":"2"}'

curl -X POST localhost:3000/orders -H 'content-type: application/json' \
  -d '{"accountId":"bob","side":"sell","price":"65000.00","quantity":"0.5"}'
curl -X POST localhost:3000/orders -H 'content-type: application/json' \
  -d '{"accountId":"alice","side":"buy","price":"65100.00","quantity":"0.5"}'
# {"orderId":"…","status":"filled","filled":"0.5000","remaining":"0.0000",
#  "trades":[{"tradeId":"…","price":"65000.00","quantity":"0.5000"}]}

curl localhost:3000/accounts/alice/balances
# USDT available 67500.000000: she reserved at 65100 but paid 65000, and got 50 back
```

With compose running, the consumer service prints the trade from Kafka:

```
#5 trade 0.5000 BTC @ 65000.00 USDT (buyer alice, seller bob)
```

## API

| Method | Path | What it does |
|---|---|---|
| `POST` | `/accounts/:accountId/deposits` | `{ asset: "BTC" \| "USDT", amount }` adds funds |
| `GET` | `/accounts/:accountId/balances` | Available, locked and total per asset |
| `GET` | `/accounts/:accountId/orders` | The account's orders from the read model |
| `POST` | `/orders` | `{ accountId, side, price, quantity, timeInForce? }` places a limit order (GTC or IOC) |
| `GET` | `/orders/:id` | Order status, filled quantity and close reason |
| `DELETE` | `/orders/:id` | `{ accountId }` cancels and releases funds |
| `GET` | `/orderbook?depth=10` | Aggregated bids and asks, and the spread |
| `GET` | `/trades?limit=50` | Recent trades, newest first |
| `GET` | `/events?after=0&limit=100` | The event stream, for debugging without Kafka |

Amounts are decimal **strings** in and out, so no precision is lost in JSON.

## Tests

```bash
npm test             # 28 tests: engine, ledger, decimals, HTTP API, invariants
npm run test:kafka   # needs KAFKA_BROKERS; runs against a real broker
```

CI runs three jobs on every push:

1. **Unit, API and invariant tests** on Node 20 and 22.
2. **Kafka integration** against a real `apache/kafka:3.9.0` broker. It places a trade over HTTP, then reads the topic with the separate consumer and checks all seven events arrive in sequence order with exact amounts.
3. **Docker Compose smoke test**: builds the images, starts Kafka, the API and the consumer, places a trade with `curl`, and waits for the consumer service to log it.

## Not included

Persistence is in memory, behind small classes that would sit behind repositories in production. It also has no fees, market-data websockets, auth, or multiple markets and partitions. Each of these is a clear extension point, but none affects the core design shown here.

## License

MIT © [Faheem Ahmed](https://faheemahmed210.github.io)
