import type { Request, RequestHandler, Router } from 'express';
import { z } from 'zod';
import {
  addonSizeSchema,
  addonToppingSchema,
  createAddonCategorySchema,
  createPartyAddonSchema,
  partyTypeCodeSchema,
  replaceVenueAddonsSchema,
  updateAddonCategorySchema,
  updatePartyAddonSchema,
  venueAddonOfferSchema,
  type AddonCategory,
  type PartyAddon,
} from '@arcade/contracts';
import type { Postgres } from '../adapters/postgres';

const categoryColumns = `id, code, name, sort_order AS "sortOrder", active`;
const addonColumns = `id, category_id AS "categoryId", code, name, description, image_url AS "imageUrl",
  pricing_model AS "pricingModel", unit_price_cents AS "unitPriceCents", currency,
  unit_label AS "unitLabel", min_qty AS "minQty", max_qty AS "maxQty",
  cutoff_hours AS "cutoffHours", active`;

export function registerAddonRoutes(
  router: Router,
  db: Postgres,
  staff: RequestHandler,
  isStaff: (req: Request) => boolean,
) {
  router.get('/addon-categories', async (req, res) => {
    const rows = (await db.query<AddonCategory>(
      `SELECT ${categoryColumns} FROM addon_categories ${isStaff(req) ? '' : 'WHERE active'} ORDER BY sort_order, name`,
    )).rows;
    res.json({ success: true, data: rows });
  });

  router.post('/addon-categories', staff, async (req, res) => {
    const input = createAddonCategorySchema.parse(req.body);
    const code = slugCode(input.name);
    if (!code || !partyTypeCodeSchema.safeParse(code).success) {
      return res.status(400).json({ success: false, message: 'Category name needs letters or numbers', code: 'ADDON_CATEGORY_CODE_INVALID' });
    }
    try {
      const created = await db.query<AddonCategory>(
        `INSERT INTO addon_categories(code, name, sort_order, active)
         VALUES($1,$2, COALESCE($3, (SELECT COALESCE(MAX(sort_order), 0) + 1 FROM addon_categories)), $4)
         RETURNING ${categoryColumns}`,
        [code, input.name, input.sortOrder ?? null, input.active ?? true],
      );
      return res.status(201).json({ success: true, data: created.rows[0] });
    } catch (error) {
      if (isUnique(error)) return res.status(409).json({ success: false, message: 'A category with this name already exists', code: 'ADDON_CATEGORY_TAKEN' });
      throw error;
    }
  });

  router.patch('/addon-categories/:id', staff, async (req, res) => {
    const id = z.uuid().safeParse(req.params.id);
    if (!id.success) return res.status(400).json({ success: false, message: 'Category was not found', code: 'ADDON_CATEGORY_NOT_FOUND' });
    const input = updateAddonCategorySchema.parse(req.body);
    const updated = await db.query<AddonCategory>(
      `UPDATE addon_categories SET name=$2, sort_order=$3, active=$4 WHERE id=$1 RETURNING ${categoryColumns}`,
      [id.data, input.name, input.sortOrder, input.active],
    );
    if (!updated.rows[0]) return res.status(404).json({ success: false, message: 'Category was not found', code: 'ADDON_CATEGORY_NOT_FOUND' });
    return res.json({ success: true, data: updated.rows[0] });
  });

  router.delete('/addon-categories/:id', staff, async (req, res) => {
    try {
      const removed = await db.query('DELETE FROM addon_categories WHERE id=$1', [req.params.id]);
      if (!removed.rowCount) return res.status(404).json({ success: false, message: 'Category was not found', code: 'ADDON_CATEGORY_NOT_FOUND' });
      return res.status(204).send();
    } catch (error) {
      if (isForeignKey(error)) return res.status(409).json({ success: false, message: 'Remove the add-ons in this category first', code: 'ADDON_CATEGORY_IN_USE' });
      throw error;
    }
  });

  router.get('/addons', async (req, res) => {
    const rows = (await db.query<PartyAddon>(
      `SELECT ${addonColumns} FROM party_addons ${isStaff(req) ? '' : 'WHERE active'} ORDER BY name`,
    )).rows;
    res.json({ success: true, data: await attachChoices(db, rows, !isStaff(req)) });
  });

  router.post('/addons', staff, async (req, res) => {
    const input = createPartyAddonSchema.parse(req.body);
    const code = slugCode(input.name);
    if (!code || !partyTypeCodeSchema.safeParse(code).success) {
      return res.status(400).json({ success: false, message: 'Add-on name needs letters or numbers', code: 'ADDON_CODE_INVALID' });
    }
    const minQty = input.pricingModel === 'PER_UNIT' ? input.minQty ?? 1 : 1;
    const maxQty = input.pricingModel === 'PER_UNIT' ? input.maxQty ?? minQty : 1;
    try {
      const created = await db.transaction(async (client) => {
        const inserted = await client.query<PartyAddon>(
          `INSERT INTO party_addons(
             category_id, code, name, description, image_url, pricing_model, unit_price_cents,
             unit_label, min_qty, max_qty, cutoff_hours, active
           ) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
           RETURNING ${addonColumns}`,
          [
            input.categoryId, code, input.name, input.description ?? '', input.imageUrl ?? '',
            input.pricingModel, input.unitPriceCents, input.unitLabel ?? '', minQty, maxQty,
            input.cutoffHours ?? 0, input.active ?? true,
          ],
        );
        const row = inserted.rows[0];
        if (!row) return undefined;
        await replaceChoices(client, row.id, input.sizes ?? [], input.toppings ?? []);
        return row;
      });
      if (!created) return res.status(500).json({ success: false, message: 'Add-on could not be saved', code: 'ADDON_NOT_SAVED' });
      const [full] = await attachChoices(db, [created], false);
      return res.status(201).json({ success: true, data: full });
    } catch (error) {
      if (isUnique(error)) return res.status(409).json({ success: false, message: 'An add-on with this name already exists', code: 'ADDON_TAKEN' });
      if (isForeignKey(error)) return res.status(422).json({ success: false, message: 'Choose a category that exists', code: 'ADDON_CATEGORY_NOT_FOUND' });
      throw error;
    }
  });

  router.patch('/addons/:id', staff, async (req, res) => {
    const id = z.uuid().safeParse(req.params.id);
    if (!id.success) return res.status(400).json({ success: false, message: 'Add-on was not found', code: 'ADDON_NOT_FOUND' });
    const input = updatePartyAddonSchema.parse(req.body);
    const minQty = input.pricingModel === 'PER_UNIT' ? input.minQty : 1;
    const maxQty = input.pricingModel === 'PER_UNIT' ? input.maxQty : 1;
    try {
      const updated = await db.transaction(async (client) => {
        const result = await client.query<PartyAddon>(
          `UPDATE party_addons
           SET category_id=$2, name=$3, description=$4, image_url=$5, pricing_model=$6, unit_price_cents=$7,
               unit_label=$8, min_qty=$9, max_qty=$10, cutoff_hours=$11, active=$12
           WHERE id=$1
           RETURNING ${addonColumns}`,
          [
            id.data, input.categoryId, input.name, input.description, input.imageUrl, input.pricingModel,
            input.unitPriceCents, input.unitLabel, minQty, maxQty, input.cutoffHours, input.active,
          ],
        );
        const row = result.rows[0];
        if (!row) return undefined;
        if (input.sizes) await replaceChoices(client, row.id, input.sizes, input.toppings ?? []);
        else if (input.toppings) await replaceToppings(client, row.id, input.toppings);
        return row;
      });
      if (!updated) return res.status(404).json({ success: false, message: 'Add-on was not found', code: 'ADDON_NOT_FOUND' });
      const [full] = await attachChoices(db, [updated], false);
      return res.json({ success: true, data: full });
    } catch (error) {
      if (isForeignKey(error)) return res.status(422).json({ success: false, message: 'Choose a category that exists', code: 'ADDON_CATEGORY_NOT_FOUND' });
      throw error;
    }
  });

  router.delete('/addons/:id', staff, async (req, res) => {
    const removed = await db.query('DELETE FROM party_addons WHERE id=$1', [req.params.id]);
    if (!removed.rowCount) return res.status(404).json({ success: false, message: 'Add-on was not found', code: 'ADDON_NOT_FOUND' });
    return res.status(204).send();
  });

  router.get('/venues/:venueId/addons', async (req, res) => {
    const venueId = z.uuid().safeParse(req.params.venueId);
    if (!venueId.success) return res.status(400).json({ success: false, message: 'Venue was not found', code: 'VENUE_NOT_FOUND' });
    if (req.query.date !== undefined && !z.string().regex(/^\d{4}-\d{2}-\d{2}$/).safeParse(req.query.date).success) {
      return res.status(400).json({ success: false, message: 'Use a date as YYYY-MM-DD', code: 'VALIDATION_ERROR' });
    }
    const rows = (await db.query<{ id: string }>(
      `SELECT a.id, a.category_id AS "categoryId", c.name AS "categoryName", a.code, a.name, a.description,
              a.image_url AS "imageUrl", a.pricing_model AS "pricingModel",
              COALESCE(v.price_cents, a.unit_price_cents) AS "unitPriceCents",
              a.unit_label AS "unitLabel", a.min_qty AS "minQty", a.max_qty AS "maxQty",
              a.cutoff_hours AS "cutoffHours", a.currency, v.stock_qty AS "stockQty",
              (a.active AND v.active AND c.active) AS active
       FROM venue_addons v
       JOIN party_addons a ON a.id = v.addon_id
       JOIN addon_categories c ON c.id = a.category_id
       WHERE v.venue_id=$1
         AND ($2::boolean OR (a.active AND v.active AND c.active))
       ORDER BY c.sort_order, a.name`,
      [venueId.data, isStaff(req)],
    )).rows;
    const withChoices = await attachChoices(db, rows, !isStaff(req), venueId.data);
    res.json({ success: true, data: withChoices.map((row) => venueAddonOfferSchema.parse(row)) });
  });

  router.put('/venues/:venueId/addons', staff, async (req, res) => {
    const venueId = z.uuid().safeParse(req.params.venueId);
    if (!venueId.success) return res.status(400).json({ success: false, message: 'Venue was not found', code: 'VENUE_NOT_FOUND' });
    const input = replaceVenueAddonsSchema.parse(req.body);
    const ids = input.addons.map((item) => item.addonId);
    if (new Set(ids).size !== ids.length) {
      return res.status(400).json({ success: false, message: 'Each add-on can be attached once', code: 'ADDON_DUPLICATE' });
    }
    const toppingKeys = (input.toppings ?? []).map((item) => item.name.trim().toLowerCase());
    if (new Set(toppingKeys).size !== toppingKeys.length) {
      return res.status(400).json({ success: false, message: 'Each topping stock can be set once', code: 'ADDON_DUPLICATE' });
    }
    try {
      await db.transaction(async (client) => {
        await client.query('DELETE FROM venue_addon_size_stock WHERE venue_id=$1', [venueId.data]);
        await client.query('DELETE FROM venue_topping_stock WHERE venue_id=$1', [venueId.data]);
        await client.query('DELETE FROM venue_addons WHERE venue_id=$1', [venueId.data]);
        for (const item of input.addons) {
          await client.query(
            `INSERT INTO venue_addons(venue_id, addon_id, price_cents, stock_qty, active)
             VALUES($1,$2,$3,$4,$5)`,
            [venueId.data, item.addonId, item.priceCents ?? null, item.stockQty ?? null, item.active ?? true],
          );
          for (const size of item.sizes ?? []) {
            if (size.stockQty === null) continue;
            await client.query(
              `INSERT INTO venue_addon_size_stock(venue_id, size_id, stock_qty) VALUES($1,$2,$3)`,
              [venueId.data, size.sizeId, size.stockQty],
            );
          }
        }
        for (const topping of input.toppings ?? []) {
          if (topping.stockQty === null) continue;
          await client.query(
            `INSERT INTO venue_topping_stock(venue_id, topping_key, stock_qty) VALUES($1,$2,$3)`,
            [venueId.data, topping.name.trim().toLowerCase(), topping.stockQty],
          );
        }
      });
    } catch (error) {
      if (isForeignKey(error)) return res.status(422).json({ success: false, message: 'Choose add-ons and sizes that exist', code: 'ADDON_NOT_FOUND' });
      throw error;
    }
    return res.json({ success: true, data: { venueId: venueId.data, count: input.addons.length } });
  });
}

type Sql = { query: (text: string, values?: readonly unknown[]) => Promise<{ rows: Array<Record<string, unknown>> }> };
type SizeInput = { name: string; priceCents: number; sortOrder?: number };
type ToppingInput = { name: string; priceCents: number; maxQty?: number; sortOrder?: number };

async function attachChoices<T extends { id: string }>(db: Postgres, rows: T[], activeOnly: boolean, venueId?: string) {
  if (rows.length === 0) return rows.map((row) => ({ ...row, sizes: [], toppings: [] }));
  const ids = rows.map((row) => row.id);
  const active = activeOnly ? 'AND active' : '';
  const sizes = (await db.query(
    `SELECT id, addon_id AS "addonId", name, price_cents AS "priceCents", sort_order AS "sortOrder", active
     FROM party_addon_sizes WHERE addon_id = ANY($1::uuid[]) ${active} ORDER BY sort_order, name`,
    [ids],
  )).rows;
  const toppings = (await db.query(
    `SELECT id, addon_id AS "addonId", name, price_cents AS "priceCents", max_qty AS "maxQty", sort_order AS "sortOrder", active
     FROM party_addon_toppings WHERE addon_id = ANY($1::uuid[]) ${active} ORDER BY sort_order, name`,
    [ids],
  )).rows;
  const sizeStock = new Map<string, number>();
  const toppingStock = new Map<string, number>();
  if (venueId) {
    for (const row of (await db.query(
      'SELECT size_id AS "sizeId", stock_qty AS "stockQty" FROM venue_addon_size_stock WHERE venue_id=$1',
      [venueId],
    )).rows) {
      sizeStock.set(String(row.sizeId), Number(row.stockQty));
    }
    for (const row of (await db.query(
      'SELECT topping_key AS "toppingKey", stock_qty AS "stockQty" FROM venue_topping_stock WHERE venue_id=$1',
      [venueId],
    )).rows) {
      toppingStock.set(String(row.toppingKey), Number(row.stockQty));
    }
  }
  return rows.map((row) => ({
    ...row,
    sizes: sizes.filter((item) => item.addonId === row.id).map((item) => {
      const parsed = addonSizeSchema.parse(item);
      return { ...parsed, stockQty: sizeStock.get(parsed.id) ?? null };
    }),
    toppings: toppings.filter((item) => item.addonId === row.id).map((item) => {
      const parsed = addonToppingSchema.parse(item);
      return { ...parsed, stockQty: toppingStock.get(parsed.name.trim().toLowerCase()) ?? null };
    }),
  }));
}

async function replaceChoices(sql: Sql, addonId: string, sizes: SizeInput[], toppings: ToppingInput[]) {
  await replaceSizes(sql, addonId, sizes);
  await replaceToppings(sql, addonId, toppings);
}

async function replaceSizes(sql: Sql, addonId: string, sizes: SizeInput[]) {
  const keep: string[] = [];
  const existing = await sql.query('SELECT id, lower(name) AS name FROM party_addon_sizes WHERE addon_id=$1', [addonId]);
  const byName = new Map(existing.rows.map((row) => [String(row.name), String(row.id)]));
  for (const [index, size] of sizes.entries()) {
    const key = size.name.trim().toLowerCase();
    const current = byName.get(key);
    if (current) {
      keep.push(current);
      await sql.query(
        'UPDATE party_addon_sizes SET name=$2, price_cents=$3, sort_order=$4, active=true WHERE id=$1',
        [current, size.name.trim(), size.priceCents, size.sortOrder ?? index],
      );
    } else {
      const inserted = await sql.query(
        `INSERT INTO party_addon_sizes(addon_id, name, price_cents, sort_order, active)
         VALUES($1,$2,$3,$4,true) RETURNING id`,
        [addonId, size.name.trim(), size.priceCents, size.sortOrder ?? index],
      );
      const id = inserted.rows[0] ? String(inserted.rows[0].id) : '';
      if (id) keep.push(id);
    }
  }
  if (keep.length === 0) {
    await sql.query('DELETE FROM party_addon_sizes WHERE addon_id=$1', [addonId]);
    return;
  }
  await sql.query(
    'DELETE FROM party_addon_sizes WHERE addon_id=$1 AND NOT (id = ANY($2::uuid[]))',
    [addonId, keep],
  );
}

async function replaceToppings(sql: Sql, addonId: string, toppings: ToppingInput[]) {
  const keep: string[] = [];
  const existing = await sql.query('SELECT id, lower(name) AS name FROM party_addon_toppings WHERE addon_id=$1', [addonId]);
  const byName = new Map(existing.rows.map((row) => [String(row.name), String(row.id)]));
  for (const [index, topping] of toppings.entries()) {
    const key = topping.name.trim().toLowerCase();
    const current = byName.get(key);
    const maxQty = topping.maxQty ?? 5;
    if (current) {
      keep.push(current);
      await sql.query(
        'UPDATE party_addon_toppings SET name=$2, price_cents=$3, max_qty=$4, sort_order=$5, active=true WHERE id=$1',
        [current, topping.name.trim(), topping.priceCents, maxQty, topping.sortOrder ?? index],
      );
    } else {
      const inserted = await sql.query(
        `INSERT INTO party_addon_toppings(addon_id, name, price_cents, max_qty, sort_order, active)
         VALUES($1,$2,$3,$4,$5,true) RETURNING id`,
        [addonId, topping.name.trim(), topping.priceCents, maxQty, topping.sortOrder ?? index],
      );
      const id = inserted.rows[0] ? String(inserted.rows[0].id) : '';
      if (id) keep.push(id);
    }
  }
  if (keep.length === 0) {
    await sql.query('DELETE FROM party_addon_toppings WHERE addon_id=$1', [addonId]);
    return;
  }
  await sql.query(
    'DELETE FROM party_addon_toppings WHERE addon_id=$1 AND NOT (id = ANY($2::uuid[]))',
    [addonId, keep],
  );
}

function slugCode(name: string) {
  return name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80);
}

function isUnique(error: unknown) {
  return Boolean(error && typeof error === 'object' && 'code' in error && error.code === '23505');
}

function isForeignKey(error: unknown) {
  return Boolean(error && typeof error === 'object' && 'code' in error && error.code === '23503');
}
