import express, { Request, Response } from 'express';
import amqp, { Connection, Channel, Message } from 'amqplib';
import { Pool, PoolClient } from 'pg';

const PORT: number = Number(process.env.PORT || 8082);
const BROKER_URL: string | undefined = process.env.BROKER_URL;
const READ_DATABASE_URL: string | undefined = process.env.READ_DATABASE_URL;

if (!BROKER_URL || !READ_DATABASE_URL) {
  throw new Error('Missing BROKER_URL or READ_DATABASE_URL');
}

const db: Pool = new Pool({ connectionString: READ_DATABASE_URL });
const app = express();

let ready: boolean = false;
const READ_SCHEMA_LOCK_ID: number = 982451653;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function connectBrokerWithRetry(): Promise<any> {
  const maxAttempts: number = Number(process.env.BROKER_CONNECT_MAX_ATTEMPTS || 30);
  const retryDelayMs: number = Number(process.env.BROKER_CONNECT_RETRY_DELAY_MS || 2000);

  let attempt: number = 0;
  while (attempt < maxAttempts) {
    attempt += 1;
    try {
      return await amqp.connect(BROKER_URL!);
    } catch (error) {
      if (attempt >= maxAttempts) {
        throw error;
      }
      const errorMsg = error instanceof Error ? error.message : String(error);
      console.error(`Broker connect attempt ${attempt} failed: ${errorMsg}. Retrying in ${retryDelayMs}ms...`);
      await sleep(retryDelayMs);
    }
  }
  throw new Error('Failed to connect to broker');
}

async function initReadSchema(): Promise<void> {
  const client: PoolClient = await db.connect();
  try {
    await client.query('SELECT pg_advisory_lock($1)', [READ_SCHEMA_LOCK_ID]);

    await client.query(`
      CREATE TABLE IF NOT EXISTS product_sales_view (
        product_id INTEGER PRIMARY KEY,
        total_quantity_sold BIGINT NOT NULL DEFAULT 0,
        total_revenue NUMERIC(14,2) NOT NULL DEFAULT 0,
        order_count BIGINT NOT NULL DEFAULT 0
      )
    `);

    await client.query(`
      CREATE TABLE IF NOT EXISTS category_metrics_view (
        category_name VARCHAR(255) PRIMARY KEY,
        total_revenue NUMERIC(14,2) NOT NULL DEFAULT 0,
        total_orders BIGINT NOT NULL DEFAULT 0
      )
    `);

    await client.query(`
      CREATE TABLE IF NOT EXISTS customer_ltv_view (
        customer_id INTEGER PRIMARY KEY,
        total_spent NUMERIC(14,2) NOT NULL DEFAULT 0,
        order_count BIGINT NOT NULL DEFAULT 0,
        last_order_date TIMESTAMPTZ NULL
      )
    `);

    await client.query(`
      CREATE TABLE IF NOT EXISTS hourly_sales_view (
        hour_timestamp TIMESTAMPTZ PRIMARY KEY,
        total_orders BIGINT NOT NULL DEFAULT 0,
        total_revenue NUMERIC(14,2) NOT NULL DEFAULT 0
      )
    `);

    await client.query(`
      CREATE TABLE IF NOT EXISTS product_snapshot_view (
        product_id INTEGER PRIMARY KEY,
        name VARCHAR(255) NOT NULL,
        category VARCHAR(255) NOT NULL,
        current_price NUMERIC(12,2) NOT NULL,
        stock INTEGER NOT NULL,
        last_price_change_at TIMESTAMPTZ NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);

    await client.query(`
      CREATE TABLE IF NOT EXISTS processed_events (
        event_id UUID PRIMARY KEY,
        processed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);

    await client.query(`
      CREATE TABLE IF NOT EXISTS sync_status (
        id INTEGER PRIMARY KEY,
        last_processed_event_timestamp TIMESTAMPTZ NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);

    await client.query(`
      INSERT INTO sync_status (id, last_processed_event_timestamp, updated_at)
      VALUES (1, NULL, NOW())
      ON CONFLICT (id) DO NOTHING
    `);
  } finally {
    await client.query('SELECT pg_advisory_unlock($1)', [READ_SCHEMA_LOCK_ID]);
    client.release();
  }
}

interface CategoryMetrics {
  revenue: number;
  orders: number;
}

function aggregateCategoryMetrics(items: any[]): Map<string, CategoryMetrics> {
  const map = new Map<string, CategoryMetrics>();
  for (const item of items) {
    const key = item.category || 'uncategorized';
    const revenue = Number(item.lineTotal || Number(item.price) * Number(item.quantity));
    if (!map.has(key)) {
      map.set(key, { revenue: 0, orders: 0 });
    }
    const current = map.get(key)!;
    current.revenue += revenue;
  }

  for (const [key, value] of map.entries()) {
    value.orders = 1;
    map.set(key, value);
  }

  return map;
}

async function applyOrderCreated(client: PoolClient, payload: any): Promise<void> {
  const items = payload.items || [];
  const orderTimestamp = payload.timestamp ? new Date(payload.timestamp) : new Date();

  for (const item of items) {
    const lineRevenue = Number(item.lineTotal || Number(item.price) * Number(item.quantity));
    await client.query(
      `
      INSERT INTO product_sales_view (product_id, total_quantity_sold, total_revenue, order_count)
      VALUES ($1, $2, $3, 1)
      ON CONFLICT (product_id) DO UPDATE
      SET total_quantity_sold = product_sales_view.total_quantity_sold + EXCLUDED.total_quantity_sold,
          total_revenue = product_sales_view.total_revenue + EXCLUDED.total_revenue,
          order_count = product_sales_view.order_count + 1
      `,
      [item.productId, item.quantity, lineRevenue.toFixed(2)]
    );

    await client.query(
      `
      UPDATE product_snapshot_view
      SET stock = GREATEST(stock - $1, 0),
          updated_at = NOW()
      WHERE product_id = $2
      `,
      [item.quantity, item.productId]
    );
  }

  const categoryMap = aggregateCategoryMetrics(items);
  for (const [categoryName, values] of categoryMap.entries()) {
    await client.query(
      `
      INSERT INTO category_metrics_view (category_name, total_revenue, total_orders)
      VALUES ($1, $2, $3)
      ON CONFLICT (category_name) DO UPDATE
      SET total_revenue = category_metrics_view.total_revenue + EXCLUDED.total_revenue,
          total_orders = category_metrics_view.total_orders + EXCLUDED.total_orders
      `,
      [categoryName, values.revenue.toFixed(2), values.orders]
    );
  }

  await client.query(
    `
    INSERT INTO customer_ltv_view (customer_id, total_spent, order_count, last_order_date)
    VALUES ($1, $2, 1, $3)
    ON CONFLICT (customer_id) DO UPDATE
    SET total_spent = customer_ltv_view.total_spent + EXCLUDED.total_spent,
        order_count = customer_ltv_view.order_count + 1,
        last_order_date = GREATEST(customer_ltv_view.last_order_date, EXCLUDED.last_order_date)
    `,
    [payload.customerId, Number(payload.total || 0).toFixed(2), orderTimestamp.toISOString()]
  );

  await client.query(
    `
    INSERT INTO hourly_sales_view (hour_timestamp, total_orders, total_revenue)
    VALUES (date_trunc('hour', $1::timestamptz), 1, $2)
    ON CONFLICT (hour_timestamp) DO UPDATE
    SET total_orders = hourly_sales_view.total_orders + 1,
        total_revenue = hourly_sales_view.total_revenue + EXCLUDED.total_revenue
    `,
    [orderTimestamp.toISOString(), Number(payload.total || 0).toFixed(2)]
  );

  await client.query(
    `
    UPDATE sync_status
    SET last_processed_event_timestamp = $1,
        updated_at = NOW()
    WHERE id = 1
    `,
    [orderTimestamp.toISOString()]
  );
}

async function applyProductCreated(client: PoolClient, payload: any): Promise<void> {
  const ts = payload.timestamp || new Date().toISOString();
  await client.query(
    `
    INSERT INTO product_snapshot_view (product_id, name, category, current_price, stock, last_price_change_at, updated_at)
    VALUES ($1, $2, $3, $4, $5, NULL, $6)
    ON CONFLICT (product_id) DO UPDATE
    SET name = EXCLUDED.name,
        category = EXCLUDED.category,
        current_price = EXCLUDED.current_price,
        stock = EXCLUDED.stock,
        updated_at = EXCLUDED.updated_at
    `,
    [payload.productId, payload.name || 'Unknown', payload.category || 'uncategorized', Number(payload.price || 0).toFixed(2), Number(payload.stock || 0), ts]
  );

  await client.query(
    `
    UPDATE sync_status
    SET last_processed_event_timestamp = $1,
        updated_at = NOW()
    WHERE id = 1
    `,
    [ts]
  );
}

async function applyPriceChanged(client: PoolClient, payload: any): Promise<void> {
  const ts = payload.timestamp || new Date().toISOString();
  await client.query(
    `
    INSERT INTO product_snapshot_view (product_id, name, category, current_price, stock, last_price_change_at, updated_at)
    VALUES ($1, 'Unknown', $2, $3, 0, $4, $5)
    ON CONFLICT (product_id) DO UPDATE
    SET current_price = EXCLUDED.current_price,
        category = COALESCE(EXCLUDED.category, product_snapshot_view.category),
        last_price_change_at = EXCLUDED.last_price_change_at,
        updated_at = EXCLUDED.updated_at
    `,
    [payload.productId, payload.category || 'uncategorized', Number(payload.newPrice || 0).toFixed(2), ts, ts]
  );

  await client.query(
    `
    UPDATE sync_status
    SET last_processed_event_timestamp = $1,
        updated_at = NOW()
    WHERE id = 1
    `,
    [ts]
  );
}

async function processEvent(envelope: any): Promise<void> {
  const client: PoolClient = await db.connect();
  try {
    await client.query('BEGIN');

    const idempotency = await client.query(
      'INSERT INTO processed_events (event_id) VALUES ($1) ON CONFLICT (event_id) DO NOTHING RETURNING event_id',
      [envelope.id]
    );

    if (idempotency.rowCount === 0) {
      await client.query('ROLLBACK');
      return;
    }

    const payload = envelope.payload || {};
    switch (payload.eventType) {
      case 'OrderCreated':
        await applyOrderCreated(client, payload);
        break;
      case 'ProductCreated':
        await applyProductCreated(client, payload);
        break;
      case 'PriceChanged':
        await applyPriceChanged(client, payload);
        break;
      case 'CustomerUpserted':
        await client.query(
          `
          UPDATE sync_status
          SET last_processed_event_timestamp = COALESCE($1, NOW()),
              updated_at = NOW()
          WHERE id = 1
          `,
          [payload.timestamp || null]
        );
        break;
      default:
        await client.query(
          `
          UPDATE sync_status
          SET last_processed_event_timestamp = COALESCE($1, NOW()),
              updated_at = NOW()
          WHERE id = 1
          `,
          [payload.timestamp || null]
        );
        break;
    }

    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

app.get('/health', async (_: Request, res: Response): Promise<void> => {
  try {
    await db.query('SELECT 1');
    res.status(200).json({ status: ready ? 'ok' : 'starting' });
  } catch (error) {
    const errorMsg = error instanceof Error ? error.message : String(error);
    res.status(500).json({ status: 'error', message: errorMsg });
  }
});

async function start(): Promise<void> {
  await initReadSchema();

  const connection: any = await connectBrokerWithRetry();
  const channel: any = await connection.createChannel();

  await channel.assertQueue('order-events', { durable: true });
  await channel.assertQueue('product-events', { durable: true });
  await channel.assertQueue('customer-events', { durable: true });
  channel.prefetch(10);

  const consumeQueue = async (queueName: string): Promise<void> => {
    await channel.consume(queueName, async (msg: Message | null) => {
      if (!msg) {
        return;
      }

      try {
        const envelope = JSON.parse(msg.content.toString());
        await processEvent(envelope);
        channel.ack(msg);
      } catch (error) {
        const errorMsg = error instanceof Error ? error.message : String(error);
        console.error('Consumer processing error', errorMsg);
        channel.nack(msg, false, true);
      }
    });
  };

  await consumeQueue('order-events');
  await consumeQueue('product-events');
  await consumeQueue('customer-events');

  app.listen(PORT, () => {
    ready = true;
    console.log(`consumer-service listening on ${PORT}`);
  });
}

start().catch((error) => {
  const errorMsg = error instanceof Error ? error.message : String(error);
  console.error('Failed to start consumer-service', errorMsg);
  process.exit(1);
});

export default app;
