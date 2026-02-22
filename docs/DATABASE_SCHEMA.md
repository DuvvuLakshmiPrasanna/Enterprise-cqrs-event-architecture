# Database Schema Documentation

## Entity-Relationship Diagram

```mermaid
erDiagram
    PRODUCTS ||--o{ ORDER_ITEMS : contains
    CUSTOMERS ||--o{ ORDERS : places
    ORDERS ||--|{ ORDER_ITEMS : has
    OUTBOX }o--|| PRODUCTS : "event about"
    OUTBOX }o--|| CUSTOMERS : "event about"
    OUTBOX }o--|| ORDERS : "event about"

    PRODUCTS {
        serial id PK
        varchar name
        varchar category
        numeric price
        integer stock
        timestamptz created_at
        timestamptz updated_at
    }

    CUSTOMERS {
        integer id PK
        varchar name
        varchar email
        timestamptz created_at
        timestamptz updated_at
    }

    ORDERS {
        serial id PK
        integer customer_id FK
        numeric total_amount
        timestamptz created_at
    }

    ORDER_ITEMS {
        serial id PK
        integer order_id FK
        integer product_id FK
        integer quantity
        numeric unit_price
        numeric line_total
    }

    OUTBOX {
        bigserial id PK
        varchar topic
        jsonb payload
        timestamptz created_at
        timestamptz published_at
    }
```

## Write Database (Command Side)

### 1. products

Stores product catalog with inventory.

| Column     | Type          | Constraints             | Description                  |
| ---------- | ------------- | ----------------------- | ---------------------------- |
| id         | serial        | PRIMARY KEY             | Auto-incrementing product ID |
| name       | varchar(255)  | NOT NULL                | Product name                 |
| category   | varchar(100)  | NOT NULL                | Product category             |
| price      | numeric(10,2) | NOT NULL, CHECK ≥ 0     | Current price                |
| stock      | integer       | NOT NULL, CHECK ≥ 0     | Available quantity           |
| created_at | timestamptz   | NOT NULL, DEFAULT NOW() | Creation timestamp           |
| updated_at | timestamptz   | NOT NULL, DEFAULT NOW() | Last update timestamp        |

**Indexes**:

- Primary: `products_pkey (id)`
- Business: `idx_products_category (category)`

**Sample Data**:

```sql
id | name              | category    | price | stock | created_at
1  | Wireless Mouse    | electronics | 25.00 | 100   | 2026-02-22 09:00:00
2  | USB-C Cable       | electronics | 15.00 | 250   | 2026-02-22 09:00:00
```

---

### 2. customers

Stores customer information.

| Column     | Type         | Constraints             | Description                |
| ---------- | ------------ | ----------------------- | -------------------------- |
| id         | integer      | PRIMARY KEY             | Customer ID (business key) |
| name       | varchar(255) | NOT NULL                | Customer full name         |
| email      | varchar(255) | NULL                    | Customer email (optional)  |
| created_at | timestamptz  | NOT NULL, DEFAULT NOW() | Registration timestamp     |
| updated_at | timestamptz  | NOT NULL, DEFAULT NOW() | Last update timestamp      |

**Indexes**:

- Primary: `customers_pkey (id)`
- Business: `idx_customers_email (email)` if email NOT NULL

**Sample Data**:

```sql
id  | name              | email                  | created_at
777 | John Doe          | john@example.com       | 2026-02-22 09:00:00
888 | Jane Smith        | NULL                   | 2026-02-22 09:05:00
```

---

### 3. orders

Stores order headers.

| Column       | Type          | Constraints                  | Description                |
| ------------ | ------------- | ---------------------------- | -------------------------- |
| id           | serial        | PRIMARY KEY                  | Auto-incrementing order ID |
| customer_id  | integer       | NOT NULL, FK → customers(id) | Customer who placed order  |
| total_amount | numeric(14,2) | NOT NULL, CHECK ≥ 0          | Order total                |
| created_at   | timestamptz   | NOT NULL, DEFAULT NOW()      | Order timestamp            |

**Indexes**:

- Primary: `orders_pkey (id)`
- Foreign: `idx_orders_customer (customer_id)`
- Business: `idx_orders_created_at (created_at DESC)`

**Sample Data**:

```sql
id | customer_id | total_amount | created_at
1  | 777         | 75.00        | 2026-02-22 09:30:00
2  | 888         | 150.00       | 2026-02-22 09:35:00
```

---

### 4. order_items

Stores individual line items in orders.

| Column     | Type          | Constraints                 | Description               |
| ---------- | ------------- | --------------------------- | ------------------------- |
| id         | serial        | PRIMARY KEY                 | Auto-incrementing item ID |
| order_id   | integer       | NOT NULL, FK → orders(id)   | Parent order              |
| product_id | integer       | NOT NULL, FK → products(id) | Product purchased         |
| quantity   | integer       | NOT NULL, CHECK > 0         | Quantity ordered          |
| unit_price | numeric(10,2) | NOT NULL, CHECK ≥ 0         | Price per unit (snapshot) |
| line_total | numeric(14,2) | NOT NULL, CHECK ≥ 0         | quantity × unit_price     |

**Indexes**:

- Primary: `order_items_pkey (id)`
- Foreign: `idx_order_items_order (order_id)`
- Foreign: `idx_order_items_product (product_id)`

**Sample Data**:

```sql
id | order_id | product_id | quantity | unit_price | line_total
1  | 1        | 1          | 2        | 25.00      | 50.00
2  | 1        | 2          | 1        | 15.00      | 15.00
```

---

### 5. outbox (Event Store)

Transactional outbox for guaranteed event delivery.

| Column       | Type         | Constraints             | Description                     |
| ------------ | ------------ | ----------------------- | ------------------------------- |
| id           | bigserial    | PRIMARY KEY             | Auto-incrementing event ID      |
| topic        | varchar(255) | NOT NULL                | RabbitMQ queue name             |
| payload      | jsonb        | NOT NULL                | Event data (JSON)               |
| created_at   | timestamptz  | NOT NULL, DEFAULT NOW() | Event creation time             |
| published_at | timestamptz  | NULL                    | When published (NULL = pending) |

**Indexes**:

- Primary: `outbox_pkey (id)`
- Polling: `idx_outbox_pending (created_at)` WHERE published_at IS NULL

**Sample Event**:

```json
{
  "id": 123,
  "topic": "order-events",
  "payload": {
    "eventType": "OrderCreated",
    "orderId": 1,
    "customerId": 777,
    "totalAmount": 75.0,
    "items": [{ "productId": 1, "quantity": 2, "unitPrice": 25.0 }],
    "timestamp": "2026-02-22T09:30:00Z"
  },
  "created_at": "2026-02-22T09:30:00",
  "published_at": "2026-02-22T09:30:02"
}
```

---

## Read Database (Query Side)

### 1. product_sales_view

Materialized view of product sales aggregations.

| Column              | Type          | Constraints         | Description        |
| ------------------- | ------------- | ------------------- | ------------------ |
| product_id          | integer       | PRIMARY KEY         | Product identifier |
| total_quantity_sold | bigint        | NOT NULL, DEFAULT 0 | Total units sold   |
| total_revenue       | numeric(14,2) | NOT NULL, DEFAULT 0 | Total revenue      |
| order_count         | bigint        | NOT NULL, DEFAULT 0 | Number of orders   |

**Updated By**:

- `OrderCreated` events (increment counters)

**Sample Data**:

```sql
product_id | total_quantity_sold | total_revenue | order_count
1          | 150                 | 3750.00       | 75
2          | 320                 | 4800.00       | 180
```

---

### 2. category_metrics_view

Aggregated sales metrics by product category.

| Column        | Type          | Constraints         | Description      |
| ------------- | ------------- | ------------------- | ---------------- |
| category_name | varchar(255)  | PRIMARY KEY         | Product category |
| total_revenue | numeric(14,2) | NOT NULL, DEFAULT 0 | Total revenue    |
| total_orders  | bigint        | NOT NULL, DEFAULT 0 | Number of orders |

**Updated By**:

- `OrderCreated` events (aggregate by product category)

**Sample Data**:

```sql
category_name | total_revenue | total_orders
electronics   | 8550.00       | 255
clothing      | 12300.00      | 410
```

---

### 3. customer_ltv_view

Customer lifetime value metrics.

| Column          | Type          | Constraints         | Description             |
| --------------- | ------------- | ------------------- | ----------------------- |
| customer_id     | integer       | PRIMARY KEY         | Customer identifier     |
| total_spent     | numeric(14,2) | NOT NULL, DEFAULT 0 | Total lifetime spend    |
| order_count     | bigint        | NOT NULL, DEFAULT 0 | Number of orders placed |
| last_order_date | timestamptz   | NULL                | Most recent order       |

**Updated By**:

- `OrderCreated` events (increment spend and count)

**Sample Data**:

```sql
customer_id | total_spent | order_count | last_order_date
777         | 450.00      | 6           | 2026-02-22 09:30:00
888         | 1250.00     | 15          | 2026-02-22 09:35:00
```

---

### 4. hourly_sales_view

Time-series revenue data (hourly buckets).

| Column         | Type          | Constraints         | Description             |
| -------------- | ------------- | ------------------- | ----------------------- |
| hour_timestamp | timestamptz   | PRIMARY KEY         | Hour bucket (truncated) |
| total_orders   | bigint        | NOT NULL, DEFAULT 0 | Orders in this hour     |
| total_revenue  | numeric(14,2) | NOT NULL, DEFAULT 0 | Revenue in this hour    |

**Updated By**:

- `OrderCreated` events (group by hour)

**Sample Data**:

```sql
hour_timestamp      | total_orders | total_revenue
2026-02-22 09:00:00 | 45           | 3750.00
2026-02-22 10:00:00 | 52           | 4200.00
```

---

### 5. current_products

Current product catalog (denormalized).

| Column               | Type          | Constraints | Description        |
| -------------------- | ------------- | ----------- | ------------------ |
| product_id           | integer       | PRIMARY KEY | Product identifier |
| name                 | varchar(255)  | NOT NULL    | Product name       |
| category             | varchar(100)  | NOT NULL    | Product category   |
| current_price        | numeric(10,2) | NOT NULL    | Current price      |
| stock                | integer       | NOT NULL    | Available stock    |
| last_price_change_at | timestamptz   | NULL        | Last price update  |
| updated_at           | timestamptz   | NOT NULL    | Last sync time     |

**Updated By**:

- `ProductCreated` events (insert)
- `PriceChanged` events (update price)
- `OrderCreated` events (decrement stock)

**Sample Data**:

```sql
product_id | name          | category    | current_price | stock | last_price_change_at | updated_at
1          | Wireless Mouse| electronics | 30.00         | 85    | 2026-02-22 10:00:00  | 2026-02-22 10:00:00
```

---

### 6. sync_status

Tracks event processing lag.

| Column                         | Type        | Constraints             | Description                       |
| ------------------------------ | ----------- | ----------------------- | --------------------------------- |
| id                             | integer     | PRIMARY KEY, DEFAULT 1  | Always 1 (singleton)              |
| last_processed_event_timestamp | timestamptz | NOT NULL                | Timestamp of last event processed |
| updated_at                     | timestamptz | NOT NULL, DEFAULT NOW() | When this record was updated      |

**Updated By**:

- Every consumed event (UPDATE SET timestamp)

**Sample Data**:

```sql
id | last_processed_event_timestamp | updated_at
1  | 2026-02-22 09:35:42            | 2026-02-22 09:35:44
```

**Lag Calculation**:

```sql
SELECT
  EXTRACT(EPOCH FROM (NOW() - last_processed_event_timestamp)) as lag_seconds
FROM sync_status WHERE id = 1;
```

---

## Event Types

### OrderCreated

```json
{
  "eventType": "OrderCreated",
  "orderId": 123,
  "customerId": 777,
  "totalAmount": 75.0,
  "items": [
    {
      "productId": 1,
      "productName": "Wireless Mouse",
      "category": "electronics",
      "quantity": 3,
      "unitPrice": 25.0
    }
  ],
  "timestamp": "2026-02-22T09:30:00.123Z"
}
```

### ProductCreated

```json
{
  "eventType": "ProductCreated",
  "productId": 1,
  "name": "Wireless Mouse",
  "category": "electronics",
  "price": 25.0,
  "stock": 100,
  "timestamp": "2026-02-22T09:00:00.000Z"
}
```

### PriceChanged

```json
{
  "eventType": "PriceChanged",
  "productId": 1,
  "category": "electronics",
  "oldPrice": 25.0,
  "newPrice": 30.0,
  "timestamp": "2026-02-22T10:00:00.000Z"
}
```

### CustomerUpserted

```json
{
  "eventType": "CustomerUpserted",
  "customerId": 777,
  "name": "John Doe",
  "email": "john@example.com",
  "timestamp": "2026-02-22T09:00:00.000Z"
}
```

---

## Database Relationships

```
PRODUCTS ─┐
          ├─→ ORDER_ITEMS ←─ ORDERS ←── CUSTOMERS
          │
          └─→ OUTBOX (events about products)

CUSTOMERS ─→ ORDERS ─→ ORDER_ITEMS
          └─→ OUTBOX (events about customers)

ORDERS ────→ OUTBOX (events about orders)
```

---

## Constraints & Business Rules

### Write Side

1. **Stock Management**: Product stock decremented atomically with order creation
2. **Price Snapshot**: Order items store unit_price (not FK) to preserve historical pricing
3. **Referential Integrity**: All FKs enforced with ON DELETE RESTRICT
4. **Transactional Integrity**: Events inserted in same transaction as business data

### Read Side

1. **Idempotency**: Consumer tracks processed event IDs to handle duplicates
2. **Eventual Consistency**: Read models may lag 2-4 seconds behind writes
3. **No Deletes**: Read models only INSERT/UPDATE (event sourcing principle)
4. **Denormalization**: Views duplicate data for query performance

---

## Performance Optimization

### Write Database

- Indexes on all foreign keys
- Partial index on outbox (WHERE published_at IS NULL)
- Connection pooling (max 20 connections)
- Prepared statements for all queries

### Read Database

- Primary keys on all views
- No JOINs required (denormalized)
- Read replicas for horizontal scaling
- Materialized views refreshed incrementally

---

## Backup Strategy

### Write Database (Critical)

- Continuous WAL archiving
- Point-in-time recovery enabled
- Daily full backups
- Outbox table = event log (natural backup)

### Read Database (Rebuildable)

- Daily backups (optional)
- Can be fully rebuilt from write DB + outbox events
- Faster recovery via event replay

---

## Monitoring Queries

### Check Outbox Size

```sql
SELECT COUNT(*) FROM outbox WHERE published_at IS NULL;
```

### Oldest Unpublished Event

```sql
SELECT MIN(created_at) FROM outbox WHERE published_at IS NULL;
```

### Event Types Distribution

```sql
SELECT payload->>'eventType' as event_type, COUNT(*)
FROM outbox
GROUP BY payload->>'eventType';
```

### Sync Lag

```sql
SELECT
  EXTRACT(EPOCH FROM (NOW() - last_processed_event_timestamp)) as lag_seconds
FROM sync_status WHERE id = 1;
```

### Top Products by Revenue

```sql
SELECT product_id, total_revenue, total_quantity_sold
FROM product_sales_view
ORDER BY total_revenue DESC
LIMIT 10;
```
