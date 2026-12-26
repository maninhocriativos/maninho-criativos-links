import { requireAuth } from './_auth.js';
import { errorResponse, HttpError, integer, json, readJson, text } from '../_utils.js';

function moneyCents(value, { required = false } = {}) {
  if (value === '' || value === null || value === undefined) {
    if (required) throw new HttpError(400, 'Valor obrigatório ausente');
    return 0;
  }
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0 || number > 100_000_000) throw new HttpError(400, 'Valor monetário inválido');
  return Math.round(number);
}

function quantity(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0 || number > 1_000_000) throw new HttpError(400, 'Quantidade de material inválida');
  return Math.round(number * 1000) / 1000;
}

function parseMaterials(value) {
  if (!Array.isArray(value) || value.length < 1 || value.length > 100) {
    throw new HttpError(400, 'Adicione pelo menos um material');
  }
  return value.map((item, index) => {
    const name = text(item?.name, { required: true, max: 160 });
    const itemQuantity = quantity(item?.quantity);
    const unitCostCents = moneyCents(item?.unit_cost_cents);
    return {
      name,
      quantity: itemQuantity,
      unit_cost_cents: unitCostCents,
      total_cost_cents: Math.round(itemQuantity * unitCostCents),
      order_index: index,
    };
  });
}

function parseProduct(body) {
  const name = text(body.name, { required: true, max: 160 });
  const notes = text(body.notes, { max: 240 });
  const materials = parseMaterials(body.materials);
  const otherCostCents = moneyCents(body.other_cost_cents);
  const totalCostCents = materials.reduce((sum, item) => sum + item.total_cost_cents, 0) + otherCostCents;
  const salePriceCents = moneyCents(body.sale_price_cents, { required: true });
  if (salePriceCents <= 0) throw new HttpError(400, 'Informe um preço de venda maior que zero');
  return { name, notes, materials, other_cost_cents: otherCostCents, total_cost_cents: totalCostCents, sale_price_cents: salePriceCents };
}

function materialStatements(env, productId, materials) {
  return materials.map(material => env.DB.prepare(
    `INSERT INTO stationery_product_materials
      (product_id,name,quantity,unit_cost_cents,total_cost_cents,order_index)
     VALUES (?,?,?,?,?,?)`
  ).bind(productId, material.name, material.quantity, material.unit_cost_cents, material.total_cost_cents, material.order_index));
}

function serializeProducts(products, materials) {
  const materialsByProduct = new Map();
  for (const material of materials) {
    const list = materialsByProduct.get(material.product_id) || [];
    list.push({
      id: material.id,
      name: material.name,
      quantity: material.quantity,
      unit_cost_cents: material.unit_cost_cents,
      total_cost_cents: material.total_cost_cents,
    });
    materialsByProduct.set(material.product_id, list);
  }
  return products.map(product => ({
    ...product,
    materials: materialsByProduct.get(product.id) || [],
    profit_cents: product.sale_price_cents - product.total_cost_cents,
    margin_percent: product.sale_price_cents ? ((product.sale_price_cents - product.total_cost_cents) / product.sale_price_cents) * 100 : 0,
  }));
}

export async function onRequestGet({ request, env }) {
  const denied = await requireAuth(request, env); if (denied) return denied;
  try {
    const [productRows, materialRows] = await Promise.all([
      env.DB.prepare(`SELECT id,name,notes,other_cost_cents,total_cost_cents,sale_price_cents,created_at,updated_at FROM stationery_products WHERE is_active=1 ORDER BY name COLLATE NOCASE, id`).all(),
      env.DB.prepare(`SELECT id,product_id,name,quantity,unit_cost_cents,total_cost_cents FROM stationery_product_materials ORDER BY product_id,order_index,id`).all(),
    ]);
    return json({ products: serializeProducts(productRows.results || [], materialRows.results || []) });
  } catch (error) { return errorResponse(error); }
}

export async function onRequestPost({ request, env }) {
  try {
    const denied = await requireAuth(request, env); if (denied) return denied;
    const product = parseProduct(await readJson(request, 32_768));
    const created = await env.DB.prepare(
      `INSERT INTO stationery_products (name,notes,other_cost_cents,total_cost_cents,sale_price_cents) VALUES (?,?,?,?,?) RETURNING id`
    ).bind(product.name, product.notes, product.other_cost_cents, product.total_cost_cents, product.sale_price_cents).first();
    await env.DB.batch(materialStatements(env, created.id, product.materials));
    return json({ id: created.id }, 201);
  } catch (error) { return errorResponse(error); }
}

export async function onRequestPut({ request, env }) {
  try {
    const denied = await requireAuth(request, env); if (denied) return denied;
    const body = await readJson(request, 32_768);
    const id = integer(body.id, { min: 1 });
    const product = parseProduct(body);
    const updated = await env.DB.prepare(
      `UPDATE stationery_products SET name=?,notes=?,other_cost_cents=?,total_cost_cents=?,sale_price_cents=?,updated_at=datetime('now') WHERE id=? AND is_active=1`
    ).bind(product.name, product.notes, product.other_cost_cents, product.total_cost_cents, product.sale_price_cents, id).run();
    if (!updated.meta.changes) throw new HttpError(404, 'Produto não encontrado');
    await env.DB.batch([
      env.DB.prepare(`DELETE FROM stationery_product_materials WHERE product_id=?`).bind(id),
      ...materialStatements(env, id, product.materials),
    ]);
    return json({ ok: true });
  } catch (error) { return errorResponse(error); }
}

export async function onRequestDelete({ request, env }) {
  try {
    const denied = await requireAuth(request, env); if (denied) return denied;
    const id = integer(new URL(request.url).searchParams.get('id'), { min: 1 });
    const result = await env.DB.prepare(`UPDATE stationery_products SET is_active=0,updated_at=datetime('now') WHERE id=? AND is_active=1`).bind(id).run();
    if (!result.meta.changes) throw new HttpError(404, 'Produto não encontrado');
    return json({ ok: true });
  } catch (error) { return errorResponse(error); }
}
