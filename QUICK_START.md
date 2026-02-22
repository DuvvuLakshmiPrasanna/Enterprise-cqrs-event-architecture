# Quick Start Guide

## 🚀 Get Running in 2 Minutes

### Prerequisites

- Docker Desktop installed
- PowerShell (Windows) or Bash (Linux/Mac)

### Step 1: Start Everything

```bash
docker compose up --build -d
```

Wait ~45 seconds for all services to become healthy.

### Step 2: Verify Services

```bash
docker compose ps
```

You should see all 6 services running:

- ✅ command-service (8080)
- ✅ consumer-service (8082)
- ✅ query-service (8081)
- ✅ db (PostgreSQL write)
- ✅ read-db (PostgreSQL read)
- ✅ broker (RabbitMQ)

### Step 3: Run Smoke Test

```bash
powershell -File .\tests\smoke.ps1
```

Expected output: `Smoke test passed.` with JSON results.

---

## 🧪 Test the APIs

### Create a Product

```bash
curl -X POST http://localhost:8080/api/products \
  -H "Content-Type: application/json" \
  -d '{"name":"Laptop","category":"electronics","price":999,"stock":10}'
```

Response: `{"productId":1}`

### Create an Order

```bash
curl -X POST http://localhost:8080/api/orders \
  -H "Content-Type: application/json" \
  -d '{
    "customerId":777,
    "items":[
      {"productId":1,"quantity":1,"price":999}
    ]
  }'
```

Response: `{"orderId":1}`

### Query Analytics

```bash
curl http://localhost:8081/api/product-sales/1
```

Response:

```json
{
  "productId": 1,
  "totalQuantitySold": 1,
  "totalRevenue": 999,
  "orderCount": 1
}
```

### Check Sync Status

```bash
curl http://localhost:8081/api/sync-status
```

Response:

```json
{
  "lastProcessedEventTimestamp": "2026-02-22T09:30:00Z",
  "lagSeconds": 3
}
```

---

## 📊 Access Management UIs

### RabbitMQ Management

- URL: http://localhost:15672
- Username: `guest`
- Password: `guest`

View queues and message rates.

### Database Access

**Write Database:**

- Host: localhost
- Port: 5432
- Database: postgres
- User: postgres
- Password: postgres

**Read Database (Analytics):**

- Host: localhost
- Port: 5433
- Database: postgres
- User: postgres
- Password: postgres

---

## 🛑 Stop Everything

```bash
docker compose down -v
```

This stops and removes all containers and volumes.

---

## 🔍 Troubleshooting

### Services not healthy?

```bash
docker compose logs command-service
docker compose logs consumer-service
docker compose logs query-service
```

### RabbitMQ connection issues?

Wait an extra 10-15 seconds. Services retry connection automatically.

### Database schema missing?

Services auto-create schemas on first start. Check logs for SQL errors.

### Sync lag too high?

Check consumer service logs:

```bash
docker compose logs consumer-service | grep -i error
```

---

## 📚 Next Steps

1. **Read Architecture**: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
2. **Study Database Schema**: [docs/DATABASE_SCHEMA.md](docs/DATABASE_SCHEMA.md)
3. **Complete Docker Reference**: [docs/DOCKER_COMMANDS.md](docs/DOCKER_COMMANDS.md) - ALL Docker commands
4. **Review TypeScript Code**:
   - [command-service/src/index.ts](command-service/src/index.ts)
   - [consumer-service/src/index.ts](consumer-service/src/index.ts)
   - [query-service/src/index.ts](query-service/src/index.ts)
5. **Explore REST API**: [tests/smoke-requests.http](tests/smoke-requests.http)

---

## 🎯 Common Use Cases

### Add a New Product

```bash
curl -X POST http://localhost:8080/api/products \
  -H "Content-Type: application/json" \
  -d '{"name":"Mouse","category":"electronics","price":25,"stock":100}'
```

### Update Product Price

```bash
curl -X PUT http://localhost:8080/api/products/1/price \
  -H "Content-Type: application/json" \
  -d '{"price":899}'
```

### View Category Metrics

```bash
curl http://localhost:8081/api/category-metrics/electronics
```

### View Customer Lifetime Value

```bash
curl http://localhost:8081/api/customer-ltv/777
```

### View Hourly Revenue

```bash
curl http://localhost:8081/api/hourly-revenue
```

---

**That's it! You're running a production-grade CQRS system. 🎉**
