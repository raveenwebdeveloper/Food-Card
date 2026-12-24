import { Router } from 'express';
import { randomBytes } from 'node:crypto';
import argon2 from 'argon2';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { config } from './config.js';
import { pool, writeAudit } from './db.js';
import {
  CART_COOKIE,
  SESSION_COOKIE,
  getOrCreateCartToken,
  hashToken,
  newOpaqueToken,
  optionalAuth,
  requireAuth,
  requireRole,
  type FoodRole,
} from './auth.js';
import { readMediaFile, saveValidatedImage } from './media.js';

export const router = Router();

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 12,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'too_many_requests' },
});

const uuidSchema = z.string().uuid();

const ALLOWED_TRANSITIONS: Record<string, string[]> = {
  pending: ['confirmed', 'cancelled'],
  confirmed: ['preparing', 'cancelled'],
  preparing: ['ready', 'cancelled'],
  ready: ['completed'],
  completed: [],
  cancelled: [],
};

function generateOrderNumber(): string {
  const d = new Date();
  const yy = String(d.getFullYear()).slice(-2);
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const rand = randomBytes(3).toString('hex').toUpperCase();
  return `FC-${yy}${mm}${dd}-${rand}`;
}

router.get('/health', async (_req, res) => {
  try {
    await pool.query('SELECT 1');
    return res.json({ status: 'ok', service: 'food-card-api', db: 'connected' });
  } catch {
    return res.status(503).json({ status: 'degraded', service: 'food-card-api', db: 'disconnected' });
  }
});

/* ==================== MEDIA (S2: nosniff, UUID keys) ==================== */
router.get('/media/:key', async (req, res, next) => {
  try {
    const file = await readMediaFile(req.params.key);
    if (!file) return res.status(404).json({ error: 'not_found' });
    res.setHeader('Content-Type', file.mime);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    return res.send(file.buf);
  } catch (err) {
    return next(err);
  }
});

/* ==================== AUTH (P1) ==================== */
router.post('/auth/login', authLimiter, async (req, res, next) => {
  try {
    const body = z.object({
      email: z.string().email().max(180),
      password: z.string().min(1).max(200),
    }).safeParse(req.body);
    if (!body.success) return res.status(400).json({ error: 'invalid_input' });

    const { rows } = await pool.query<{
      id: string; email: string; display_name: string; password_hash: string; role: FoodRole; is_enabled: boolean;
    }>('SELECT id, email, display_name, password_hash, role, is_enabled FROM users WHERE email = $1', [body.data.email.toLowerCase().trim()]);

    const u = rows[0];
    if (!u || !u.is_enabled || !(await argon2.verify(u.password_hash, body.data.password))) {
      return res.status(401).json({ error: 'invalid_credentials' });
    }
    const token = newOpaqueToken();
    const expiresAt = new Date(Date.now() + config.SESSION_TTL_HOURS * 60 * 60 * 1000);
    await pool.query('INSERT INTO app_sessions (token_hash, user_id, expires_at) VALUES ($1, $2, $3)', [hashToken(token), u.id, expiresAt]);
    await writeAudit(pool, { actorUserId: u.id, action: 'auth.login', entityType: 'user', entityId: u.id });

    res.cookie(SESSION_COOKIE, token, {
      httpOnly: true,
      sameSite: config.COOKIE_SAME_SITE,
      secure: config.NODE_ENV === 'production',
      path: '/',
      maxAge: config.SESSION_TTL_HOURS * 60 * 60 * 1000,
    });
    return res.json({ user: { id: u.id, email: u.email, displayName: u.display_name, role: u.role } });
  } catch (err) {
    return next(err);
  }
});

router.post('/auth/logout', async (req, res, next) => {
  try {
    const token = req.cookies?.[SESSION_COOKIE] as string | undefined;
    if (token) await pool.query('DELETE FROM app_sessions WHERE token_hash = $1', [hashToken(token)]);
    res.clearCookie(SESSION_COOKIE, { path: '/' });
    return res.json({ ok: true });
  } catch (err) {
    return next(err);
  }
});

router.get('/auth/me', optionalAuth, (req, res) => {
  return res.json({ user: req.user ?? null });
});

/* ==================== MENU CATALOG (P2 / S1) ==================== */
router.get('/categories', async (_req, res, next) => {
  try {
    const { rows } = await pool.query('SELECT id, name, sort_order AS "sortOrder" FROM food_categories WHERE is_active = true ORDER BY sort_order, name');
    return res.json({ categories: rows });
  } catch (err) {
    return next(err);
  }
});

router.get('/products', optionalAuth, async (req, res, next) => {
  try {
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const categoryId = typeof req.query.categoryId === 'string' ? req.query.categoryId : '';
    const isStaff = req.user && (req.user.role === 'owner' || req.user.role === 'staff');
    const includeArchived = isStaff && req.query.includeArchived === 'true';

    const params: unknown[] = [];
    const clauses: string[] = [];
    if (!includeArchived) clauses.push('p.is_archived = false');
    if (categoryId && uuidSchema.safeParse(categoryId).success) {
      params.push(categoryId);
      clauses.push(`p.category_id = $${params.length}`);
    }
    if (q) {
      params.push(`%${q}%`);
      clauses.push(`(p.name ILIKE $${params.length} OR p.description ILIKE $${params.length})`);
    }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const { rows } = await pool.query(
      `SELECT p.id, p.category_id AS "categoryId", c.name AS "categoryName",
              p.name, p.description, p.price_paise AS "pricePaise", p.image_key AS "imageKey",
              p.is_available AS "isAvailable", p.is_archived AS "isArchived"
       FROM food_products p
       LEFT JOIN food_categories c ON c.id = p.category_id
       ${where}
       ORDER BY c.sort_order NULLS LAST, p.name ASC`,
      params,
    );
    return res.json({ products: rows });
  } catch (err) {
    return next(err);
  }
});

router.post('/products', requireAuth, requireRole('owner', 'staff'), async (req, res, next) => {
  try {
    const body = z.object({
      name: z.string().trim().min(1).max(160),
      description: z.string().trim().max(500).default(''),
      pricePaise: z.coerce.number().int().min(0).max(100_000_000),
      categoryId: z.string().uuid().nullable().optional(),
      isAvailable: z.boolean().default(true),
      imageDataUrl: z.string().max(4_000_000).optional(),
    }).safeParse(req.body);
    if (!body.success) return res.status(400).json({ error: 'invalid_input', details: body.error.flatten() });

    let imageKey: string | null = null;
    if (body.data.imageDataUrl) {
      try {
        imageKey = await saveValidatedImage(body.data.imageDataUrl);
      } catch (e) {
        return res.status(400).json({ error: (e as Error).message });
      }
    }

    const { rows } = await pool.query(
      `INSERT INTO food_products (category_id, name, description, price_paise, image_key, is_available)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING id, category_id AS "categoryId", name, description, price_paise AS "pricePaise",
                 image_key AS "imageKey", is_available AS "isAvailable", is_archived AS "isArchived"`,
      [body.data.categoryId ?? null, body.data.name, body.data.description, body.data.pricePaise, imageKey, body.data.isAvailable],
    );
    await writeAudit(pool, { actorUserId: req.user!.id, action: 'product.created', entityType: 'food_product', entityId: rows[0].id });
    return res.status(201).json({ product: rows[0] });
  } catch (err) {
    return next(err);
  }
});

router.patch('/products/:id', requireAuth, requireRole('owner', 'staff'), async (req, res, next) => {
  try {
    if (!uuidSchema.safeParse(req.params.id).success) return res.status(400).json({ error: 'invalid_id' });
    const body = z.object({
      name: z.string().trim().min(1).max(160).optional(),
      description: z.string().trim().max(500).optional(),
      pricePaise: z.coerce.number().int().min(0).max(100_000_000).optional(),
      categoryId: z.string().uuid().nullable().optional(),
      isAvailable: z.boolean().optional(),
      isArchived: z.boolean().optional(),
      imageDataUrl: z.string().max(4_000_000).optional(),
    }).safeParse(req.body);
    if (!body.success) return res.status(400).json({ error: 'invalid_input' });

    let newImageKey: string | null = null;
    if (body.data.imageDataUrl) {
      try {
        newImageKey = await saveValidatedImage(body.data.imageDataUrl);
      } catch (e) {
        return res.status(400).json({ error: (e as Error).message });
      }
    }

    const { rowCount, rows } = await pool.query(
      `UPDATE food_products
       SET name = COALESCE($2, name),
           description = COALESCE($3, description),
           price_paise = COALESCE($4, price_paise),
           category_id = COALESCE($5, category_id),
           is_available = COALESCE($6, is_available),
           is_archived = COALESCE($7, is_archived),
           image_key = COALESCE($8, image_key),
           updated_at = now()
       WHERE id = $1
       RETURNING id, name, description, price_paise AS "pricePaise", image_key AS "imageKey",
                 is_available AS "isAvailable", is_archived AS "isArchived"`,
      [
        req.params.id,
        body.data.name ?? null,
        body.data.description ?? null,
        body.data.pricePaise ?? null,
        body.data.categoryId ?? null,
        body.data.isAvailable ?? null,
        body.data.isArchived ?? null,
        newImageKey,
      ],
    );
    if (!rowCount) return res.status(404).json({ error: 'not_found' });
    await writeAudit(pool, { actorUserId: req.user!.id, action: 'product.updated', entityType: 'food_product', entityId: req.params.id });
    return res.json({ product: rows[0] });
  } catch (err) {
    return next(err);
  }
});

router.delete('/products/:id', requireAuth, requireRole('owner', 'staff'), async (req, res, next) => {
  try {
    if (!uuidSchema.safeParse(req.params.id).success) return res.status(400).json({ error: 'invalid_id' });
    const { rowCount } = await pool.query('UPDATE food_products SET is_archived = true, updated_at = now() WHERE id = $1', [req.params.id]);
    if (!rowCount) return res.status(404).json({ error: 'not_found' });
    await writeAudit(pool, { actorUserId: req.user!.id, action: 'product.archived', entityType: 'food_product', entityId: req.params.id });
    return res.json({ ok: true });
  } catch (err) {
    return next(err);
  }
});

/* ==================== ISOLATED CART (P3: HTTP-only cart_token) ==================== */
async function readCartPayload(cartTokenHash: string) {
  const { rows } = await pool.query<{
    productId: string; name: string; unitPricePaise: number; quantity: number; imageKey: string | null; isAvailable: boolean; isArchived: boolean;
  }>(
    `SELECT ci.product_id AS "productId", p.name, p.price_paise AS "unitPricePaise",
            ci.quantity, p.image_key AS "imageKey", p.is_available AS "isAvailable", p.is_archived AS "isArchived"
     FROM carts c
     JOIN cart_items ci ON ci.cart_id = c.id
     JOIN food_products p ON p.id = ci.product_id
     WHERE c.cart_token_hash = $1
     ORDER BY p.name ASC`,
    [cartTokenHash],
  );
  const active = rows.filter((r) => !r.isArchived && r.isAvailable);
  const subtotalPaise = active.reduce((acc, r) => acc + r.unitPricePaise * r.quantity, 0);
  const taxPaise = Math.round((subtotalPaise * config.TAX_RATE_BPS) / 10_000);
  return {
    items: rows.map((r) => ({ ...r, lineTotalPaise: r.unitPricePaise * r.quantity })),
    subtotalPaise,
    taxPaise,
    totalPaise: subtotalPaise + taxPaise,
  };
}

router.get('/cart', async (req, res, next) => {
  try {
    const token = getOrCreateCartToken(req, res);
    return res.json(await readCartPayload(hashToken(token)));
  } catch (err) {
    return next(err);
  }
});

router.post('/cart/items', optionalAuth, async (req, res, next) => {
  try {
    const body = z.object({
      productId: z.string().uuid(),
      quantity: z.coerce.number().int().min(1).max(99).default(1),
    }).safeParse(req.body);
    if (!body.success) return res.status(400).json({ error: 'invalid_input' });

    const token = getOrCreateCartToken(req, res);
    const tokenHash = hashToken(token);

    const p = await pool.query<{ is_available: boolean; is_archived: boolean }>(
      'SELECT is_available, is_archived FROM food_products WHERE id = $1',
      [body.data.productId],
    );
    if (!p.rowCount || p.rows[0].is_archived || !p.rows[0].is_available) {
      return res.status(404).json({ error: 'product_unavailable' });
    }

    const cartRes = await pool.query<{ id: string }>(
      `INSERT INTO carts (cart_token_hash, user_id) VALUES ($1, $2)
       ON CONFLICT (cart_token_hash) DO UPDATE SET updated_at = now()
       RETURNING id`,
      [tokenHash, req.user?.id ?? null],
    );
    await pool.query(
      `INSERT INTO cart_items (cart_id, product_id, quantity) VALUES ($1, $2, $3)
       ON CONFLICT (cart_id, product_id) DO UPDATE SET quantity = LEAST(99, cart_items.quantity + EXCLUDED.quantity)`,
      [cartRes.rows[0].id, body.data.productId, body.data.quantity],
    );
    return res.json(await readCartPayload(tokenHash));
  } catch (err) {
    return next(err);
  }
});

router.patch('/cart/items/:productId', async (req, res, next) => {
  try {
    if (!uuidSchema.safeParse(req.params.productId).success) return res.status(400).json({ error: 'invalid_id' });
    const body = z.object({ quantity: z.coerce.number().int().min(0).max(99) }).safeParse(req.body);
    if (!body.success) return res.status(400).json({ error: 'invalid_input' });

    const token = getOrCreateCartToken(req, res);
    const tokenHash = hashToken(token);
    const cart = await pool.query<{ id: string }>('SELECT id FROM carts WHERE cart_token_hash = $1', [tokenHash]);
    if (cart.rowCount) {
      if (body.data.quantity === 0) {
        await pool.query('DELETE FROM cart_items WHERE cart_id = $1 AND product_id = $2', [cart.rows[0].id, req.params.productId]);
      } else {
        await pool.query('UPDATE cart_items SET quantity = $3 WHERE cart_id = $1 AND product_id = $2', [cart.rows[0].id, req.params.productId, body.data.quantity]);
      }
    }
    return res.json(await readCartPayload(tokenHash));
  } catch (err) {
    return next(err);
  }
});

/* ==================== ATOMIC CHECKOUT (P4: AC-02, AC-03, AC-04, AC-05) ==================== */
router.post('/checkout', optionalAuth, async (req, res, next) => {
  try {
    const body = z.object({
      customerName: z.string().trim().min(2).max(120),
      customerPhone: z.string().trim().min(8).max(20),
      deliveryAddress: z.string().trim().min(5).max(400),
      paymentMethod: z.enum(['cod', 'upi']).default('cod'),
    }).safeParse(req.body);
    if (!body.success) return res.status(400).json({ error: 'invalid_input', details: body.error.flatten() });

    const rawCartToken = req.cookies?.[CART_COOKIE] as string | undefined;
    if (!rawCartToken) return res.status(400).json({ error: 'cart_empty' });
    const tokenHash = hashToken(rawCartToken);

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const cartRes = await client.query<{ id: string }>('SELECT id FROM carts WHERE cart_token_hash = $1 FOR UPDATE', [tokenHash]);
      if (!cartRes.rowCount) {
        await client.query('ROLLBACK');
        return res.status(400).json({ error: 'cart_empty' });
      }
      const cartId = cartRes.rows[0].id;

      // Authoritative DB prices only — any price sent by browser is completely ignored!
      const itemsRes = await client.query<{
        product_id: string; name: string; price_paise: number; quantity: number;
      }>(
        `SELECT p.id AS product_id, p.name, p.price_paise, ci.quantity
         FROM cart_items ci
         JOIN food_products p ON p.id = ci.product_id
         WHERE ci.cart_id = $1 AND p.is_archived = false AND p.is_available = true`,
        [cartId],
      );
      if (!itemsRes.rowCount) {
        await client.query('ROLLBACK');
        return res.status(400).json({ error: 'cart_empty' });
      }

      const subtotalPaise = itemsRes.rows.reduce((sum, item) => sum + item.price_paise * item.quantity, 0);
      const taxPaise = Math.round((subtotalPaise * config.TAX_RATE_BPS) / 10_000);
      const totalPaise = subtotalPaise + taxPaise;
      const orderNumber = generateOrderNumber();

      const orderRes = await client.query(
        `INSERT INTO orders (order_number, customer_name, customer_phone, delivery_address, payment_method, status, subtotal_paise, tax_paise, total_paise, cart_token_hash, user_id)
         VALUES ($1, $2, $3, $4, $5, 'pending', $6, $7, $8, $9, $10)
         RETURNING id, order_number AS "orderNumber", status, subtotal_paise AS "subtotalPaise",
                   tax_paise AS "taxPaise", total_paise AS "totalPaise", created_at AS "createdAt"`,
        [
          orderNumber,
          body.data.customerName,
          body.data.customerPhone,
          body.data.deliveryAddress,
          body.data.paymentMethod,
          subtotalPaise,
          taxPaise,
          totalPaise,
          tokenHash,
          req.user?.id ?? null,
        ],
      );
      const order = orderRes.rows[0];

      for (const item of itemsRes.rows) {
        await client.query(
          `INSERT INTO order_items (order_id, product_id, product_name_snapshot, unit_price_paise, quantity, line_total_paise)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [order.id, item.product_id, item.name, item.price_paise, item.quantity, item.price_paise * item.quantity],
        );
      }

      await client.query('DELETE FROM cart_items WHERE cart_id = $1', [cartId]);
      await writeAudit(client, { actorUserId: req.user?.id ?? null, action: 'order.placed', entityType: 'order', entityId: order.id, meta: { orderNumber, totalPaise } });
      await client.query('COMMIT');
      return res.status(201).json({ order });
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  } catch (err) {
    return next(err);
  }
});

/* ==================== ORDERS & QUEUE (P5) ==================== */
router.get('/my-orders', async (req, res, next) => {
  try {
    const rawCartToken = req.cookies?.[CART_COOKIE] as string | undefined;
    if (!rawCartToken) return res.json({ orders: [] });
    const tokenHash = hashToken(rawCartToken);
    const { rows } = await pool.query(
      `SELECT o.id, o.order_number AS "orderNumber", o.status, o.payment_method AS "paymentMethod",
              o.subtotal_paise AS "subtotalPaise", o.tax_paise AS "taxPaise", o.total_paise AS "totalPaise",
              o.created_at AS "createdAt",
              COALESCE((SELECT json_agg(json_build_object('name', oi.product_name_snapshot, 'qty', oi.quantity, 'unitPricePaise', oi.unit_price_paise, 'lineTotalPaise', oi.line_total_paise)) FROM order_items oi WHERE oi.order_id = o.id), '[]'::json) AS items
       FROM orders o
       WHERE o.cart_token_hash = $1
       ORDER BY o.created_at DESC
       LIMIT 30`,
      [tokenHash],
    );
    return res.json({ orders: rows });
  } catch (err) {
    return next(err);
  }
});

router.get('/orders', requireAuth, requireRole('owner', 'staff'), async (req, res, next) => {
  try {
    const status = typeof req.query.status === 'string' ? req.query.status : '';
    const valid = ['pending', 'confirmed', 'preparing', 'ready', 'completed', 'cancelled'].includes(status);
    const { rows } = await pool.query(
      `SELECT o.id, o.order_number AS "orderNumber", o.customer_name AS "customerName",
              o.customer_phone AS "customerPhone", o.delivery_address AS "deliveryAddress",
              o.payment_method AS "paymentMethod", o.status,
              o.subtotal_paise AS "subtotalPaise", o.tax_paise AS "taxPaise", o.total_paise AS "totalPaise",
              o.created_at AS "createdAt",
              COALESCE((SELECT json_agg(json_build_object('name', oi.product_name_snapshot, 'qty', oi.quantity, 'unitPricePaise', oi.unit_price_paise, 'lineTotalPaise', oi.line_total_paise)) FROM order_items oi WHERE oi.order_id = o.id), '[]'::json) AS items
       FROM orders o
       ${valid ? 'WHERE o.status = $1' : ''}
       ORDER BY o.created_at DESC
       LIMIT 100`,
      valid ? [status] : [],
    );
    return res.json({ orders: rows });
  } catch (err) {
    return next(err);
  }
});

router.patch('/orders/:id/status', requireAuth, requireRole('owner', 'staff'), async (req, res, next) => {
  try {
    if (!uuidSchema.safeParse(req.params.id).success) return res.status(400).json({ error: 'invalid_id' });
    const body = z.object({ status: z.enum(['confirmed', 'preparing', 'ready', 'completed', 'cancelled']) }).safeParse(req.body);
    if (!body.success) return res.status(400).json({ error: 'invalid_input' });

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const cur = await client.query<{ status: string }>('SELECT status FROM orders WHERE id = $1 FOR UPDATE', [req.params.id]);
      if (!cur.rowCount) {
        await client.query('ROLLBACK');
        return res.status(404).json({ error: 'not_found' });
      }
      const allowed = ALLOWED_TRANSITIONS[cur.rows[0].status] || [];
      if (!allowed.includes(body.data.status)) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'invalid_status_transition', from: cur.rows[0].status, to: body.data.status });
      }
      const { rows } = await client.query(
        'UPDATE orders SET status = $2, updated_at = now() WHERE id = $1 RETURNING id, status',
        [req.params.id, body.data.status],
      );
      await writeAudit(client, { actorUserId: req.user!.id, action: 'order.status_updated', entityType: 'order', entityId: req.params.id, meta: { from: cur.rows[0].status, to: body.data.status } });
      await client.query('COMMIT');
      return res.json({ order: rows[0] });
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  } catch (err) {
    return next(err);
  }
});

/* ==================== OWNER: REPORTS, STAFF & AUDIT (S4, S5) ==================== */
router.get('/admin/reports', requireAuth, requireRole('owner'), async (_req, res, next) => {
  try {
    const [kpis, topItems, daily] = await Promise.all([
      pool.query(`
        SELECT
          (SELECT count(*)::int FROM orders WHERE status = 'completed') AS "completedOrders",
          (SELECT count(*)::int FROM orders WHERE status IN ('pending','confirmed','preparing','ready')) AS "activeOrders",
          (SELECT count(*)::int FROM orders WHERE status = 'cancelled') AS "cancelledOrders",
          (SELECT COALESCE(SUM(total_paise), 0)::int FROM orders WHERE status = 'completed') AS "totalRevenuePaise",
          (SELECT COALESCE(AVG(total_paise), 0)::int FROM orders WHERE status = 'completed') AS "aovPaise"
      `),
      pool.query(`
        SELECT oi.product_name_snapshot AS name,
               SUM(oi.quantity)::int AS qty,
               SUM(oi.line_total_paise)::int AS "revenuePaise"
        FROM order_items oi
        JOIN orders o ON o.id = oi.order_id
        WHERE o.status = 'completed'
        GROUP BY oi.product_name_snapshot
        ORDER BY "revenuePaise" DESC
        LIMIT 8
      `),
      pool.query(`
        SELECT (o.created_at AT TIME ZONE 'Asia/Kolkata')::date::text AS day,
               count(*)::int AS orders,
               SUM(o.total_paise)::int AS "revenuePaise"
        FROM orders o
        WHERE o.status = 'completed'
        GROUP BY day
        ORDER BY day DESC
        LIMIT 14
      `),
    ]);
    return res.json({ kpis: kpis.rows[0], topItems: topItems.rows, daily: daily.rows });
  } catch (err) {
    return next(err);
  }
});

router.get('/admin/users', requireAuth, requireRole('owner'), async (_req, res, next) => {
  try {
    const { rows } = await pool.query('SELECT id, email, display_name AS "displayName", role, is_enabled AS "isEnabled", created_at AS "createdAt" FROM users ORDER BY created_at DESC');
    return res.json({ users: rows });
  } catch (err) {
    return next(err);
  }
});

router.post('/admin/users', requireAuth, requireRole('owner'), async (req, res, next) => {
  try {
    const body = z.object({
      email: z.string().email(),
      displayName: z.string().trim().min(2).max(120),
      password: z.string().min(8).max(200),
      role: z.enum(['owner', 'staff']),
    }).safeParse(req.body);
    if (!body.success) return res.status(400).json({ error: 'invalid_input' });
    const hash = await argon2.hash(body.data.password, { type: argon2.argon2id });
    const { rows } = await pool.query(
      `INSERT INTO users (email, display_name, password_hash, role, is_enabled)
       VALUES ($1, $2, $3, $4, true)
       RETURNING id, email, display_name AS "displayName", role`,
      [body.data.email.toLowerCase().trim(), body.data.displayName, hash, body.data.role],
    );
    await writeAudit(pool, { actorUserId: req.user!.id, action: 'user.provisioned', entityType: 'user', entityId: rows[0].id, meta: { role: body.data.role } });
    return res.status(201).json({ user: rows[0] });
  } catch (err: unknown) {
    if ((err as { code?: string }).code === '23505') return res.status(409).json({ error: 'email_exists' });
    return next(err);
  }
});

router.get('/admin/audit', requireAuth, requireRole('owner'), async (_req, res, next) => {
  try {
    const { rows } = await pool.query(
      `SELECT a.id, a.action, a.entity_type AS "entityType", a.entity_id AS "entityId",
              a.status, a.severity, a.created_at AS "createdAt", u.display_name AS "actorName"
       FROM audit_events a LEFT JOIN users u ON u.id = a.actor_user_id
       ORDER BY a.created_at DESC LIMIT 100`,
    );
    return res.json({ events: rows });
  } catch (err) {
    return next(err);
  }
});
