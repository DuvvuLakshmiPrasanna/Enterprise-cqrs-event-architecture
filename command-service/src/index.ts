import express, { Request, Response } from 'express';
import amqp, { Connection, Channel } from 'amqplib';
import { Pool, PoolClient } from 'pg';

const PORT: number = Number(process.env.PORT || 8080);
const DATABASE_URL: string | undefined = process.env.DATABASE_URL;
const BROKER_URL: string | undefined = process.env.BROKER_URL;
const OUTBOX_POLL_INTERVAL_MS: number = Number(process.env.OUTBOX_POLL_INTERVAL_MS || 2000);

if (!DATABASE_URL || !BROKER_URL) {
  throw new Error('Missing DATABASE_URL or BROKER_URL');
}

const db: Pool = new Pool({ connectionString: DATABASE_URL });

const app = express();
app.use(express.json());

let brokerConnection: any = null;
let brokerChannel: any = null;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function initWriteSchema(): Promise<void> {
  await db.query('CREATE EXTENSION IF NOT EXISTS pgcrypto');

  await db.query(`
    CREATE TABLE IF NOT EXISTS products (
      id SERIAL PRIMARY KEY,
      name VARCHAR(255) NOT NULL,
      category VARCHAR(255) NOT NULL,
      price NUMERIC(12,2) NOT NULL CHECK (price >= 0),
      stock INTEGER NOT NULL CHECK (stock >= 0),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  await db.query(`
    CREATE TABLE IF NOT EXISTS customers (
      id INTEGER PRIMARY KEY,
      name VARCHAR(255) NOT NULL,
      email VARCHAR(255) UNIQUE NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  await db.query(`
    CREATE TABLE IF NOT EXISTS orders (
      id SERIAL PRIMARY KEY,
      customer_id INTEGER NOT NULL REFERENCES customers(id),
      total NUMERIC(12,2) NOT NULL CHECK (total >= 0),
      status VARCHAR(50) NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  await db.query(`
    CREATE TABLE IF NOT EXISTS order_items (
      id SERIAL PRIMARY KEY,
      order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
      product_id INTEGER NOT NULL REFERENCES products(id),
      quantity INTEGER NOT NULL CHECK (quantity > 0),
      price NUMERIC(12,2) NOT NULL CHECK (price >= 0)
    )
  `);

  await db.query(`
    CREATE TABLE IF NOT EXISTS outbox (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      topic VARCHAR(255) NOT NULL,
      payload JSONB NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      published_at TIMESTAMPTZ NULL
    )
  `);
}

async function connectBroker(): Promise<void> {
  const maxAttempts: number = Number(process.env.BROKER_CONNECT_MAX_ATTEMPTS || 30);
  const retryDelayMs: number = Number(process.env.BROKER_CONNECT_RETRY_DELAY_MS || 2000);

  let attempt: number = 0;
  while (attempt < maxAttempts) {
    attempt += 1;
    try {
      brokerConnection = await amqp.connect(BROKER_URL!);
      brokerChannel = await (brokerConnection as any).createChannel();
      await brokerChannel!.assertQueue('order-events', { durable: true });
      await brokerChannel!.assertQueue('product-events', { durable: true });
      await brokerChannel!.assertQueue('customer-events', { durable: true });
      return;
    } catch (error) {
      if (attempt >= maxAttempts) {
        throw error;
      }
      const errorMsg = error instanceof Error ? error.message : String(error);
      console.error(`Broker connect attempt ${attempt} failed: ${errorMsg}. Retrying in ${retryDelayMs}ms...`);
      await sleep(retryDelayMs);
    }
  }
}

function toNumber(value: any): number {
  return Number(value);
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

interface Product {
  name?: string;
  category?: string;
  price?: number;
  stock?: number;
}

app.post('/api/products', async (req: Request<never, never, Product>, res: Response): Promise<void> => {
  const { name, category, price, stock } = req.body || {};

  if (!name || !category || typeof price !== 'number' || !Number.isInteger(stock) || stock! < 0 || price < 0) {
    res.status(400).json({ error: 'Invalid product payload' });
    return;
  }

  const client: PoolClient = await db.connect();
  try {
    await client.query('BEGIN');

    const productResult = await client.query(
      'INSERT INTO products (name, category, price, stock) VALUES ($1, $2, $3, $4) RETURNING id, name, category, price, stock, created_at',
      [name, category, price, stock]
    );

    const product = productResult.rows[0];
    const eventPayload = {
      eventType: 'ProductCreated',
      productId: product.id,
      name: product.name,
      category: product.category,
      price: toNumber(product.price),
      stock: product.stock,
      timestamp: product.created_at,
    };

    await client.query('INSERT INTO outbox (topic, payload) VALUES ($1, $2::jsonb)', [
      'product-events',
      JSON.stringify(eventPayload),
    ]);

    await client.query('COMMIT');

    res.status(201).json({ productId: product.id });
  } catch (error) {
    await client.query('ROLLBACK');
    const errorMsg = error instanceof Error ? error.message : String(error);
    res.status(500).json({ error: errorMsg });
  } finally {
    client.release();
  }
});

interface Customer {
  customerId?: number;
  name?: string;
  email?: string;
}

app.post('/api/customers', async (req: Request<never, never, Customer>, res: Response): Promise<void> => {
  const { customerId, name, email } = req.body || {};
  const normalizedCustomerId: number = Number(customerId);

  if (!Number.isInteger(normalizedCustomerId) || normalizedCustomerId <= 0 || !name) {
    res.status(400).json({ error: 'Invalid customer payload' });
    return;
  }

  const client: PoolClient = await db.connect();
  try {
    await client.query('BEGIN');

    const customerResult = await client.query(
      `
      INSERT INTO customers (id, name, email)
      VALUES ($1, $2, $3)
      ON CONFLICT (id) DO UPDATE
      SET name = EXCLUDED.name,
          email = COALESCE(EXCLUDED.email, customers.email),
          updated_at = NOW()
      RETURNING id, name, email, created_at
      `,
      [normalizedCustomerId, name, email || null]
    );

    const customer = customerResult.rows[0];
    const eventPayload = {
      eventType: 'CustomerUpserted',
      customerId: customer.id,
      name: customer.name,
      email: customer.email,
      timestamp: customer.created_at,
    };

    await client.query('INSERT INTO outbox (topic, payload) VALUES ($1, $2::jsonb)', [
      'customer-events',
      JSON.stringify(eventPayload),
    ]);

    await client.query('COMMIT');
    res.status(201).json({ customerId: customer.id });
  } catch (error) {
    await client.query('ROLLBACK');
    const errorMsg = error instanceof Error ? error.message : String(error);
    res.status(500).json({ error: errorMsg });
  } finally {
    client.release();
  }
});

interface PriceUpdate {
  price?: number;
}

app.put('/api/products/:id/price', async (req: Request<{ id: string }, never, PriceUpdate>, res: Response): Promise<void> => {
  const productId: number = Number(req.params.id);
  const { price } = req.body || {};

  if (!Number.isInteger(productId) || productId <= 0 || typeof price !== 'number' || price < 0) {
    res.status(400).json({ error: 'Invalid product id or price' });
    return;
  }

  const client: PoolClient = await db.connect();
  try {
    await client.query('BEGIN');

    const currentProductResult = await client.query(
      'SELECT id, category, price FROM products WHERE id = $1 FOR UPDATE',
      [productId]
    );
    if (currentProductResult.rowCount === 0) {
      await client.query('ROLLBACK');
      res.status(404).json({ error: 'Product not found' });
      return;
    }

    const current = currentProductResult.rows[0];
    await client.query('UPDATE products SET price = $1, updated_at = NOW() WHERE id = $2', [price, productId]);

    const eventPayload = {
      eventType: 'PriceChanged',
      productId,
      category: current.category,
      oldPrice: toNumber(current.price),
      newPrice: price,
      timestamp: new Date().toISOString(),
    };

    await client.query('INSERT INTO outbox (topic, payload) VALUES ($1, $2::jsonb)', [
      'product-events',
      JSON.stringify(eventPayload),
    ]);

    await client.query('COMMIT');
    res.status(200).json({ productId, price });
  } catch (error) {
    await client.query('ROLLBACK');
    const errorMsg = error instanceof Error ? error.message : String(error);
    res.status(500).json({ error: errorMsg });
  } finally {
    client.release();
  }
});

interface OrderItem {
  productId?: number;
  quantity?: number;
  price?: number;
}

interface NormalizedOrderItem {
  productId: number;
  quantity: number;
  price: number;
}

interface OrderRequest {
  customerId?: number;
  items?: OrderItem[];
}

app.post('/api/orders', async (req: Request<never, never, OrderRequest>, res: Response): Promise<void> => {
  const { customerId, items } = req.body || {};

  if (!Number.isInteger(customerId) || !Array.isArray(items) || items.length === 0) {
    res.status(400).json({ error: 'Invalid order payload' });
    return;
  }

  const normalizedItems: NormalizedOrderItem[] = [];
  for (const item of items) {
    const productId: number = Number(item.productId);
    const quantity: number = Number(item.quantity);
    const price: number = Number(item.price);
    if (
      !Number.isInteger(productId) ||
      productId <= 0 ||
      !Number.isInteger(quantity) ||
      quantity <= 0 ||
      Number.isNaN(price) ||
      price < 0
    ) {
      res.status(400).json({ error: 'Each item must include valid productId, quantity, and price' });
      return;
    }
    normalizedItems.push({ productId, quantity, price });
  }

  const client: PoolClient = await db.connect();
  try {
    await client.query('BEGIN');

    const customerResult = await client.query('SELECT id FROM customers WHERE id = $1 FOR UPDATE', [customerId]);
    if (customerResult.rowCount === 0) {
      await client.query(
        'INSERT INTO customers (id, name, email) VALUES ($1, $2, NULL)',
        [customerId, `Customer ${customerId}`]
      );
    }

    let total: number = 0;
    const enrichedItems: any[] = [];

    for (const item of normalizedItems) {
      const productResult = await client.query(
        'SELECT id, name, category, price, stock FROM products WHERE id = $1 FOR UPDATE',
        [item.productId]
      );

      if (productResult.rowCount === 0) {
        await client.query('ROLLBACK');
        res.status(400).json({ error: `Product ${item.productId} not found` });
        return;
      }

      const product = productResult.rows[0];
      if (product.stock < item.quantity) {
        await client.query('ROLLBACK');
        res.status(400).json({ error: `Insufficient stock for product ${item.productId}` });
        return;
      }

      const unitPrice: number = item.price!;
      const lineTotal: number = unitPrice * item.quantity!;
      total += lineTotal;

      await client.query('UPDATE products SET stock = stock - $1, updated_at = NOW() WHERE id = $2', [
        item.quantity,
        item.productId,
      ]);

      enrichedItems.push({
        productId: item.productId,
        productName: product.name,
        category: product.category,
        quantity: item.quantity,
        price: unitPrice,
        lineTotal,
      });
    }

    const orderResult = await client.query(
      'INSERT INTO orders (customer_id, total, status) VALUES ($1, $2, $3) RETURNING id, created_at',
      [customerId, total.toFixed(2), 'CREATED']
    );

    const order = orderResult.rows[0];
    for (const item of enrichedItems) {
      await client.query(
        'INSERT INTO order_items (order_id, product_id, quantity, price) VALUES ($1, $2, $3, $4)',
        [order.id, item.productId, item.quantity, item.price]
      );
    }

    const eventPayload = {
      eventType: 'OrderCreated',
      orderId: order.id,
      customerId,
      items: enrichedItems,
      total: Number(total.toFixed(2)),
      timestamp: order.created_at,
    };

    await client.query('INSERT INTO outbox (topic, payload) VALUES ($1, $2::jsonb)', [
      'order-events',
      JSON.stringify(eventPayload),
    ]);

    await client.query('COMMIT');
    res.status(201).json({ orderId: order.id });
  } catch (error) {
    await client.query('ROLLBACK');
    const errorMsg = error instanceof Error ? error.message : String(error);
    res.status(500).json({ error: errorMsg });
  } finally {
    client.release();
  }
});

async function publishOutboxBatch(): Promise<void> {
  if (!brokerChannel) {
    return;
  }

  const client: PoolClient = await db.connect();
  try {
    await client.query('BEGIN');
    const result = await client.query(`
      SELECT id, topic, payload, created_at
      FROM outbox
      WHERE published_at IS NULL
        AND created_at <= NOW() - INTERVAL '1 second'
      ORDER BY created_at ASC
      LIMIT 50
      FOR UPDATE SKIP LOCKED
    `);

    for (const row of result.rows) {
      const envelope = {
        id: row.id,
        topic: row.topic,
        payload: row.payload,
        createdAt: row.created_at,
      };

      await brokerChannel!.assertQueue(row.topic, { durable: true });
      brokerChannel!.sendToQueue(row.topic, Buffer.from(JSON.stringify(envelope)), {
        persistent: true,
      });

      await client.query('UPDATE outbox SET published_at = NOW() WHERE id = $1', [row.id]);
    }

    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
  } finally {
    client.release();
  }
}

async function start(): Promise<void> {
  await initWriteSchema();
  await connectBroker();

  app.listen(PORT, () => {
    console.log(`command-service listening on ${PORT}`);
  });

  setInterval(() => {
    publishOutboxBatch().catch((error) => {
      const errorMsg = error instanceof Error ? error.message : String(error);
      console.error('outbox publisher error', errorMsg);
    });
  }, OUTBOX_POLL_INTERVAL_MS);
}

start().catch((error) => {
  const errorMsg = error instanceof Error ? error.message : String(error);
  console.error('Failed to start command-service', errorMsg);
  process.exit(1);
});

export default app;
