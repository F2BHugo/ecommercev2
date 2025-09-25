const Airtable = require("airtable");

const base = new Airtable({ apiKey: process.env.AIRTABLE_API_KEY })
  .base(process.env.AIRTABLE_BASE_ID);

const PRODUCTS_TABLE = process.env.AIRTABLE_TABLE_PRODUCTS || "Products";
const CUSTOMERS_TABLE = process.env.AIRTABLE_TABLE_CUSTOMERS || "Customers";
const ORDERS_TABLE = process.env.AIRTABLE_TABLE_ORDERS || "Orders";
const ORDER_ITEMS_TABLE = process.env.AIRTABLE_TABLE_ORDER_ITEMS || "OrderItems";

/* ===================== HELPERS ===================== */
// Convertit une valeur Airtable (€ ou centimes) en CENTIMES (int)
function moneyToCents(val) {
  if (val == null) return 0;
  if (typeof val === "number") {
    return val > 1000 ? Math.round(val) : Math.round(val * 100);
  }
  if (typeof val === "string") {
    const n = parseFloat(val.replace(/\s|€/g, "").replace(",", "."));
    return isNaN(n) ? 0 : Math.round(n * 100);
  }
  return 0;
}

/* ===================== PRODUITS ===================== */
async function listProducts({ limit } = {}) {
  const records = await base(PRODUCTS_TABLE)
    .select(limit ? { maxRecords: limit } : {})
    .all();
  return records.map(r => ({
    id: r.id,
    name: r.get("Name"),
    price: moneyToCents(r.get("Prices") ?? r.get("Price")), // ✅ champ Prices ou Price
    stock: r.get("Stock") || 0,
    imageUrl: r.get("Image")?.[0]?.url || null
  }));
}

async function getProductById(id) {
  const record = await base(PRODUCTS_TABLE).find(id);
  if (!record) return null;
  return {
    id: record.id,
    name: record.get("Name"),
    price: moneyToCents(record.get("Prices") ?? record.get("Price")),
    stock: record.get("Stock") || 0,
    imageUrl: record.get("Image")?.[0]?.url || null
  };
}

async function getProductsByIds(ids) {
  if (!ids || ids.length === 0) return [];
  const records = await base(PRODUCTS_TABLE).select({
    filterByFormula: `OR(${ids.map(id => `RECORD_ID()='${id}'`).join(",")})`
  }).all();
  return records.map(r => ({
    id: r.id,
    name: r.get("Name"),
    price: moneyToCents(r.get("Prices") ?? r.get("Price")),
    stock: r.get("Stock") || 0,
    imageUrl: r.get("Image")?.[0]?.url || null
  }));
}

/* ===================== CLIENTS ===================== */
async function ensureCustomerByEmail(email, name) {
  const found = await base(CUSTOMERS_TABLE)
    .select({ filterByFormula: `{Email} = "${email}"`, maxRecords: 1 })
    .all();
  if (found.length > 0) return found[0].id;

  const created = await base(CUSTOMERS_TABLE).create([
    { fields: { Email: email, Name: name } }
  ]);
  return created[0].id;
}

/* ===================== COMMANDES ===================== */
async function createOrderWithItems({
  customerId,
  items,
  total,
  email,
  shipping,
  address, city, postalCode,
  shippingMethod, shippingFee
}) {
  const orderCode = "ORD-" + Math.floor(Math.random() * 1_000_000);

  const shippingAddress =
    (shipping && shipping.address) ||
    [address, postalCode, city].filter(Boolean).join(", ");

  const shipMethod = (shipping && shipping.method) ?? shippingMethod ?? null;
  const shipFee = (shipping && shipping.fee) ?? shippingFee ?? 0;

  const fields = {
    Customer: [customerId],
    Total: total,
    Status: "Pending",
    Date: new Date().toISOString().split("T")[0],
    OrderCode: orderCode,
    ShippingAddress: shippingAddress || null,
    ShippingMethod: shipMethod || null,
    ShippingFee: shipFee
  };

  let orderId;
  try {
    const withEmail = await base(ORDERS_TABLE).create([{ fields: { ...fields, Email: email } }]);
    orderId = withEmail[0].id;
  } catch (e) {
    if (e?.statusCode === 422 && String(e.message || "").includes("Unknown field name: 'Email'")) {
      const withoutEmail = await base(ORDERS_TABLE).create([{ fields }]);
      orderId = withoutEmail[0].id;
    } else {
      throw e;
    }
  }

  // 🔹 Crée les lignes OrderItems
  await Promise.all(items.map(item =>
    base(ORDER_ITEMS_TABLE).create([{
      fields: {
        Order: [orderId],
        Product: [item.productId],
        Quantity: item.quantity,
        Prices: item.price // ✅ champ exact Airtable
      }
    }])
  ));

  return { orderCode };
}

async function getOrdersByEmail(email) {
  try {
    const byEmail = await base(ORDERS_TABLE).select({
      filterByFormula: `{Email} = "${email}"`,
      sort: [{ field: "Date", direction: "desc" }]
    }).all();

    return byEmail.map(r => ({
      id: r.id,
      orderCode: r.get("OrderCode"),
      total: r.get("Total"),
      date: r.get("Date"),
      status: r.get("Status"),
      shippingAddress: r.get("ShippingAddress"),
      shippingMethod: r.get("ShippingMethod"),
      shippingFee: r.get("ShippingFee")
    }));
  } catch (e) {
    const customers = await base(CUSTOMERS_TABLE).select({
      filterByFormula: `{Email} = "${email}"`,
      maxRecords: 1
    }).all();
    if (customers.length === 0) return [];

    const customerId = customers[0].id;
    const byLink = await base(ORDERS_TABLE).select({
      filterByFormula: `FIND("${customerId}", ARRAYJOIN(Customer))`,
      sort: [{ field: "Date", direction: "desc" }]
    }).all();

    return byLink.map(r => ({
      id: r.id,
      orderCode: r.get("OrderCode"),
      total: r.get("Total"),
      date: r.get("Date"),
      status: r.get("Status"),
      shippingAddress: r.get("ShippingAddress"),
      shippingMethod: r.get("ShippingMethod"),
      shippingFee: r.get("ShippingFee")
    }));
  }
}

/* ===================== STOCK ===================== */
async function updateStock(productId, newStock) {
  try {
    await base(PRODUCTS_TABLE).update([
      { id: productId, fields: { Stock: newStock } }
    ]);
    return true;
  } catch (err) {
    console.error("Erreur Airtable (updateStock):", err);
    throw err;
  }
}

module.exports = {
  listProducts,
  getProductById,
  getProductsByIds,
  ensureCustomerByEmail,
  createOrderWithItems,
  getOrdersByEmail,
  updateStock
};
