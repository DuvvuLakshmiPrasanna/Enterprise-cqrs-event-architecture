import express, { Request, Response } from 'express';
import { Pool, QueryResult } from 'pg';

const PORT: number = Number(process.env.PORT || 8081);
const READ_DATABASE_URL: string | undefined = process.env.READ_DATABASE_URL;

if (!READ_DATABASE_URL) {
  throw new Error('Missing READ_DATABASE_URL');
}

const db: Pool = new Pool({ connectionString: READ_DATABASE_URL });
const app = express();
const READ_SCHEMA_LOCK_ID: number = 982451653;

async function initReadSchema(): Promise<void> {
  const client = await db.connect();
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

app.get('/health', async (_: Request, res: Response): Promise<void> => {
  try {
    await db.query('SELECT 1');
    res.status(200).json({ status: 'ok' });
  } catch (error) {
    const errorMsg = error instanceof Error ? error.message : String(error);
    res.status(500).json({ status: 'error', message: errorMsg });
  }
});

app.get('/api/analytics/products/:productId/sales', async (req: Request<{ productId: string }>, res: Response): Promise<void> => {
  const productId: number = Number(req.params.productId);
  if (!Number.isInteger(productId) || productId <= 0) {
    res.status(400).json({ error: 'Invalid productId' });
    return;
  }

  const result: QueryResult = await db.query(
    'SELECT product_id, total_quantity_sold, total_revenue, order_count FROM product_sales_view WHERE product_id = $1',
    [productId]
  );

  if (result.rowCount === 0) {
    res.status(200).json({
      productId,
      totalQuantitySold: 0,
      totalRevenue: 0,
      orderCount: 0,
    });
    return;
  }

  const row = result.rows[0];
  res.status(200).json({
    productId: row.product_id,
    totalQuantitySold: Number(row.total_quantity_sold),
    totalRevenue: Number(row.total_revenue),
    orderCount: Number(row.order_count),
  });
});

app.get('/api/analytics/products/:productId/current', async (req: Request<{ productId: string }>, res: Response): Promise<void> => {
  const productId: number = Number(req.params.productId);
  if (!Number.isInteger(productId) || productId <= 0) {
    res.status(400).json({ error: 'Invalid productId' });
    return;
  }

  const result: QueryResult = await db.query(
    `
    SELECT product_id, name, category, current_price, stock, last_price_change_at, updated_at
    FROM product_snapshot_view
    WHERE product_id = $1
    `,
    [productId]
  );

  if (result.rowCount === 0) {
    res.status(404).json({ error: 'Product not found in read model' });
    return;
  }

  const row = result.rows[0];
  res.status(200).json({
    productId: row.product_id,
    name: row.name,
    category: row.category,
    currentPrice: Number(row.current_price),
    stock: Number(row.stock),
    lastPriceChangeAt: row.last_price_change_at ? new Date(row.last_price_change_at).toISOString() : null,
    updatedAt: new Date(row.updated_at).toISOString(),
  });
});

app.get('/api/analytics/categories/:category/revenue', async (req: Request<{ category: string }>, res: Response): Promise<void> => {
  const category: string = req.params.category;

  const result: QueryResult = await db.query(
    'SELECT category_name, total_revenue, total_orders FROM category_metrics_view WHERE category_name = $1',
    [category]
  );

  if (result.rowCount === 0) {
    res.status(200).json({
      category,
      totalRevenue: 0,
      totalOrders: 0,
    });
    return;
  }

  const row = result.rows[0];
  res.status(200).json({
    category: row.category_name,
    totalRevenue: Number(row.total_revenue),
    totalOrders: Number(row.total_orders),
  });
});

app.get('/api/analytics/customers/:customerId/lifetime-value', async (req: Request<{ customerId: string }>, res: Response): Promise<void> => {
  const customerId: number = Number(req.params.customerId);
  if (!Number.isInteger(customerId) || customerId <= 0) {
    res.status(400).json({ error: 'Invalid customerId' });
    return;
  }

  const result: QueryResult = await db.query(
    'SELECT customer_id, total_spent, order_count, last_order_date FROM customer_ltv_view WHERE customer_id = $1',
    [customerId]
  );

  if (result.rowCount === 0) {
    res.status(200).json({
      customerId,
      totalSpent: 0,
      orderCount: 0,
      lastOrderDate: null,
    });
    return;
  }

  const row = result.rows[0];
  res.status(200).json({
    customerId: row.customer_id,
    totalSpent: Number(row.total_spent),
    orderCount: Number(row.order_count),
    lastOrderDate: row.last_order_date ? new Date(row.last_order_date).toISOString() : null,
  });
});

app.get('/api/analytics/sync-status', async (_: Request, res: Response): Promise<void> => {
  const result: QueryResult = await db.query('SELECT last_processed_event_timestamp FROM sync_status WHERE id = 1');
  const row = result.rows[0] || { last_processed_event_timestamp: null };

  const ts: string | null = row.last_processed_event_timestamp
    ? new Date(row.last_processed_event_timestamp).toISOString()
    : null;
  const lagSeconds: number | null = ts ? Math.max(0, Math.floor((Date.now() - new Date(ts).getTime()) / 1000)) : null;

  res.status(200).json({
    lastProcessedEventTimestamp: ts,
    lagSeconds,
  });
});

interface HourlyPoint {
  hourTimestamp: string;
  totalOrders: number;
  totalRevenue: number;
}

app.get('/api/analytics/sales/hourly', async (req: Request, res: Response): Promise<void> => {
  const hours: number = Number(req.query.hours || 24);
  if (!Number.isInteger(hours) || hours <= 0 || hours > 720) {
    res.status(400).json({ error: 'hours must be an integer between 1 and 720' });
    return;
  }

  const result: QueryResult = await db.query(
    `
    SELECT hour_timestamp, total_orders, total_revenue
    FROM hourly_sales_view
    WHERE hour_timestamp >= NOW() - ($1::text || ' hours')::interval
    ORDER BY hour_timestamp DESC
    `,
    [hours]
  );

  const points: HourlyPoint[] = result.rows.map((row: any) => ({
    hourTimestamp: new Date(row.hour_timestamp).toISOString(),
    totalOrders: Number(row.total_orders),
    totalRevenue: Number(row.total_revenue),
  }));

  res.status(200).json({
    hours,
    points,
  });
});

async function start(): Promise<void> {
  await initReadSchema();
  app.listen(PORT, () => {
    console.log(`query-service listening on ${PORT}`);
  });
}

start().catch((error) => {
  const errorMsg = error instanceof Error ? error.message : String(error);
  console.error('Failed to start query-service', errorMsg);
  process.exit(1);
});

export default app;
