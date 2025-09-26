require("dotenv").config();
const path = require("path");
const express = require("express");
const session = require("express-session");
const passport = require("passport");
const LocalStrategy = require("passport-local").Strategy;
const bcrypt = require("bcryptjs");
const flash = require("connect-flash");
const helmet = require("helmet");
const morgan = require("morgan");
const Airtable = require("airtable");

const {
  listProducts,
  getProductById,
  getProductsByIds,
  ensureCustomerByEmail,
  createOrderWithItems,
  getOrdersByEmail,
  updateStock
} = require("./src/airtableClient");

const app = express();
const PORT = process.env.PORT || 3000;

// Airtable config
const base = new Airtable({ apiKey: process.env.AIRTABLE_TOKEN }).base(
  process.env.AIRTABLE_BASE_ID
);
const USERS_TABLE = "Users";

// Middlewares
app.set("view engine", "ejs");
app.set("views", path.join(__dirname, "views"));
app.use(express.static(path.join(__dirname, "public")));
app.use(express.urlencoded({ extended: false }));
app.use(express.json());
app.use(morgan("dev"));
app.use(helmet({ contentSecurityPolicy: false }));
app.use(
  session({
    secret: process.env.SESSION_SECRET || "dev",
    resave: false,
    saveUninitialized: false,
    cookie: { secure: false }
  })
);
app.use(passport.initialize());
app.use(passport.session());
app.use(flash());

// Expose flash + user in locals
app.use((req, res, next) => {
  res.locals.user = req.user;
  res.locals.messages = req.flash();
  if (!req.session.cart) req.session.cart = { items: [] };
  res.locals.cart = req.session.cart;
  res.locals.eur = (cents) =>
    (cents / 100).toFixed(2).replace(".", ",") + " €";

  // ✅ Valeur par défaut pour le titre
  if (!res.locals.title) {
    res.locals.title = "Sneakers Store";
  }

  next();
});

// 🔹 Auth helpers
async function getUserByUsername(username) {
  try {
    const records = await base(USERS_TABLE)
      .select({
        filterByFormula: `{Username} = "${username}"`
      })
      .firstPage();

    if (records.length > 0) {
      const record = records[0];
      return {
        id: record.id,
        username: record.get("Username"),
        email: record.get("Email"),
        password: record.get("Password"),
        role: record.get("Role")
      };
    }
    return null;
  } catch (err) {
    console.error("Erreur getUserByUsername:", err);
    return null;
  }
}

async function createUser({ username, email, password, role }) {
  try {
    const hash = bcrypt.hashSync(password, 10);
    const fields = {
      Username: username,
      Password: hash,
      Role: role
    };

    if (email) {
      fields.Email = email;
    }

    const record = await base(USERS_TABLE).create([{ fields }]);
    return record[0].id;
  } catch (err) {
    console.error("Erreur createUser:", err);
    throw err;
  }
}

// 🔹 Passport Local Strategy
passport.use(
  new LocalStrategy(async (username, password, done) => {
    try {
      const user = await getUserByUsername(username);
      if (!user) return done(null, false, { message: "Utilisateur introuvable" });

      const match = await bcrypt.compare(password, user.password);
      if (!match) return done(null, false, { message: "Mot de passe incorrect" });

      return done(null, user);
    } catch (err) {
      return done(err);
    }
  })
);

passport.serializeUser((user, done) => done(null, user.id));
passport.deserializeUser(async (id, done) => {
  try {
    const record = await base(USERS_TABLE).find(id);
    if (!record) return done(null, false);

    const user = {
      id: record.id,
      username: record.get("Username"),
      email: record.get("Email"),
      role: record.get("Role")
    };
    done(null, user);
  } catch (err) {
    done(err);
  }
});

// 🔹 Middleware auth
function ensureAuthenticated(req, res, next) {
  if (req.isAuthenticated()) return next();
  res.redirect("/login");
}

// ROUTES
app.get("/", async (req, res) => {
  const featured = await listProducts({ limit: 3 });
  res.render("landing", { title: "Accueil", featured });
});

app.get("/products", async (req, res) => {
  const products = await listProducts();
  res.render("products/index", { title: "Catalogue", products });
});

app.get("/products/:id", async (req, res) => {
  const product = await getProductById(req.params.id);
  if (!product) return res.status(404).render("404", { title: "Introuvable" });
  res.render("products/show", { title: product.name, product });
});

// 🔹 Auth routes
app.get("/login", (req, res) =>
  res.render("login", { title: "Connexion", error: req.flash("error") })
);

app.post(
  "/login",
  passport.authenticate("local", {
    successRedirect: "/profile",
    failureRedirect: "/login",
    failureFlash: true
  })
);

app.get("/logout", (req, res) => {
  req.logout(() => res.redirect("/"));
});

app.get("/register", (req, res) =>
  res.render("register", { title: "Créer un compte", error: req.flash("error") })
);

app.post("/register", async (req, res) => {
  try {
    const { username, email, password, role } = req.body;
    if (!username || !email || !password || !role) {
      req.flash("error", "Tous les champs sont requis");
      return res.redirect("/register");
    }

    const existing = await getUserByUsername(username);
    if (existing) {
      req.flash("error", "Nom d'utilisateur déjà pris");
      return res.redirect("/register");
    }

    await createUser({ username, email, password, role });
    req.flash("success", "Compte créé avec succès ! Vous pouvez vous connecter.");
    res.redirect("/login");
  } catch (err) {
    console.error("Erreur register:", err);
    req.flash("error", "Erreur lors de l'inscription");
    res.redirect("/register");
  }
});

// 🔹 Profile + Orders
app.get("/profile", ensureAuthenticated, async (req, res) => {
  try {
    const orders = await getOrdersByEmail(req.user.email);
    res.render("profile", {
      title: "Mon Profil",
      user: req.user,
      orders
    });
  } catch (err) {
    console.error("Erreur getOrdersByEmail:", err);
    req.flash("error", "Impossible de charger vos commandes");
    res.redirect("/");
  }
});

// 🔹 Admin
app.get("/admin", ensureAuthenticated, (req, res) => {
  if (req.user.role === "vendeur" || req.user.role === "admin") {
    res.render("admin", { title: "Admin" });
  } else {
    res.status(403).send("Accès refusé");
  }
});

app.get("/superadmin", ensureAuthenticated, (req, res) => {
  if (req.user.role === "admin") {
    res.render("superadmin", { title: "Super Admin" });
  } else {
    res.status(403).send("Accès refusé");
  }
});
// 🔹 Page gestion des stocks
app.get("/admin/stocks", ensureAuthenticated, async (req, res) => {
  if (!["admin", "vendeur"].includes(req.user.role)) {
    return res.status(403).send("Accès refusé");
  }
  try {
    // ✅ utilise listProducts (et pas getProducts qui n’existe pas)
    const products = await listProducts();
    res.render("admin/stocks", { title: "Gestion des stocks", products });
  } catch (err) {
    console.error("Erreur get stocks:", err);
    req.flash("error", "Impossible de charger les stocks.");
    res.redirect("/admin");
  }
});
// 🔹 Pages légales
app.get("/cgv", (req, res) => {
  res.render("legal/cgv", { title: "Conditions Générales de Vente" });
});

app.get("/cgu", (req, res) => {
  res.render("legal/cgu", { title: "Conditions Générales d’Utilisation" });
});


// 🔹 Mise à jour des stocks
app.post("/admin/stocks/update", ensureAuthenticated, async (req, res) => {
  if (!["admin", "vendeur"].includes(req.user.role)) {
    return res.status(403).send("Accès refusé");
  }
  try {
    const ids = [].concat(req.body.id || req.body.productId || []);
    const stocks = [].concat(req.body.stock || []);

    if (ids.length === 0) {
      req.flash("error", "Aucun produit transmis.");
      return res.redirect("/admin/stocks");
    }

    await Promise.all(
      ids.map((id, idx) => {
        const qty = parseInt(stocks[idx] ?? stocks[0] ?? "0", 10);
        return updateStock(id, isNaN(qty) ? 0 : qty);
      })
    );

    req.flash("success", "Stocks mis à jour avec succès !");
    res.redirect("/admin/stocks");
  } catch (err) {
    console.error("Erreur updateStock:", err);
    req.flash("error", "Impossible de mettre à jour les stocks.");
    res.redirect("/admin/stocks");
  }
});




// 🔹 Cart
app.post("/cart/add", async (req, res) => {
  const { productId, quantity } = req.body;
  const qty = Math.max(1, parseInt(quantity || "1", 10));
  const product = await getProductById(productId);
  if (!product) return res.status(400).send("Produit introuvable");

  const existing = req.session.cart.items.find((i) => i.productId === product.id);
  if (existing) {
    existing.quantity += qty;
  } else {
    req.session.cart.items.push({
      productId: product.id,
      name: product.name,
      price: product.price,
      imageUrl: product.imageUrl,
      quantity: qty
    });
  }
  res.redirect("/cart");
});

app.get("/cart", (req, res) => {
  const total = req.session.cart.items.reduce(
    (s, i) => s + i.price * i.quantity,
    0
  );
  res.render("cart", { title: "Mon Panier", total });
});

app.post("/cart/update", (req, res) => {
  const { id, quantity } = req.body;
  const item = req.session.cart.items.find(i => i.productId === id);

  if (item) {
    const q = Math.max(0, parseInt(quantity || "0", 10));

    if (q === 0) {
      // Retirer l’article si quantité = 0
      req.session.cart.items = req.session.cart.items.filter(i => i.productId !== id);
      return res.json({
        success: true,
        itemRemoved: true,
        total: req.session.cart.items.reduce((s, i) => s + i.price * i.quantity, 0)
      });
    } else {
      // Mettre à jour la quantité
      item.quantity = q;
      return res.json({
        success: true,
        itemRemoved: false,
        itemSubtotal: item.price * item.quantity,
        total: req.session.cart.items.reduce((s, i) => s + i.price * i.quantity, 0)
      });
    }
  }

  res.json({ success: false });
});


app.post("/cart/clear", (req, res) => {
  req.session.cart = { items: [] };
  res.redirect("/cart");
});

// Validation checkout avec gestion du stock
app.get("/checkout", ensureAuthenticated, (req, res) => {
  const total = req.session.cart.items.reduce((s, i) => s + i.price * i.quantity, 0);
  if (total === 0) {
    req.flash("error", "Votre panier est vide.");
    return res.redirect("/cart");
  }
  res.render("checkout", { title: "Paiement & Livraison", total });
});
app.post("/checkout", ensureAuthenticated, async (req, res) => {
  try {
    if (req.user.role !== "acheteur")
      return res.status(403).send("Seuls les acheteurs peuvent commander");

    const { email, name, address, city, postalCode, deliveryMode } = req.body;
    const cart = req.session.cart.items;
    if (!email || cart.length === 0) return res.redirect("/cart");

    // 🔹 Récupère les produits réels (avec stock)
    const dbProducts = await getProductsByIds(cart.map(i => i.productId));

    // 🔹 Vérification du stock avant commande
    for (const item of cart) {
      const dbp = dbProducts.find(p => p.id === item.productId);
      if (!dbp) {
        req.flash("error", `Produit introuvable : ${item.name}`);
        return res.redirect("/cart");
      }
      if (dbp.stock < item.quantity) {
        req.flash("error", `Stock insuffisant pour ${item.name}. Restant : ${dbp.stock}`);
        return res.redirect("/cart");
      }
    }

    // 🔹 Normalisation des items
    const items = cart.map(i => {
      const dbp = dbProducts.find(p => p.id === i.productId);
      return {
        productId: i.productId,
        name: dbp ? dbp.name : i.name,
        price: dbp ? dbp.price : i.price,
        quantity: i.quantity
      };
    });

    // 🔹 Calcul total
    const subtotal = items.reduce((s, i) => s + i.price * i.quantity, 0);
    let shippingFee = 0;
    if (deliveryMode === "standard") shippingFee = 500;   // 5 €
    if (deliveryMode === "express")  shippingFee = 1500;  // 15 €
    const total = subtotal + shippingFee;

    // 🔹 Client
    const customerId = await ensureCustomerByEmail(email, name || "");

    // 🔹 Commande
    const { orderCode } = await createOrderWithItems({
      customerId,
      items,
      total,
      email,
      shipping: {
        address: `${address}, ${postalCode} ${city}`,
        method: deliveryMode,
        fee: shippingFee
      }
    });

    // 🔹 Décrémentation du stock
    for (const item of items) {
      const dbp = dbProducts.find(p => p.id === item.productId);
      const newStock = dbp.stock - item.quantity;
      await updateStock(item.productId, newStock);  // ⚠️ nécessite la fonction updateStock dans airtableClient.js
    }

    // 🔹 Reset panier
    req.session.cart = { items: [] };
    req.flash("success", `Votre commande ${orderCode} a bien été enregistrée !`);
    res.redirect("/profile");
  } catch (err) {
    console.error("Erreur checkout:", err);
    req.flash("error", "Erreur lors de la commande, réessayez plus tard.");
    res.redirect("/cart");
  }
});




// 404
app.use((req, res) => {
  res.status(404).render("404", { title: "Page introuvable" });
});

app.listen(PORT, () =>
  console.log(`✅ Running on http://localhost:${PORT}`)
);
