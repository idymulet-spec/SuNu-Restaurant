import "dotenv/config";
import express from "express";
import Database from "better-sqlite3";
import QRCode from "qrcode";
import {
  createHash,
  randomBytes,
  randomUUID,
  scrypt as scryptCallback,
  timingSafeEqual
} from "node:crypto";
import { promisify } from "node:util";
import { mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const scrypt = promisify(scryptCallback);
const app = express();
const port = Number(process.env.PORT || 3000);
const production = process.env.NODE_ENV === "production";
const root = path.dirname(fileURLToPath(import.meta.url));
const dataDirectory = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(root, "data");
await mkdir(dataDirectory, { recursive: true });
const database = new Database(path.join(dataDirectory, "restaurant.sqlite"));
const sessions = new Map();
const loginAttempts = new Map();
const adminSignupAttempts = new Map();
const staffSignupAttempts = new Map();
const googleAuthAttempts = new Map();
const orderAttempts = new Map();
const trackingAttempts = new Map();
const qrAttempts = new Map();
const paymentAttempts = new Map();

const CINETPAY_API_KEY = process.env.CINETPAY_API_KEY;
const CINETPAY_SITE_ID = process.env.CINETPAY_SITE_ID;
const SITE_URL = process.env.SITE_URL;
const SERVER_URL = process.env.SERVER_URL;

const cleanupTimer = setInterval(() => {
  const now = Date.now();
  for (const [token, session] of sessions) {
    if (session.expiresAt <= now) sessions.delete(token);
  }
  for (const attempts of [loginAttempts, adminSignupAttempts, staffSignupAttempts, googleAuthAttempts, orderAttempts, trackingAttempts, qrAttempts, paymentAttempts]) {
    for (const [address, entry] of attempts) {
      if (entry.resetAt <= now) attempts.delete(address);
    }
  }
}, 15 * 60 * 1000);
cleanupTimer.unref();

const roleDefinitions = [
  ["ADMIN_EMAIL", "ADMIN_PASSWORD", "admin"],
  ["KITCHEN_EMAIL", "KITCHEN_PASSWORD", "kitchen"],
  ["SERVICE_EMAIL", "SERVICE_PASSWORD", "service"]
];
const categories = new Set(["Nos plats", "Entrées", "Accompagnements", "Boissons", "Desserts"]);
const validStatuses = new Set(["nouvelle", "preparation", "prete", "servie"]);
const validPaymentMethods = new Set(["cash", "om", "wave", "card"]);
const validPaymentStatuses = new Set(["pending", "paid", "failed"]);
const transitions = {
  admin: { nouvelle: "preparation", preparation: "prete", prete: "servie" },
  kitchen: { nouvelle: "preparation", preparation: "prete" },
  service: { prete: "servie" }
};

const seedDishes = [
  ["d1", "Poulet braisé du chef", "Nos plats", "Poulet mariné, braisé à la flamme, avec sa sauce maison.", 4500, "🍗", 1, 1],
  ["d2", "Poisson façon capitaine", "Nos plats", "Poisson frais grillé, alloco doré et petite sauce relevée.", 5500, "🐟", 1, 0],
  ["d3", "Attiéké poisson", "Nos plats", "Attiéké léger, poisson croustillant, oignons et tomate.", 4000, "🍛", 1, 1],
  ["d4", "Riz sauce graine", "Nos plats", "Une recette généreuse, mijotée doucement comme à la maison.", 3500, "🍲", 1, 0],
  ["d5", "Alloco gourmand", "Accompagnements", "Bananes plantain bien mûres, frites et fondantes.", 1500, "🍌", 1, 0],
  ["d6", "Frites maison", "Accompagnements", "Pommes de terre dorées, préparées à la commande.", 1200, "🍟", 1, 0],
  ["d7", "Jus de bissap", "Boissons", "Infusion d’hibiscus fraîche, douce et désaltérante.", 1000, "🥤", 1, 1],
  ["d8", "Jus de gingembre", "Boissons", "Du gingembre frais, une pointe de citron, bien frais.", 1000, "🧃", 1, 0],
  ["d9", "Salade fraîcheur", "Entrées", "Crudités croquantes, avocat et vinaigrette maison.", 1800, "🥗", 1, 0],
  ["d10", "Pastels maison", "Entrées", "Petits chaussons dorés, garnis de poisson assaisonné.", 2000, "🥟", 1, 0]
];

database.pragma("journal_mode = WAL");
database.pragma("foreign_keys = ON");
database.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    email TEXT NOT NULL UNIQUE,
    password_salt TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('admin', 'kitchen', 'service')),
    active INTEGER NOT NULL CHECK (active IN (0, 1)) DEFAULT 1
  );
  CREATE TABLE IF NOT EXISTS persistent_logins (
    token_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS pending_staff_signups (
    id TEXT PRIMARY KEY,
    email TEXT NOT NULL UNIQUE,
    password_salt TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS dishes (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    category TEXT NOT NULL,
    description TEXT NOT NULL,
    price INTEGER NOT NULL CHECK (price > 0),
    emoji TEXT NOT NULL,
    available INTEGER NOT NULL CHECK (available IN (0, 1)),
    popular INTEGER NOT NULL CHECK (popular IN (0, 1))
  );
  CREATE TABLE IF NOT EXISTS restaurant_tables (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    available INTEGER NOT NULL CHECK (available IN (0, 1)) DEFAULT 1,
    status TEXT NOT NULL CHECK (status IN ('available', 'occupied')) DEFAULT 'available'
  );
  CREATE TABLE IF NOT EXISTS metadata (key TEXT PRIMARY KEY, value INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS orders (
    id TEXT PRIMARY KEY,
    number TEXT NOT NULL UNIQUE,
    table_id TEXT NOT NULL REFERENCES restaurant_tables(id),
    table_name TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('nouvelle', 'preparation', 'prete', 'servie')),
    total INTEGER NOT NULL CHECK (total >= 0),
    note TEXT NOT NULL DEFAULT '',
    payment_method TEXT NOT NULL DEFAULT 'cash',
    payment_status TEXT NOT NULL DEFAULT 'pending',
    first_name TEXT NOT NULL DEFAULT '',
    last_name TEXT NOT NULL DEFAULT '',
    email TEXT NOT NULL DEFAULT '',
    phone TEXT NOT NULL DEFAULT ''
  );
  CREATE TABLE IF NOT EXISTS order_tracking_tokens (
    order_id TEXT PRIMARY KEY REFERENCES orders(id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL UNIQUE
  );
  CREATE TABLE IF NOT EXISTS order_items (
    order_id TEXT NOT NULL REFERENCES orders(id),
    dish_id TEXT NOT NULL,
    name TEXT NOT NULL,
    emoji TEXT NOT NULL,
    quantity INTEGER NOT NULL CHECK (quantity BETWEEN 1 AND 20),
    unit_price INTEGER NOT NULL CHECK (unit_price > 0),
    PRIMARY KEY (order_id, dish_id)
  );
  CREATE TABLE IF NOT EXISTS order_status_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    order_id TEXT NOT NULL REFERENCES orders(id),
    status TEXT NOT NULL,
    changed_at INTEGER NOT NULL,
    user_id TEXT,
    role TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS contact_submissions (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    surname TEXT NOT NULL,
    email TEXT NOT NULL,
    phone TEXT NOT NULL,
    text TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
`);

const userColumns = database.prepare("PRAGMA table_info(users)").all();
if (!userColumns.some(c => c.name === 'active')) {
  database.exec("ALTER TABLE users ADD COLUMN active INTEGER NOT NULL DEFAULT 1");
}

const tableColumns = database.prepare("PRAGMA table_info(restaurant_tables)").all();
if (!tableColumns.some(c => c.name === 'available')) {
  database.exec("ALTER TABLE restaurant_tables ADD COLUMN available INTEGER NOT NULL DEFAULT 1");
}
if (!tableColumns.some(c => c.name === 'status')) {
  database.exec("ALTER TABLE restaurant_tables ADD COLUMN status TEXT NOT NULL DEFAULT 'available'");
}

const orderColumns = database.prepare("PRAGMA table_info(orders)").all();
if (!orderColumns.some(c => c.name === 'payment_method')) {
  database.exec("ALTER TABLE orders ADD COLUMN payment_method TEXT NOT NULL DEFAULT 'cash'");
}
if (!orderColumns.some(c => c.name === 'payment_status')) {
  database.exec("ALTER TABLE orders ADD COLUMN payment_status TEXT NOT NULL DEFAULT 'pending'");
}
if (!orderColumns.some(c => c.name === 'first_name')) {
  database.exec("ALTER TABLE orders ADD COLUMN first_name TEXT NOT NULL DEFAULT ''");
}
if (!orderColumns.some(c => c.name === 'last_name')) {
  database.exec("ALTER TABLE orders ADD COLUMN last_name TEXT NOT NULL DEFAULT ''");
}
if (!orderColumns.some(c => c.name === 'email')) {
  database.exec("ALTER TABLE orders ADD COLUMN email TEXT NOT NULL DEFAULT ''");
}
if (!orderColumns.some(c => c.name === 'phone')) {
  database.exec("ALTER TABLE orders ADD COLUMN phone TEXT NOT NULL DEFAULT ''");
}

database.exec("CREATE UNIQUE INDEX IF NOT EXISTS users_single_admin ON users (role) WHERE role = 'admin'");

if (database.prepare("SELECT COUNT(*) AS count FROM dishes").get().count === 0) {
  const insertDish = database.prepare("INSERT INTO dishes VALUES (?, ?, ?, ?, ?, ?, ?, ?)");
  const seed = database.transaction(() => {
    for (const dish of seedDishes) insertDish.run(...dish);
    database.prepare("INSERT OR IGNORE INTO metadata VALUES ('next_order', 1)").run();
  });
  seed();
}

const ensureRestaurantTables = database.transaction(() => {
  const saveTable = database.prepare(`
    INSERT INTO restaurant_tables (id, name, available, status) VALUES (?, ?, 1, 'available')
    ON CONFLICT(id) DO UPDATE SET name = excluded.name, available = 1, status = COALESCE(status, 'available')
  `);
  const updateOrderTableNames = database.prepare("UPDATE orders SET table_name = ? WHERE table_id = ?");
  for (let number = 1; number <= 100; number += 1) {
    const id = `T${String(number).padStart(2, '0')}`;
    const name = `Table ${number}`;
    saveTable.run(id, name);
    updateOrderTableNames.run(name, id);
  }
});
ensureRestaurantTables();

async function configureUsers() {
  const adminEmailConfigured = Boolean(process.env.ADMIN_EMAIL);
  const adminPasswordConfigured = Boolean(process.env.ADMIN_PASSWORD);
  if (adminEmailConfigured !== adminPasswordConfigured) {
    throw new Error("Configurez ADMIN_EMAIL et ADMIN_PASSWORD ensemble.");
  }
  const configured = roleDefinitions.slice(1).filter(([emailKey, passwordKey]) => process.env[emailKey] || process.env[passwordKey]);
  const existingAdmin = database.prepare("SELECT email FROM users WHERE role = 'admin'").get();
  if (!existingAdmin && !adminEmailConfigured) {
    throw new Error("Aucun administrateur n’existe. Configurez ADMIN_EMAIL et ADMIN_PASSWORD dans l’environnement privé du serveur.");
  }
  if (existingAdmin && adminEmailConfigured && existingAdmin.email !== String(process.env.ADMIN_EMAIL).trim().toLowerCase()) {
    throw new Error("ADMIN_EMAIL ne correspond pas au compte administrateur déjà enregistré.");
  }
  if (!existingAdmin) {
    const email = String(process.env.ADMIN_EMAIL || "").trim().toLowerCase();
    const password = String(process.env.ADMIN_PASSWORD || "");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || password.length < 5 || password.length > 128) {
      throw new Error("ADMIN_EMAIL doit être une adresse valide et ADMIN_PASSWORD un mot de passe de 5 à 128 caractères.");
    }
    if (configured.some(([emailKey]) => String(process.env[emailKey] || "").trim().toLowerCase() === email)) {
      throw new Error("ADMIN_EMAIL ne peut pas être utilisé aussi par un compte cuisine ou service.");
    }
  }
  for (const [emailKey, passwordKey, role] of configured) {
    const email = String(process.env[emailKey] || "").trim().toLowerCase();
    const password = String(process.env[passwordKey] || "");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || password.length < 5 || password.length > 128) {
      throw new Error(`${emailKey} doit être une adresse valide et ${passwordKey} un mot de passe de 5 à 128 caractères.`);
    }
    const existing = database.prepare("SELECT role FROM users WHERE email = ?").get(email);
    if (existing) {
      if (existing.role !== role) {
        throw new Error(`${emailKey} est déjà utilisé par un compte avec un autre rôle.`);
      }
      continue;
    }
    const salt = randomBytes(16);
    const hash = await scrypt(password, salt, 64);
    database.prepare(`
      INSERT INTO users (id, email, password_salt, password_hash, role)
      VALUES (?, ?, ?, ?, ?)
    `).run(randomUUID(), email, salt.toString("hex"), Buffer.from(hash).toString("hex"), role);
  }
}

app.disable("x-powered-by");
if (production) app.set("trust proxy", 1);
app.use(express.json({ limit: "16kb", strict: true }));
app.use((req, res, next) => {
  res.set({
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "X-Frame-Options": "DENY",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
    "Cache-Control": "no-store"
  });
  if (production) res.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  next();
});

function sessionCookieOptions(maxAge, clear = false) {
  return {
    httpOnly: true,
    secure: production,
    sameSite: "strict",
    path: "/",
    ...(clear ? {} : { maxAge })
  };
}

function getSession(req, res, create = false, maxAge = 8 * 60 * 60 * 1000) {
  const token = (req.headers.cookie || "").split(";").map(part => part.trim()).find(part => part.startsWith("bg_session="))?.slice("bg_session=".length);
  let session = token ? sessions.get(token) : null;

  if (session && session.expiresAt <= Date.now()) {
    sessions.delete(token);
    session = null;
  }

  if (!session && token) {
    const tokenHash = createHash("sha256").update(token).digest("hex");
    const persistent = database.prepare("SELECT user_id, expires_at FROM persistent_logins WHERE token_hash = ?").get(tokenHash);
    if (persistent && persistent.expires_at > Date.now()) {
      session = {
        userId: persistent.user_id,
        csrf: randomBytes(32).toString("base64url"),
        expiresAt: persistent.expires_at
      };
      sessions.set(token, session);
    } else if (persistent) {
      database.prepare("DELETE FROM persistent_logins WHERE token_hash = ?").run(tokenHash);
    }
  }

  if (!session && create) {
    const newToken = randomBytes(32).toString("base64url");
    session = { csrf: randomBytes(32).toString("base64url"), expiresAt: Date.now() + maxAge };
    sessions.set(newToken, session);
    res.cookie("bg_session", newToken, sessionCookieOptions(maxAge));
  }

  if (session?.userId) {
    session.user = database.prepare("SELECT id, email, role, first_name, last_name, phone FROM users WHERE id = ?").get(session.userId);
  }
  return session;
}

function requireCsrf(req, res, next) {
  const origin = req.get("origin");
  const expectedOrigin = process.env.APP_ORIGIN || `${req.protocol}://${req.get("host")}`;
  if (!origin || origin !== expectedOrigin) return res.status(403).json({ error: "Origine de requête refusée." });
  const session = getSession(req, res);
  if (!session || !req.get("x-csrf-token") || req.get("x-csrf-token") !== session.csrf) {
    return res.status(403).json({ error: "Jeton de sécurité absent ou invalide. Rechargez la page." });
  }
  req.session = session;
  next();
}

function requireRole(...roles) {
  return (req, res, next) => {
    const session = getSession(req, res);
    if (!session?.user || (session.user.role !== "admin" && !roles.includes(session.user.role))) {
      return res.status(401).json({ error: "Connexion ou rôle autorisé requis." });
    }
    req.session = session;
    next();
  };
}

function createAuthenticatedSession(req, res, user, remember = false, maxAge = remember ? 30 * 24 * 60 * 60 * 1000 : 8 * 60 * 60 * 1000) {
  const previousToken = (req.headers.cookie || "").split(";").map(part => part.trim()).find(part => part.startsWith("bg_session="))?.slice("bg_session=".length);
  if (previousToken) {
    sessions.delete(previousToken);
    database.prepare("DELETE FROM persistent_logins WHERE token_hash = ?").run(createHash("sha256").update(previousToken).digest("hex"));
  }
  const csrfToken = randomBytes(32).toString("base64url");
  const token = randomBytes(32).toString("base64url");
  const expiresAt = Date.now() + maxAge;

  sessions.set(token, {
    userId: user.id,
    csrf: csrfToken,
    expiresAt
  });

  if (remember) {
    const tokenHash = createHash("sha256").update(token).digest("hex");
    database.prepare("INSERT OR REPLACE INTO persistent_logins (token_hash, user_id, expires_at) VALUES (?, ?, ?)").run(tokenHash, user.id, expiresAt);
  }

  res.cookie("bg_session", token, sessionCookieOptions(maxAge));
  return csrfToken;
}

function rateLimit(store, limit, windowMs, getKey = req => req.socket.remoteAddress || "unknown") {
  return (req, res, next) => {
    const key = getKey(req);
    const now = Date.now();
    const current = store.get(key);
    if (!current || current.resetAt <= now) {
      store.set(key, { count: 1, resetAt: now + windowMs });
      return next();
    }
    current.count += 1;
    if (current.count > limit) return res.status(429).json({ error: "Trop de tentatives. Réessayez plus tard." });
    next();
  };
}

function publicDish(row) {
  return { ...row, available: Boolean(row.available), popular: Boolean(row.popular) };
}

function publicTable(row) {
  return { ...row, available: Boolean(row.available), status: row.status || 'available' };
}

function requireText(value, maxLength) {
  return typeof value === "string" && value.trim().length > 0 && value.trim().length <= maxLength;
}

function orderWithItems(order) {
  return {
    id: order.id,
    number: order.number,
    tableId: order.table_id,
    tableName: order.table_name,
    createdAt: order.created_at,
    status: order.status,
    total: order.total,
    note: order.note,
    paymentMethod: order.payment_method,
    paymentStatus: order.payment_status,
    firstName: order.first_name,
    lastName: order.last_name,
    email: order.email,
    phone: order.phone,
    items: database.prepare("SELECT dish_id AS id, name, emoji, quantity, unit_price AS price FROM order_items WHERE order_id = ?").all(order.id)
  };
}

app.post("/api/contact", requireCsrf, (req, res) => {
  const { name, surname, email, phone, text } = req.body;
  if (!requireText(name, 50) || !requireText(surname, 50) || !requireText(email, 100) || !requireText(phone, 30) || !requireText(text || "N/A", 1000)) {
    return res.status(400).json({ error: "Champs invalides." });
  }
  database.prepare("INSERT INTO contact_submissions (id, name, surname, email, phone, text, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)").run(randomUUID(), name, surname, email, phone, text || "N/A", Date.now());
  res.status(201).json({ message: "Reçu." });
});

app.get("/api/contact/history", requireRole("admin"), (req, res) => {
  const rows = database.prepare("SELECT * FROM contact_submissions ORDER BY created_at DESC").all();
  res.json(rows);
});

app.delete("/api/contact/history", requireRole("admin"), (req, res) => {
  database.prepare("DELETE FROM contact_submissions").run();
  res.status(204).end();
});

app.post("/api/payments/initiate", requireCsrf, rateLimit(paymentAttempts, 15, 60 * 1000), async (req, res) => {
  try {
    const { tableId, items, note = "", paymentMethod, customer } = req.body;

    if (!requireText(tableId, 20) || !Array.isArray(items) || items.length < 1 || items.length > 20 || typeof note !== "string" || note.length > 250) {
      return res.status(400).json({ error: "Données de commande invalides." });
    }
    if (!/^T(?:0[1-9]|[1-9]\d|100)$/.test(tableId)) return res.status(400).json({ error: "Choisissez une table numérotée de 1 à 100." });
    if (!validPaymentMethods.has(paymentMethod)) {
      return res.status(400).json({ error: "Méthode de paiement invalide." });
    }
    if (!customer || !requireText(customer.firstName, 50) || !requireText(customer.lastName, 50) || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customer.email || "") || !requireText(customer.phone, 30)) {
      return res.status(400).json({ error: "Informations de contact client invalides ou incomplètes." });
    }

    const table = database.prepare("SELECT id, name FROM restaurant_tables WHERE id = ?").get(tableId);
    if (!table) return res.status(400).json({ error: "Table inconnue." });

    const quantities = new Map();
    for (const item of items) {
      if (!item || !requireText(item.dishId, 80) || !Number.isSafeInteger(item.quantity) || item.quantity < 1 || item.quantity > 20) {
        return res.status(400).json({ error: "Article ou quantité invalide." });
      }
      quantities.set(item.dishId, (quantities.get(item.dishId) || 0) + item.quantity);
    }
    if ([...quantities.values()].some(quantity => quantity > 20)) return res.status(400).json({ error: "Quantité maximale dépassée." });

    const selectedDishes = [...quantities].map(([id, quantity]) => {
      const dish = database.prepare("SELECT id, name, emoji, price FROM dishes WHERE id = ? AND available = 1").get(id);
      return dish ? { ...dish, quantity } : null;
    });
    if (selectedDishes.some(dish => !dish)) return res.status(400).json({ error: "Un plat est indisponible. Actualisez le menu." });

    const total = selectedDishes.reduce((sum, item) => sum + item.price * item.quantity, 0);
    if (!Number.isSafeInteger(total) || total <= 0) return res.status(400).json({ error: "Montant de commande invalide." });

    const orderId = randomUUID();
    const trackingToken = randomBytes(32).toString("hex");
    const trackingTokenHash = createHash("sha256").update(trackingToken).digest("hex");
    const createdAt = Date.now();

    let paymentStatus = paymentMethod === "cash" ? "pending" : "pending";

    const transaction = database.transaction(() => {
      const nextOrderRow = database.prepare("SELECT value FROM metadata WHERE key = 'next_order'").get();
      const nextOrder = nextOrderRow ? nextOrderRow.value : 1;
      const number = String(nextOrder).padStart(3, "0");

      database.prepare("UPDATE metadata SET value = value + 1 WHERE key = 'next_order'").run();
      database.prepare(`
        INSERT INTO orders (id, number, table_id, table_name, created_at, status, total, note, payment_method, payment_status, first_name, last_name, email, phone)
        VALUES (?, ?, ?, ?, ?, 'nouvelle', ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(orderId, number, table.id, table.name, createdAt, total, note.trim(), paymentMethod, paymentStatus, customer.firstName, customer.lastName, customer.email, customer.phone);

      database.prepare("UPDATE restaurant_tables SET status = 'occupied' WHERE id = ?").run(table.id);

      const insertItem = database.prepare("INSERT INTO order_items (order_id, dish_id, name, emoji, quantity, unit_price) VALUES (?, ?, ?, ?, ?, ?)");
      for (const item of selectedDishes) {
        insertItem.run(orderId, item.id, item.name, item.emoji, item.quantity, item.price);
      }

      database.prepare("INSERT INTO order_tracking_tokens (order_id, token_hash) VALUES (?, ?)").run(orderId, trackingTokenHash);
      database.prepare("INSERT INTO order_status_history (order_id, status, changed_at, role) VALUES (?, 'nouvelle', ?, 'client')").run(orderId, createdAt);
      return number;
    });

    const number = transaction();

    if (paymentMethod === "cash") {
      return res.status(201).json({
        id: orderId,
        number,
        tableName: table.name,
        total,
        createdAt,
        trackingToken,
        paymentStatus: "pending"
      });
    }

    if (total < 100 || total % 5 !== 0) {
      return res.status(400).json({ error: "Le montant de la commande doit être d'au moins 100 FCFA et un multiple de 5 pour CinetPay." });
    }

    let channels = "ALL";
    if (paymentMethod === "om") channels = "OM";
    else if (paymentMethod === "wave") channels = "WAVE";
    else if (paymentMethod === "card") channels = "CARD";

    const cinetpayPayload = {
      apikey: CINETPAY_API_KEY,
      site_id: CINETPAY_SITE_ID,
      transaction_id: orderId,
      amount: total,
      currency: "XOF",
      description: `Commande #${number} - Le Bon Goût`,
      notify_url: (SERVER_URL || `${req.protocol}://${req.get("host")}`) + "/api/payments/cinetpay-notify",
      return_url: (SITE_URL || `${req.protocol}://${req.get("host")}`) + "/?tracking=" + trackingToken,
      channels,
      lang: "fr",
      customer_name: customer.lastName,
      customer_surname: customer.firstName,
      customer_email: customer.email,
      customer_phone_number: customer.phone,
      customer_address: "Dakar",
      customer_city: "Dakar",
      customer_country: "SN",
      customer_state: "SN",
      customer_zip_code: "10000"
    };

    const cinetpayRes = await fetch("https://api-checkout.cinetpay.com/v2/payment", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(cinetpayPayload)
    });

    const cinetpayData = await cinetpayRes.json();

    if (cinetpayData.code !== "201" || !cinetpayData.data?.payment_url) {
      console.error("Erreur CinetPay initiation:", cinetpayData);
      return res.status(502).json({ error: "Impossible d'initialiser le paiement en ligne. Veuillez réessayer." });
    }

    res.status(201).json({
      id: orderId,
      number,
      tableName: table.name,
      total,
      createdAt,
      trackingToken,
      paymentUrl: cinetpayData.data.payment_url,
      paymentStatus: "pending"
    });
  } catch (e) {
    console.error("Erreur dans /api/payments/initiate:", e);
    res.status(500).json({ error: "Erreur serveur lors de l'initiation du paiement." });
  }
});

app.post("/api/payments/cinetpay-notify", express.urlencoded({ extended: true }), async (req, res) => {
  try {
    const cpm_trans_id = (req.body && req.body.cpm_trans_id) || (req.query && req.query.cpm_trans_id);
    if (!cpm_trans_id) {
      return res.status(400).send("Requête invalide");
    }

    const verification = await fetch("https://api-checkout.cinetpay.com/v2/payment/check", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        apikey: CINETPAY_API_KEY,
        site_id: CINETPAY_SITE_ID,
        transaction_id: cpm_trans_id
      })
    });

    const data = await verification.json();

    if (data.code === "00" && data.data && data.data.status === "ACCEPTED") {
      const order = database.prepare("SELECT id, total FROM orders WHERE id = ?").get(cpm_trans_id);
      if (order && Number(data.data.amount) === Number(order.total)) {
        database.prepare("UPDATE orders SET payment_status = 'paid' WHERE id = ?").run(cpm_trans_id);
        console.log("Commande payée avec succès via CinetPay :", cpm_trans_id, data.data.amount);
      } else {
        console.warn("Montant incohérent ou commande introuvable pour la transaction CinetPay :", cpm_trans_id);
      }
    } else {
      database.prepare("UPDATE orders SET payment_status = 'failed' WHERE id = ?").run(cpm_trans_id);
      console.log("Paiement non abouti / échoué :", cpm_trans_id, data.message);
    }

    res.send("OK");
  } catch (e) {
    console.error("Erreur dans /api/payments/cinetpay-notify:", e);
    res.status(500).send("Erreur");
  }
});

app.post("/api/orders", requireCsrf, rateLimit(orderAttempts, 15, 60 * 1000), (req, res) => {
  try {
    const session = getSession(req, res);
    if (!session || !session.userId) {
      return res.status(401).json({ error: "Connexion requise pour passer une commande." });
    }
    const user = database.prepare("SELECT first_name, last_name, phone, email FROM users WHERE id = ?").get(session.userId);
    if (!user || !user.first_name || !user.last_name || !user.phone) {
      return res.status(400).json({ error: "Informations personnelles incomplètes dans le profil." });
    }
    const firstName = user.first_name;
    const lastName = user.last_name;
    const phone = user.phone;
    const email = user.email;

    const { tableId, items, note = "" } = req.body;
    if (!requireText(tableId, 20) || !Array.isArray(items) || items.length < 1 || items.length > 20 || typeof note !== "string" || note.length > 250) {
      return res.status(400).json({ error: "Données de commande invalides." });
    }
    if (!/^T(?:0[1-9]|[1-9]\d|100)$/.test(tableId)) return res.status(400).json({ error: "Choisissez une table numérotée de 1 à 100." });
    const table = database.prepare("SELECT id, name FROM restaurant_tables WHERE id = ?").get(tableId);
    if (!table) return res.status(400).json({ error: "Table inconnue." });
    const quantities = new Map();
    for (const item of items) {
      if (!item || !requireText(item.dishId, 80) || !Number.isSafeInteger(item.quantity) || item.quantity < 1 || item.quantity > 20) {
        return res.status(400).json({ error: "Article ou quantité invalide." });
      }
      quantities.set(item.dishId, (quantities.get(item.dishId) || 0) + item.quantity);
    }
    if ([...quantities.values()].some(quantity => quantity > 20)) return res.status(400).json({ error: "Quantité maximale dépassée." });
    const selectedDishes = [...quantities].map(([id, quantity]) => {
      const dish = database.prepare("SELECT id, name, emoji, price FROM dishes WHERE id = ? AND available = 1").get(id);
      return dish ? { ...dish, quantity } : null;
    });
    if (selectedDishes.some(dish => !dish)) return res.status(400).json({ error: "Un plat est indisponible. Actualisez le menu." });
    const total = selectedDishes.reduce((sum, item) => sum + item.price * item.quantity, 0);
    if (!Number.isSafeInteger(total) || total <= 0) return res.status(400).json({ error: "Montant de commande invalide." });
    const orderId = randomUUID();
    const trackingToken = randomBytes(32).toString("hex");
    const trackingTokenHash = createHash("sha256").update(trackingToken).digest("hex");
    const createdAt = Date.now();
    const transaction = database.transaction(() => {
      const nextOrderRow = database.prepare("SELECT value FROM metadata WHERE key = 'next_order'").get();
      const nextOrder = nextOrderRow ? nextOrderRow.value : 1;
      const number = String(nextOrder).padStart(3, "0");
      database.prepare("UPDATE metadata SET value = value + 1 WHERE key = 'next_order'").run();
      database.prepare(`
        INSERT INTO orders (id, number, table_id, table_name, created_at, status, total, note, first_name, last_name, email, phone)
        VALUES (?, ?, ?, ?, ?, 'nouvelle', ?, ?, ?, ?, ?, ?)
      `).run(orderId, number, table.id, table.name, createdAt, total, note.trim(), firstName, lastName, email, phone);
      
      database.prepare("UPDATE restaurant_tables SET status = 'occupied' WHERE id = ?").run(table.id);

      const insertItem = database.prepare("INSERT INTO order_items (order_id, dish_id, name, emoji, quantity, unit_price) VALUES (?, ?, ?, ?, ?, ?)");
      for (const item of selectedDishes) {
        insertItem.run(orderId, item.id, item.name, item.emoji, item.quantity, item.price);
      }
      database.prepare("INSERT INTO order_tracking_tokens (order_id, token_hash) VALUES (?, ?)").run(orderId, trackingTokenHash);
      database.prepare("INSERT INTO order_status_history (order_id, status, changed_at, role) VALUES (?, 'nouvelle', ?, 'client')").run(orderId, createdAt);
      return number;
    });
    const number = transaction();
    res.status(201).json({ id: orderId, number, tableName: table.name, total, createdAt, trackingToken });
  } catch (e) {
    console.error("Erreur dans /api/orders:", e);
    res.status(500).json({ error: "Erreur serveur lors de la création de la commande." });
  }
});

app.get("/api/session", (req, res) => {
  const session = getSession(req, res, true);
  const adminExists = Boolean(database.prepare("SELECT 1 FROM users WHERE role = 'admin'").get());
  res.json({
    csrfToken: session.csrf,
    user: session.user ? { email: session.user.email, role: session.user.role, firstName: session.user.first_name, lastName: session.user.last_name, phone: session.user.phone } : null,
    adminSignupAvailable: !adminExists
  });
});

app.get("/api/bootstrap", (req, res) => {
  const dishes = database.prepare("SELECT id, name, category, description, price, emoji, available, popular FROM dishes ORDER BY rowid").all().map(publicDish);
  
  const tables = database.prepare(`
    SELECT id, name, available, status FROM restaurant_tables
    WHERE ((id GLOB 'T[0-9][0-9]' AND id <> 'T00') OR id = 'T100')
    ORDER BY CAST(SUBSTR(id, 2) AS INTEGER)
  `).all().map(publicTable);

  res.json({ dishes, tables });
});

app.patch("/api/tables/:id/status", requireCsrf, requireRole("admin", "service"), (req, res) => {
  const { status } = req.body;
  if (status !== "available" && status !== "occupied") {
    return res.status(400).json({ error: "Statut de table invalide." });
  }
  const transaction = database.transaction(() => {
    database.prepare("UPDATE restaurant_tables SET status = ? WHERE id = ?").run(status, req.params.id);
    if (status === 'available') {
      database.prepare("UPDATE restaurant_tables SET available = 1 WHERE id = ?").run(req.params.id);
    }
  });
  transaction();
  res.json({ id: req.params.id, status });
});

app.patch("/api/tables/:id", requireCsrf, requireRole("admin", "service"), (req, res) => {
  if (typeof req.body.available !== "boolean" && req.body.status === undefined) return res.status(400).json({ error: "Disponibilité ou statut de table invalide." });
  
  const currentTable = database.prepare("SELECT status, available FROM restaurant_tables WHERE id = ?").get(req.params.id);
  if (!currentTable) return res.status(404).json({ error: "Table introuvable." });
  
  let newAvailable = req.body.available !== undefined ? Number(req.body.available) : currentTable.available;
  let newStatus = req.body.status !== undefined ? req.body.status : currentTable.status;

  if (req.body.available !== undefined) {
    if (req.session.user.role === 'admin' && currentTable.status === 'occupied' && req.body.available) {
      return res.status(403).json({ error: "L’administrateur ne peut pas assigner manuellement une table occupée." });
    }
    newStatus = newAvailable === 0 ? 'occupied' : 'available';
    newAvailable = newAvailable === 0 ? 0 : 1;
  }
  
  if (req.body.status !== undefined) {
      newAvailable = (req.body.status === 'available') ? 1 : currentTable.available;
      newStatus = req.body.status;
  }

  const result = database.prepare("UPDATE restaurant_tables SET available = ?, status = ? WHERE id = ?").run(newAvailable, newStatus, req.params.id);
  if (!result.changes) return res.status(404).json({ error: "Table introuvable." });
  res.json({ id: req.params.id, available: Boolean(newAvailable), status: newStatus });
});

app.post("/api/staff-signups", requireCsrf, rateLimit(staffSignupAttempts, 5, 60 * 60 * 1000), async (req, res, next) => {
  try {
    const email = typeof req.body.email === "string" ? req.body.email.trim().toLowerCase() : "";
    const password = typeof req.body.password === "string" ? req.body.password : "";
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
      return res.status(400).json({ error: "Saisissez une adresse e-mail valide." });
    }
    if (password.length < 8 || password.length > 128) {
      return res.status(400).json({ error: "Le mot de passe doit contenir entre 8 et 128 caractères." });
    }
    if (database.prepare("SELECT 1 FROM users WHERE email = ?").get(email)) {
      return res.status(409).json({ error: "Un compte utilise déjà cette adresse e-mail." });
    }
    if (database.prepare("SELECT 1 FROM pending_staff_signups WHERE email = ?").get(email)) {
      return res.status(409).json({ error: "Une inscription avec cette adresse est déjà en attente de validation." });
    }
    const salt = randomBytes(16);
    const hash = Buffer.from(await scrypt(password, salt, 64));
    database.prepare(`
      INSERT INTO pending_staff_signups (id, email, password_salt, password_hash, created_at)
      VALUES (?, ?, ?, ?, ?)
    `).run(randomUUID(), email, salt.toString("hex"), hash.toString("hex"), Date.now());
    res.status(202).json({ message: "Inscription reçue. L’administrateur doit valider votre compte avant votre première connexion." });
  } catch (error) {
    if (error.code === "SQLITE_CONSTRAINT_UNIQUE") {
      return res.status(409).json({ error: "Une inscription ou un compte utilise déjà cette adresse e-mail." });
    }
    next(error);
  }
});

app.post("/api/setup/admin", requireCsrf, rateLimit(adminSignupAttempts, 5, 15 * 60 * 1000), async (req, res, next) => {
  try {
    if (database.prepare("SELECT 1 FROM users WHERE role = 'admin'").get()) {
      return res.status(409).json({ error: "Le compte administrateur existe déjà. Connectez-vous." });
    }
    const email = typeof req.body.email === "string" ? req.body.email.trim().toLowerCase() : "";
    const password = typeof req.body.password === "string" ? req.body.password : "";
    const configuredEmailHash = createHash("sha256").update(String(process.env.ADMIN_EMAIL || "").trim().toLowerCase()).digest();
    const submittedEmailHash = createHash("sha256").update(email).digest();
    const configuredPasswordHash = createHash("sha256").update(String(process.env.ADMIN_PASSWORD || "")).digest();
    const submittedPasswordHash = createHash("sha256").update(password).digest();
    if (
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
      email.length > 254 ||
      password.length < 5 ||
      password.length > 128 ||
      !timingSafeEqual(submittedEmailHash, configuredEmailHash) ||
      !timingSafeEqual(submittedPasswordHash, configuredPasswordHash)
    ) {
      return res.status(401).json({ error: "Les identifiants ne correspondent pas à la configuration privée de l’administrateur." });
    }
    const salt = randomBytes(16);
    const hash = Buffer.from(await scrypt(password, salt, 64));
    const user = { id: randomUUID(), email, role: "admin" };
    const created = database.transaction(() => {
      if (database.prepare("SELECT 1 FROM users WHERE role = 'admin'").get()) return false;
      database.prepare(`
        INSERT INTO users (id, email, password_salt, password_hash, role)
        VALUES (?, ?, ?, ?, 'admin')
      `).run(user.id, user.email, salt.toString("hex"), hash.toString("hex"));
      return true;
    }).immediate();
    if (!created) return res.status(409).json({ error: "Le compte administrateur existe déjà. Connectez-vous." });
    const csrfToken = createAuthenticatedSession(req, res, user, false);
    res.status(201).json({ csrfToken, user: { email: user.email, role: user.role } });
  } catch (error) {
    if (error.code === "SQLITE_CONSTRAINT_UNIQUE") {
      return res.status(409).json({ error: "Le compte administrateur existe déjà. Connectez-vous." });
    }
    next(error);
  }
});

app.post("/api/login", requireCsrf, rateLimit(loginAttempts, 8, 15 * 60 * 1000), async (req, res, next) => {
  try {
    const email = typeof req.body.email === "string" ? req.body.email.trim().toLowerCase() : "";
    const password = typeof req.body.password === "string" ? req.body.password : "";
    const remember = Boolean(req.body.remember);
    const user = database.prepare("SELECT id, email, password_salt, password_hash, role, first_name, last_name, phone FROM users WHERE email = ?").get(email);
    const salt = user ? Buffer.from(user.password_salt, "hex") : Buffer.alloc(16);
    const expected = user ? Buffer.from(user.password_hash, "hex") : Buffer.alloc(64);
    const candidate = Buffer.from(await scrypt(password, salt, 64));
    if (!user || candidate.length !== expected.length || !timingSafeEqual(candidate, expected)) {
      return res.status(401).json({ error: "Adresse courriel ou mot de passe incorrect." });
    }
    const csrfToken = createAuthenticatedSession(req, res, user, remember);
    res.json({ csrfToken, user: { email: user.email, role: user.role, firstName: user.first_name, lastName: user.last_name, phone: user.phone } });
  } catch (error) {
    next(error);
  }
});

app.post("/api/auth/google", requireCsrf, rateLimit(googleAuthAttempts, 10, 15 * 60 * 1000), async (req, res, next) => {
  try {
    const { credential } = req.body;
    if (typeof credential !== "string" || !credential.trim()) {
      return res.status(400).json({ error: "Jeton Google manquant ou invalide." });
    }

    const tokenInfoRes = await fetch(`https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(credential)}`);
    if (!tokenInfoRes.ok) {
      return res.status(401).json({ error: "Jeton Google non valide ou expiré." });
    }
    const payload = await tokenInfoRes.json();
    if (!payload.email || !payload.email_verified) {
      return res.status(401).json({ error: "Compte Google non vérifié ou email manquant." });
    }

    const email = payload.email.trim().toLowerCase();
    const firstName = payload.given_name || "";
    const lastName = payload.family_name || "";
    const picture = payload.picture || "";

    let user = database.prepare("SELECT id, email, role, first_name, last_name, phone FROM users WHERE email = ?").get(email);

    if (!user) {
      const salt = randomBytes(16);
      const randomPassword = randomBytes(32).toString("hex");
      const hash = Buffer.from(await scrypt(randomPassword, salt, 64));
      const userId = randomUUID();
      database.prepare(`
        INSERT INTO users (id, email, password_salt, password_hash, role, first_name, last_name)
        VALUES (?, ?, ?, ?, 'service', ?, ?)
      `).run(userId, email, salt.toString("hex"), hash.toString("hex"), firstName, lastName);
      user = { id: userId, email, role: "service", first_name: firstName, last_name: lastName, phone: "" };
    } else if ((!user.first_name || !user.last_name) && (firstName || lastName)) {
      database.prepare("UPDATE users SET first_name = COALESCE(NULLIF(first_name, ''), ?), last_name = COALESCE(NULLIF(last_name, ''), ?) WHERE id = ?").run(firstName, lastName, user.id);
      user.first_name = user.first_name || firstName;
      user.last_name = user.last_name || lastName;
    }

    const csrfToken = createAuthenticatedSession(req, res, user, true, 30 * 24 * 60 * 60 * 1000);
    res.json({
      csrfToken,
      user: { email: user.email, role: user.role, firstName: user.first_name, lastName: user.last_name, phone: user.phone },
      firstName,
      lastName,
      email: payload.email,
      picture
    });
  } catch (error) {
    next(error);
  }
});

app.post("/api/logout", requireCsrf, (req, res) => {
  const token = (req.headers.cookie || "").split(";").map(part => part.trim()).find(part => part.startsWith("bg_session="))?.slice("bg_session=".length);
  if (token) {
    sessions.delete(token);
    database.prepare("DELETE FROM persistent_logins WHERE token_hash = ?").run(createHash("sha256").update(token).digest("hex"));
  }
  res.clearCookie("bg_session", sessionCookieOptions(0, true));
  res.status(204).end();
});

app.get("/api/orders", requireRole("admin", "kitchen", "service"), (req, res) => {
  const role = req.session.user.role;
  const query = role === "admin"
    ? database.prepare("SELECT * FROM orders ORDER BY created_at DESC")
    : role === "kitchen"
      ? database.prepare("SELECT * FROM orders WHERE status IN ('nouvelle', 'preparation') ORDER BY created_at ASC")
      : database.prepare("SELECT * FROM orders WHERE status = 'prete' ORDER BY created_at ASC");
  res.json(query.all().map(orderWithItems));
});

app.get("/api/customer/orders/:token", rateLimit(trackingAttempts, 600, 60 * 1000), (req, res) => {
  if (!/^[a-f0-9]{64}$/.test(req.params.token)) return res.status(404).json({ error: "Suivi de commande introuvable." });
  const tokenHash = createHash("sha256").update(req.params.token).digest("hex");
  const order = database.prepare(`
    SELECT o.id, o.number, o.table_name, o.created_at, o.status, o.payment_method, o.payment_status,
      COALESCE((SELECT MAX(changed_at) FROM order_status_history WHERE order_id = o.id), o.created_at) AS updated_at
    FROM order_tracking_tokens t
    JOIN orders o ON o.id = t.order_id
    WHERE t.token_hash = ?
  `).get(tokenHash);
  if (!order) return res.status(404).json({ error: "Suivi de commande introuvable." });
  const items = database.prepare("SELECT name, quantity FROM order_items WHERE order_id = ?").all(order.id);
  res.json({
    number: order.number,
    tableName: order.table_name,
    createdAt: order.created_at,
    updatedAt: order.updated_at,
    status: order.status,
    paymentMethod: order.payment_method,
    paymentStatus: order.payment_status,
    items
  });
});

app.post("/api/orders/:id/status", requireCsrf, requireRole("admin", "kitchen", "service"), (req, res) => {
  const { status } = req.body;
  if (!validStatuses.has(status)) return res.status(400).json({ error: "Statut de commande invalide." });
  const order = database.prepare("SELECT id, status FROM orders WHERE id = ?").get(req.params.id);
  if (!order) return res.status(404).json({ error: "Commande introuvable." });
  if (transitions[req.session.user.role][order.status] !== status) return res.status(403).json({ error: "Ce rôle n’est pas autorisé à appliquer ce changement de statut." });
  const changedAt = Date.now();
  const transaction = database.transaction(() => {
    database.prepare("UPDATE orders SET status = ? WHERE id = ?").run(status, order.id);
    database.prepare("INSERT INTO order_status_history (order_id, status, changed_at, user_id, role) VALUES (?, ?, ?, ?, ?)").run(order.id, status, changedAt, req.session.user.id, req.session.user.role);
  });
  transaction();
  res.json({ id: order.id, status, changedAt });
});

app.get("/api/staff", requireRole("admin"), (_req, res) => {
  const staff = database.prepare(`
    SELECT id, email, role FROM users
    WHERE role IN ('kitchen', 'service')
    ORDER BY role, email
  `).all();
  res.json(staff);
});

app.get("/api/staff-signups", requireRole("admin"), (_req, res) => {
  const pending = database.prepare(`
    SELECT id, email, created_at AS createdAt
    FROM pending_staff_signups
    ORDER BY created_at, email
  `).all();
  res.json(pending);
});

app.post("/api/staff-signups/:id/approve", requireCsrf, requireRole("admin"), (req, res, next) => {
  try {
    const role = req.body.role;
    if (!["kitchen", "service"].includes(role)) {
      return res.status(400).json({ error: "Choisissez le rôle cuisine ou service." });
    }
    const pending = database.prepare("SELECT id, email, password_salt, password_hash FROM pending_staff_signups WHERE id = ?").get(req.params.id);
    if (!pending) return res.status(404).json({ error: "Inscription en attente introuvable." });
    const user = { id: randomUUID(), email: pending.email, role };
    const approve = database.transaction(() => {
      if (database.prepare("SELECT 1 FROM users WHERE email = ?").get(pending.email)) {
        return { conflict: true };
      }
      const current = database.prepare("SELECT id FROM pending_staff_signups WHERE id = ?").get(pending.id);
      if (!current) return { missing: true };
      database.prepare(`
        INSERT INTO users (id, email, password_salt, password_hash, role)
        VALUES (?, ?, ?, ?, ?)
      `).run(user.id, user.email, pending.password_salt, pending.password_hash, user.role);
      database.prepare("DELETE FROM pending_staff_signups WHERE id = ?").run(pending.id);
      return { user };
    }).immediate();
    if (approve.conflict) return res.status(409).json({ error: "Un compte utilise déjà cette adresse e-mail." });
    if (approve.missing) return res.status(404).json({ error: "Inscription en attente introuvable." });
    res.status(201).json(approve.user);
  } catch (error) {
    if (error.code === "SQLITE_CONSTRAINT_UNIQUE") {
      return res.status(409).json({ error: "Un compte utilise déjà cette adresse e-mail." });
    }
    next(error);
  }
});

app.delete("/api/staff-signups/:id", requireCsrf, requireRole("admin"), (req, res) => {
  const result = database.prepare("DELETE FROM pending_staff_signups WHERE id = ?").run(req.params.id);
  if (!result.changes) return res.status(404).json({ error: "Inscription en attente introuvable." });
  res.status(204).end();
});

app.post("/api/staff", requireCsrf, requireRole("admin"), async (req, res, next) => {
  try {
    const email = typeof req.body.email === "string" ? req.body.email.trim().toLowerCase() : "";
    const password = typeof req.body.password === "string" ? req.body.password : "";
    const role = req.body.role;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
      return res.status(400).json({ error: "Saisissez une adresse courriel valide." });
    }
    if (!["kitchen", "service"].includes(role)) {
      return res.status(400).json({ error: "Choisissez le rôle cuisine ou service." });
    }
    if (password.length < 5 || password.length > 128) {
      return res.status(400).json({ error: "Le mot de passe doit contenir entre 5 et 128 caractères." });
    }
    if (database.prepare("SELECT 1 FROM users WHERE email = ?").get(email)) {
      return res.status(409).json({ error: "Un compte utilise déjà cette adresse courriel." });
    }
    const salt = randomBytes(16);
    const hash = Buffer.from(await scrypt(password, salt, 64));
    const user = { id: randomUUID(), email, role };
    database.prepare(`
      INSERT INTO users (id, email, password_salt, password_hash, role)
      VALUES (?, ?, ?, ?, ?)
    `).run(user.id, user.email, salt.toString("hex"), hash.toString("hex"), user.role);
    res.status(201).json(user);
  } catch (error) {
    if (error.code === "SQLITE_CONSTRAINT_UNIQUE") {
      return res.status(409).json({ error: "Un compte utilise déjà cette adresse courriel." });
    }
    next(error);
  }
});

app.post("/api/dishes", requireCsrf, requireRole("admin"), (req, res) => {
  const { name, category, description = "", price } = req.body;
  if (!requireText(name, 60) || !categories.has(category) || typeof description !== "string" || description.length > 120 || !Number.isSafeInteger(price) || price < 1 || price > 5000000) {
    return res.status(400).json({ error: "Informations du plat invalides." });
  }
  const dish = { id: `dish-${randomUUID()}`, name: name.trim(), category, description: description.trim() || "Préparé avec soin par notre équipe.", price, emoji: "🍽️", available: true, popular: false };
  database.prepare("INSERT INTO dishes VALUES (?, ?, ?, ?, ?, ?, 1, 0)").run(dish.id, dish.name, dish.category, dish.description, dish.price, dish.emoji);
  res.status(201).json(dish);
});

app.patch("/api/dishes/:id", requireCsrf, requireRole("admin"), (req, res) => {
  if (typeof req.body.available !== "boolean") return res.status(400).json({ error: "Disponibilité invalide." });
  const result = database.prepare("UPDATE dishes SET available = ? WHERE id = ?").run(Number(req.body.available), req.params.id);
  if (!result.changes) return res.status(404).json({ error: "Plat introuvable." });
  res.json({ id: req.params.id, available: req.body.available });
});

app.get("/api/health", (_req, res) => res.json({ status: "ok" }));

app.get("/api/qr", rateLimit(qrAttempts, 60, 60 * 1000), async (req, res, next) => {
  try {
    if (typeof req.query.data !== "string" || req.query.data.length > 2048) {
      return res.status(400).json({ error: "Adresse QR invalide." });
    }
    let url;
    try {
      url = new URL(req.query.data);
    } catch (error) {
      return res.status(400).json({ error: "Adresse QR invalide." });
    }
    if (url.protocol !== "https:" || url.username || url.password) {
      return res.status(400).json({ error: "L’adresse QR doit utiliser HTTPS." });
    }

    const tableParam = url.searchParams.get("table");
    if (tableParam && /^T(?:0[1-9]|[1-9]\d|100)$/.test(tableParam)) {
      database.prepare("UPDATE restaurant_tables SET status = 'occupied' WHERE id = ?").run(tableParam);
    }

    const image = await QRCode.toBuffer(url.toString(), { type: "png", width: 240, margin: 1 });
    res.type("png").send(image);
  } catch (error) {
    next(error);
  }
});

app.get("/", async (_req, res, next) => {
  try {
    const tableParam = _req.query.table;
    if (tableParam && typeof tableParam === "string" && /^T(?:0[1-9]|[1-9]\d|100)$/.test(tableParam)) {
      database.prepare("UPDATE restaurant_tables SET status = 'occupied' WHERE id = ?").run(tableParam);
    }

    const nonce = randomBytes(18).toString("base64");
    const html = await readFile(path.join(root, "index.html"), "utf8");
    res.set("Content-Security-Policy", [
      "default-src 'self'",
      `script-src 'self' 'nonce-${nonce}' https://accounts.google.com/gsi/client`,
      "style-src 'self' 'unsafe-inline' https://accounts.google.com/gsi/style",
      "img-src 'self' data: https://*.googleusercontent.com",
      "connect-src 'self' https://oauth2.googleapis.com https://accounts.google.com",
      "frame-src https://accounts.google.com",
      "object-src 'none'",
      "base-uri 'self'",
      "frame-ancestors 'none'",
      "form-action 'self'"
    ].join("; "));
    res.type("html").send(html.replaceAll("__CSP_NONCE__", nonce));
  } catch (error) {
    next(error);
  }
});

app.use((_req, res) => res.status(404).json({ error: "Ressource introuvable." }));
app.use((error, _req, res, _next) => {
  console.error("Erreur serveur :", error);
  if (res.headersSent) return;
  res.status(500).json({ error: "Erreur interne. Réessayez plus tard." });
});

configureUsers().then(() => {
  app.listen(port, "0.0.0.0", () => console.log(`Le Bon Goût écoute sur le port ${port}.`));
}).catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
