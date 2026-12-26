import 'dotenv/config';
import argon2 from 'argon2';
import { pool } from './db.js';

const ownerEmail = (process.env.OWNER_EMAIL || 'owner@foodcard.local').toLowerCase().trim();
const ownerName = process.env.OWNER_NAME || 'Food Card Owner';
const ownerPassword = process.env.OWNER_PASSWORD || 'ChangeMe-FoodCard-Owner-2026!';

const categories = ['Burgers & Rolls', 'Pizza & Fast Food', 'Meals & Combos', 'Beverages'];
const products = [
  ['Burgers & Rolls', 'Crispy Veg Burger', 'Spiced potato patty, fresh lettuce & house mayo.', 12000],
  ['Burgers & Rolls', 'Paneer Tikka Roll', 'Char-grilled paneer wrapped in warm paratha.', 16000],
  ['Pizza & Fast Food', 'Margherita Cheese Pizza', 'Classic tomato basil sauce & mozzarella.', 24900],
  ['Pizza & Fast Food', 'Loaded Peri-Peri Fries', 'Crispy fries tossed in tangy peri-peri spice.', 11000],
  ['Meals & Combos', 'Deluxe North Indian Thali', 'Dal makhani, shahi paneer, 2 naan & jeera rice.', 28000],
  ['Beverages', 'Cold Coffee with Ice Cream', 'Rich espresso blend topped with vanilla scoop.', 9900],
] as const;

try {
  const hash = await argon2.hash(ownerPassword, { type: argon2.argon2id });
  await pool.query(
    `INSERT INTO users (email, display_name, password_hash, role, is_enabled)
     VALUES ($1, $2, $3, 'owner', true)
     ON CONFLICT (email) DO UPDATE SET display_name = EXCLUDED.display_name`,
    [ownerEmail, ownerName, hash],
  );
  console.log(`Seeded Food Card owner: ${ownerEmail}`);

  const demoEmail = (process.env.DEMO_EMAIL || 'demo@foodcard.local').toLowerCase().trim();
  const demoPassword = process.env.DEMO_PASSWORD || 'DemoFood#2026!';
  const demoHash = await argon2.hash(demoPassword, { type: argon2.argon2id });
  await pool.query(
    `INSERT INTO users (email, display_name, password_hash, role, is_enabled)
     VALUES ($1, 'Demo Staff', $2, 'staff', true)
     ON CONFLICT (email) DO NOTHING`,
    [demoEmail, demoHash],
  );
  console.log(`Seeded Food Card demo staff: ${demoEmail}`);

  const catIds = new Map<string, string>();
  for (let i = 0; i < categories.length; i++) {
    const r = await pool.query<{ id: string }>(
      `INSERT INTO food_categories (name, sort_order) VALUES ($1, $2)
       ON CONFLICT (name) DO UPDATE SET sort_order = EXCLUDED.sort_order
       RETURNING id`,
      [categories[i], i + 1],
    );
    catIds.set(categories[i], r.rows[0].id);
  }

  const existingCount = await pool.query<{ cnt: string }>('SELECT count(*)::text AS cnt FROM food_products');
  if (Number(existingCount.rows[0].cnt) === 0) {
    for (const [cat, name, desc, price] of products) {
      await pool.query(
        `INSERT INTO food_products (category_id, name, description, price_paise)
         VALUES ($1, $2, $3, $4)`,
        [catIds.get(cat) ?? null, name, desc, price],
      );
    }
    console.log('Seeded sample Food Card menu items.');
  }
} catch (err) {
  console.error('Food Card seed failed:', err);
  process.exitCode = 1;
} finally {
  await pool.end();
}
