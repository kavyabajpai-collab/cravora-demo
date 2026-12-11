require("dotenv").config();
const express = require("express");
const session = require("express-session");
const SQLiteStore = require("connect-sqlite3")(session);
const Database = require("better-sqlite3");
const bcrypt = require("bcryptjs");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");
const path = require("path");
const fs = require("fs");

const app = express();
const PORT = process.env.PORT || 3000;
const dataDir = path.join(__dirname, "data");
fs.mkdirSync(dataDir, { recursive: true });
fs.mkdirSync(path.join(__dirname, "uploads"), { recursive: true });
const dbFile = process.env.DATABASE_FILE ? path.resolve(__dirname, process.env.DATABASE_FILE) : path.join(dataDir, "cravora.sqlite");
fs.mkdirSync(path.dirname(dbFile), { recursive: true });
const db = new Database(dbFile);
db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");

db.exec(`
CREATE TABLE IF NOT EXISTS users (
 id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, email TEXT UNIQUE NOT NULL,
 phone TEXT, password_hash TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'customer',
 active INTEGER NOT NULL DEFAULT 1, created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS categories (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE NOT NULL);
CREATE TABLE IF NOT EXISTS products (
 id INTEGER PRIMARY KEY AUTOINCREMENT, category_id INTEGER REFERENCES categories(id),
 name TEXT NOT NULL, description TEXT, price INTEGER NOT NULL, image TEXT,
 veg INTEGER DEFAULT 1, stock INTEGER DEFAULT 50, active INTEGER DEFAULT 1,
 featured INTEGER DEFAULT 0, created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS orders (
 id INTEGER PRIMARY KEY AUTOINCREMENT, order_code TEXT UNIQUE NOT NULL, user_id INTEGER REFERENCES users(id),
 customer_name TEXT NOT NULL, phone TEXT NOT NULL, address TEXT NOT NULL, landmark TEXT,
 subtotal INTEGER NOT NULL, delivery_fee INTEGER NOT NULL, discount INTEGER NOT NULL DEFAULT 0,
 total INTEGER NOT NULL, payment_method TEXT NOT NULL, payment_status TEXT NOT NULL DEFAULT 'pending',
 status TEXT NOT NULL DEFAULT 'placed', notes TEXT, staff_id INTEGER REFERENCES users(id),
 created_at TEXT DEFAULT CURRENT_TIMESTAMP, updated_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS order_items (
 id INTEGER PRIMARY KEY AUTOINCREMENT, order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
 product_id INTEGER REFERENCES products(id), name TEXT NOT NULL, quantity INTEGER NOT NULL,
 unit_price INTEGER NOT NULL, line_total INTEGER NOT NULL, options TEXT
);
CREATE TABLE IF NOT EXISTS coupons (
 id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT UNIQUE NOT NULL, type TEXT NOT NULL,
 value INTEGER NOT NULL, min_order INTEGER DEFAULT 0, max_uses INTEGER DEFAULT 100,
 uses INTEGER DEFAULT 0, active INTEGER DEFAULT 1, expires_at TEXT
);
CREATE TABLE IF NOT EXISTS wishlist (
 user_id INTEGER REFERENCES users(id) ON DELETE CASCADE, product_id INTEGER REFERENCES products(id) ON DELETE CASCADE,
 PRIMARY KEY(user_id, product_id)
);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS customer_addresses (
 id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 label TEXT NOT NULL DEFAULT 'Home', recipient TEXT NOT NULL, phone TEXT NOT NULL,
 address TEXT NOT NULL, landmark TEXT DEFAULT '', is_default INTEGER NOT NULL DEFAULT 0,
 created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS order_events (
 id INTEGER PRIMARY KEY AUTOINCREMENT, order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
 status TEXT NOT NULL, note TEXT DEFAULT '', created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS product_reviews (
 id INTEGER PRIMARY KEY AUTOINCREMENT, product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
 user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, order_id INTEGER REFERENCES orders(id),
 rating INTEGER NOT NULL CHECK(rating BETWEEN 1 AND 5), comment TEXT DEFAULT '',
 created_at TEXT DEFAULT CURRENT_TIMESTAMP, UNIQUE(product_id,user_id,order_id)
);
CREATE TABLE IF NOT EXISTS loyalty_ledger (
 id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 order_id INTEGER REFERENCES orders(id), points INTEGER NOT NULL, reason TEXT NOT NULL,
 created_at TEXT DEFAULT CURRENT_TIMESTAMP, UNIQUE(user_id,order_id,reason)
);
CREATE TABLE IF NOT EXISTS driver_locations (
 id INTEGER PRIMARY KEY AUTOINCREMENT, order_id INTEGER NOT NULL UNIQUE REFERENCES orders(id) ON DELETE CASCADE,
 staff_id INTEGER NOT NULL REFERENCES users(id), latitude REAL NOT NULL, longitude REAL NOT NULL, accuracy REAL,
 created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
`);
// Lightweight additive migrations; existing customer, order and product data is retained.
const orderColumns = new Set(db.prepare('PRAGMA table_info(orders)').all().map(c=>c.name));
for (const [name, type] of [['razorpay_order_id','TEXT'],['razorpay_payment_id','TEXT']]) if (!orderColumns.has(name)) db.exec(`ALTER TABLE orders ADD COLUMN ${name} ${type}`);
const userColumns = new Set(db.prepare('PRAGMA table_info(users)').all().map(c=>c.name));
for (const [name, type] of [['vehicle_type','TEXT'],['vehicle_number','TEXT'],['profile_photo','TEXT']]) {
  if (!userColumns.has(name)) db.exec(`ALTER TABLE users ADD COLUMN ${name} ${type}`);
}



const settingDefaults = {
  restaurant_name: "CRAVORA", tagline: "Cravings Made Extraordinary.",
  delivery_fee: "35", min_order: "149", free_delivery_above: "699",
  upi_id: "cravora@upi", whatsapp: "919876543210", open: "1"
};
for (const [k,v] of Object.entries(settingDefaults)) {
  db.prepare("INSERT OR IGNORE INTO settings(key,value) VALUES(?,?)").run(k,v);
}
const count = db.prepare("SELECT COUNT(*) n FROM products").get().n;
if (!count) {
  const cats = ["Burgers","Pizza","Sandwiches","Coffee","Shakes","Desserts","Sides"];
  const insertCat = db.prepare("INSERT INTO categories(name) VALUES(?)");
  cats.forEach(c => insertCat.run(c));
  const catId = n => db.prepare("SELECT id FROM categories WHERE name=?").get(n).id;
  const p = db.prepare("INSERT INTO products(category_id,name,description,price,image,veg,stock,featured) VALUES(?,?,?,?,?,?,?,?)");
  [
    ["Burgers","Classic Smash Burger","Juicy smashed patty, house sauce, lettuce and toasted brioche.",229,"https://images.unsplash.com/photo-1568901346375-23c9450c58cd?w=900",0,40,1],
    ["Burgers","Crispy Veg Burger","Golden veggie patty, crunchy lettuce and creamy herb mayo.",179,"https://images.unsplash.com/photo-1520072959219-c595dc870360?w=900",1,35,1],
    ["Pizza","Margherita Pizza","Classic mozzarella, basil and slow-cooked tomato sauce.",249,"https://images.unsplash.com/photo-1571407970349-bc81e7e96d47?w=900",1,25,1],
    ["Sandwiches","Grilled Pesto Sandwich","Toasted sourdough, basil pesto, cheese and fresh vegetables.",189,"https://images.unsplash.com/photo-1528735602780-2552fd46c7af?w=900",1,30,0],
    ["Coffee","Caramel Latte","Smooth espresso with steamed milk and caramel.",159,"https://images.unsplash.com/photo-1461023058943-07fcbe16d735?w=900",1,60,1],
    ["Coffee","Classic Cappuccino","Rich espresso topped with silky milk foam.",139,"https://images.unsplash.com/photo-1511920170033-f8396924c348?w=900",1,60,0],
    ["Shakes","Belgian Chocolate Shake","Thick chocolate shake finished with cocoa.",189,"https://images.unsplash.com/photo-1572490122747-3968b75cc699?w=900",1,25,1],
    ["Desserts","Chocolate Brownie","Warm fudgy brownie with a rich chocolate centre.",129,"https://images.unsplash.com/photo-1606313564200-e75d5e30476c?w=900",1,24,1],
    ["Sides","Peri Peri Fries","Crispy fries tossed in our signature peri peri seasoning.",119,"https://images.unsplash.com/photo-1573080496219-bb080dd4f877?w=900",1,45,0]
  ].forEach(x => p.run(catId(x[0]),...x.slice(1)));
}
const adminEmail = process.env.ADMIN_EMAIL || "admin@cravora.local";
if (!db.prepare("SELECT id FROM users WHERE email=?").get(adminEmail)) {
  const hash = bcrypt.hashSync(process.env.ADMIN_PASSWORD || "ChangeMe123!", 12);
  db.prepare("INSERT INTO users(name,email,password_hash,role) VALUES(?,?,?,'admin')")
    .run(process.env.ADMIN_NAME || "CRAVORA Admin", adminEmail, hash);
}
if (!db.prepare("SELECT id FROM coupons WHERE code='WELCOME10'").get()) {
  db.prepare("INSERT INTO coupons(code,type,value,min_order,max_uses) VALUES('WELCOME10','percent',10,299,500)").run();
}

if (process.env.NODE_ENV === "production") app.set("trust proxy", 1);
app.use(helmet({ contentSecurityPolicy: false }));
app.use(express.json({ limit: "1mb" }));
app.use(express.urlencoded({ extended: true }));
const sessionSecret = process.env.SESSION_SECRET || (process.env.NODE_ENV === "production" ? "" : "local-development-secret-change-before-deploy");
if (!sessionSecret || sessionSecret.length < 32) throw new Error("Set SESSION_SECRET to a random value at least 32 characters long.");
app.use(session({
  store: new SQLiteStore({ db: "sessions.sqlite", dir: path.dirname(dbFile) }),
  secret: sessionSecret,
  resave: false, saveUninitialized: false,
  cookie: { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", maxAge: 1000*60*60*24*7 }
}));
app.use(express.static(path.join(__dirname, "public")));
app.use("/uploads", express.static(path.join(__dirname, "uploads")));
app.use("/api/auth", rateLimit({ windowMs: 15*60*1000, limit: 30 }));
app.get("/health",(req,res)=>res.json({ok:true,service:"CRAVORA",version:"2.2.0",database:"connected"}));
app.get("/api/integrations/status",(req,res)=>res.json({razorpay:paymentReady,whatsapp:whatsappReady,whatsapp_status:whatsappStatusReady,gps:true,storage:"sqlite-persistent-volume"}));
const money = n => Math.max(0, Math.round(Number(n)||0));
const userView = u => u && ({ id:u.id, name:u.name, email:u.email, phone:u.phone, role:u.role });
const paymentReady = Boolean(process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET);
const whatsappReady = Boolean(process.env.WHATSAPP_TOKEN && process.env.WHATSAPP_PHONE_NUMBER_ID && process.env.WHATSAPP_ORDER_TEMPLATE);
const whatsappStatusReady = Boolean(process.env.WHATSAPP_TOKEN && process.env.WHATSAPP_PHONE_NUMBER_ID && process.env.WHATSAPP_STATUS_TEMPLATE);
async function sendWhatsAppTemplate(order,template,parameters){
  if(!process.env.WHATSAPP_TOKEN || !process.env.WHATSAPP_PHONE_NUMBER_ID || !template) return;
  const phone=String(order.phone||"").replace(/\D/g,"");
  const to=phone.length===10?`91${phone}`:phone;
  if(to.length<10) return;
  const payload={messaging_product:"whatsapp",to,type:"template",template:{name:template,language:{code:process.env.WHATSAPP_TEMPLATE_LANGUAGE||"en"},components:[{type:"body",parameters:parameters.map(text=>({type:"text",text:String(text)}))}]}};
  try{const r=await fetch(`https://graph.facebook.com/${process.env.WHATSAPP_API_VERSION||"v27.0"}/${process.env.WHATSAPP_PHONE_NUMBER_ID}/messages`,{method:"POST",headers:{Authorization:`Bearer ${process.env.WHATSAPP_TOKEN}`,"Content-Type":"application/json"},body:JSON.stringify(payload)});if(!r.ok)console.error("WhatsApp notification failed:",await r.text());}catch(e){console.error("WhatsApp notification error:",e.message)}
}
async function sendWhatsAppOrder(order){return sendWhatsAppTemplate(order,process.env.WHATSAPP_ORDER_TEMPLATE,[order.customer_name||"Customer",order.order_code,`₹${Number(order.total).toLocaleString("en-IN")}`]);}
async function sendWhatsAppStatus(order,status){return sendWhatsAppTemplate(order,process.env.WHATSAPP_STATUS_TEMPLATE,[order.customer_name||"Customer",order.order_code,status.replaceAll("_"," "),`₹${Number(order.total).toLocaleString("en-IN")}`]);}

const requireAuth = (req,res,next) => req.session.user ? next() : res.status(401).json({error:"Please log in to continue."});
const requireRole = role => (req,res,next) => {
  if (!req.session.user) return res.status(401).json({error:"Login required."});
  if (req.session.user.role !== role && req.session.user.role !== "admin") return res.status(403).json({error:"Not authorized."});
  next();
};
const setting = key => db.prepare("SELECT value FROM settings WHERE key=?").get(key)?.value;
// Backfill timeline entries for orders created before the CRAVORA 2.0 migration.
db.prepare("INSERT INTO order_events(order_id,status,note,created_at) SELECT o.id,o.status,'Order history imported',o.created_at FROM orders o WHERE NOT EXISTS (SELECT 1 FROM order_events e WHERE e.order_id=o.id)").run();

app.get("/api/health", (req,res)=>res.json({ok:true,service:"CRAVORA"}));
app.get("/api/settings", (req,res)=>res.json({
  restaurant_name:setting("restaurant_name"), tagline:setting("tagline"),
  delivery_fee:Number(setting("delivery_fee")), min_order:Number(setting("min_order")),
  free_delivery_above:Number(setting("free_delivery_above")), upi_id:setting("upi_id"),
  whatsapp:setting("whatsapp"), open:setting("open")==="1"
}));
app.get("/api/me", (req,res)=>res.json({user:userView(req.session.user)}));
app.post("/api/auth/register", (req,res)=>{
  const {name,email,password,phone}=req.body||{};
  if (!name || !email || !password || String(password).length<8) return res.status(400).json({error:"Name, email and a password of at least 8 characters are required."});
  try {
    const hash=bcrypt.hashSync(password,12);
    const result=db.prepare("INSERT INTO users(name,email,phone,password_hash,role) VALUES(?,?,?,?, 'customer')").run(name.trim(),email.trim().toLowerCase(),phone||"",hash);
    const u=db.prepare("SELECT * FROM users WHERE id=?").get(result.lastInsertRowid);
    req.session.user=userView(u); res.json({user:userView(u)});
  } catch(e) { res.status(409).json({error:"An account with this email may already exist."}); }
});
app.post("/api/auth/login",(req,res)=>{
  const {email,password}=req.body||{};
  const u=db.prepare("SELECT * FROM users WHERE email=? AND active=1").get(String(email||"").toLowerCase().trim());
  if(!u || !bcrypt.compareSync(password||"",u.password_hash)) return res.status(401).json({error:"Incorrect email or password."});
  req.session.user=userView(u); res.json({user:userView(u)});
});
app.post("/api/auth/logout",(req,res)=>req.session.destroy(()=>res.json({ok:true})));

app.get("/api/categories",(req,res)=>res.json(db.prepare("SELECT * FROM categories ORDER BY name").all()));
app.get("/api/products",(req,res)=>{
  const {q,category,featured}=req.query; let sql="SELECT p.*,c.name category,COALESCE(AVG(r.rating),0) rating,COUNT(r.id) review_count FROM products p LEFT JOIN categories c ON c.id=p.category_id LEFT JOIN product_reviews r ON r.product_id=p.id WHERE p.active=1"; const args=[];
  if(q){sql+=" AND (p.name LIKE ? OR p.description LIKE ?)";args.push(`%${q}%`,`%${q}%`);}
  if(category){sql+=" AND c.name=?";args.push(category);}
  if(featured==="1") sql+=" AND p.featured=1";
  sql+=" GROUP BY p.id ORDER BY p.featured DESC,p.id DESC";
  res.json(db.prepare(sql).all(...args));
});
app.get("/api/wishlist",requireAuth,(req,res)=>res.json(db.prepare("SELECT product_id FROM wishlist WHERE user_id=?").all(req.session.user.id).map(x=>x.product_id)));
app.post("/api/wishlist/:id",requireAuth,(req,res)=>{
  const id=money(req.params.id), uid=req.session.user.id;
  const exists=db.prepare("SELECT 1 FROM wishlist WHERE user_id=? AND product_id=?").get(uid,id);
  if(exists) db.prepare("DELETE FROM wishlist WHERE user_id=? AND product_id=?").run(uid,id);
  else db.prepare("INSERT OR IGNORE INTO wishlist(user_id,product_id) VALUES(?,?)").run(uid,id);
  res.json({saved:!exists});
});
app.post("/api/coupons/validate",(req,res)=>{
  const code=String(req.body.code||"").toUpperCase().trim(), subtotal=money(req.body.subtotal);
  const c=db.prepare("SELECT * FROM coupons WHERE code=? AND active=1").get(code);
  if(!c || c.uses>=c.max_uses || subtotal<c.min_order || (c.expires_at && new Date(c.expires_at)<new Date())) return res.status(400).json({error:"Coupon is invalid or its conditions are not met."});
  const discount=c.type==="percent"?Math.min(subtotal,Math.round(subtotal*c.value/100)):Math.min(subtotal,c.value);
  res.json({code:c.code,discount});
});
app.post("/api/orders",(req,res)=>{
  const {items,customer_name,phone,address,landmark,payment_method,notes,coupon}=req.body||{};
  if(!Array.isArray(items)||!items.length||!customer_name||!phone||!address) return res.status(400).json({error:"Please add items and complete your delivery details."});
  if(String(customer_name).trim().length > 100 || String(phone).replace(/\D/g, "").length < 10 || String(address).trim().length < 8) return res.status(400).json({error:"Enter a valid name, 10-digit phone number and complete delivery address."});
  if(!["COD","UPI"].includes(payment_method)) return res.status(400).json({error:"Choose COD or UPI."});
  if(setting("open")!=="1") return res.status(400).json({error:"CRAVORA is currently closed."});
  const create=db.transaction(()=>{
    let subtotal=0, lines=[];
    const quantities = new Map();
    for(const item of items){
      const id=money(item.id), qty=money(item.quantity);
      if(!id || !qty || qty > 20) throw new Error("Each item quantity must be between 1 and 20.");
      quantities.set(id,(quantities.get(id)||0)+qty);
    }
    for(const [id,qty] of quantities){
      if(qty > 20) throw new Error("You can order up to 20 of each item.");
      const p=db.prepare("SELECT * FROM products WHERE id=? AND active=1").get(id);
      if(!p || p.stock<qty) throw new Error(`"${p?.name||"An item"}" is currently unavailable in the requested quantity.`);
      subtotal+=p.price*qty; lines.push({p,qty});
    }
    if(subtotal<Number(setting("min_order"))) throw new Error(`Minimum order value is ₹${setting("min_order")}.`);
    let discount=0;
    if(coupon){
      const c=db.prepare("SELECT * FROM coupons WHERE code=? AND active=1").get(String(coupon).toUpperCase());
      if(c && c.uses<c.max_uses && subtotal>=c.min_order && (!c.expires_at||new Date(c.expires_at)>=new Date())){
        discount=c.type==="percent"?Math.round(subtotal*c.value/100):c.value;
        discount=Math.min(subtotal,discount); db.prepare("UPDATE coupons SET uses=uses+1 WHERE id=?").run(c.id);
      }
    }
    const fee=subtotal>=Number(setting("free_delivery_above"))?0:Number(setting("delivery_fee"));
    const total=subtotal+fee-discount;
    const code="CRV"+Date.now().toString().slice(-8)+Math.floor(Math.random()*90+10);
    const result=db.prepare(`INSERT INTO orders(order_code,user_id,customer_name,phone,address,landmark,subtotal,delivery_fee,discount,total,payment_method,notes)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`).run(code,req.session.user?.id||null,customer_name,phone,address,landmark||"",subtotal,fee,discount,total,payment_method,notes||"");
    const orderId=result.lastInsertRowid; db.prepare("INSERT INTO order_events(order_id,status,note) VALUES(?,?,?)").run(orderId,"placed","Order received by CRAVORA"); const insertItem=db.prepare("INSERT INTO order_items(order_id,product_id,name,quantity,unit_price,line_total,options) VALUES(?,?,?,?,?,?,?)");
    for(const l of lines){insertItem.run(orderId,l.p.id,l.p.name,l.qty,l.p.price,l.p.price*l.qty,"");db.prepare("UPDATE products SET stock=stock-? WHERE id=?").run(l.qty,l.p.id);}
    return {id:orderId,code,total};
  });
  try { const created=create();const placed=db.prepare("SELECT order_code,customer_name,phone,total FROM orders WHERE id=?").get(created.id);sendWhatsAppOrder(placed);res.json(created); } catch(e) { res.status(400).json({error:e.message||"Could not place order."}); }
});
app.get("/api/orders/mine",requireAuth,(req,res)=>{
  const orders=db.prepare("SELECT * FROM orders WHERE user_id=? ORDER BY id DESC").all(req.session.user.id);
  res.json(orders.map(o=>({...o,items:db.prepare("SELECT * FROM order_items WHERE order_id=?").all(o.id)})));
});
app.get("/api/orders/track/:code",(req,res)=>{
  const o=db.prepare("SELECT order_code,customer_name,status,payment_method,payment_status,total,created_at,updated_at,staff_id FROM orders WHERE order_code=?").get(req.params.code);
  if(!o) return res.status(404).json({error:"Order not found. Check your order reference."});
  const events=db.prepare("SELECT status,note,created_at FROM order_events WHERE order_id=(SELECT id FROM orders WHERE order_code=?) ORDER BY id").all(req.params.code);
  const staff=o.staff_id ? db.prepare("SELECT id,name,phone,vehicle_type,vehicle_number,profile_photo FROM users WHERE id=? AND role='delivery' AND active=1").get(o.staff_id) : null;
  const location=db.prepare("SELECT latitude,longitude,accuracy,created_at FROM driver_locations WHERE order_id=(SELECT id FROM orders WHERE order_code=?) ORDER BY id DESC LIMIT 1").get(req.params.code);
  res.json({...o,staff:staff||null,events,location:location||null});
});

// Driver GPS: delivery staff can publish their location only for assigned active deliveries.
app.post("/api/delivery/orders/:id/location",requireRole("delivery"),(req,res)=>{
 const id=money(req.params.id),{latitude,longitude,accuracy}=req.body||{};
 if(!Number.isFinite(Number(latitude))||!Number.isFinite(Number(longitude))||Math.abs(Number(latitude))>90||Math.abs(Number(longitude))>180)return res.status(400).json({error:"A valid GPS position is required."});
 const order=db.prepare("SELECT id,status,staff_id FROM orders WHERE id=?").get(id);
 if(!order||order.staff_id!==req.session.user.id||!["picked_up","out_for_delivery"].includes(order.status))return res.status(403).json({error:"GPS sharing is available only for your assigned active deliveries."});
 db.prepare("INSERT INTO driver_locations(order_id,staff_id,latitude,longitude,accuracy) VALUES(?,?,?,?,?) ON CONFLICT(order_id) DO UPDATE SET staff_id=excluded.staff_id,latitude=excluded.latitude,longitude=excluded.longitude,accuracy=excluded.accuracy,created_at=CURRENT_TIMESTAMP").run(id,req.session.user.id,Number(latitude),Number(longitude),Number.isFinite(Number(accuracy))?Number(accuracy):null);
 res.json({ok:true,shared_at:new Date().toISOString()});
});
// Razorpay: secrets remain server-side; client signatures are verified with HMAC-SHA256.
app.post("/api/payments/razorpay/order",async(req,res)=>{
 if(!paymentReady)return res.status(503).json({error:"Online payments are not configured yet. Add RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET to .env."});
 const code=String(req.body.order_code||"");const order=db.prepare("SELECT * FROM orders WHERE order_code=?").get(code);
 if(!order)return res.status(404).json({error:"Order not found."});
 if(order.payment_status==="paid")return res.status(409).json({error:"This order is already paid."});
 try{const response=await fetch("https://api.razorpay.com/v1/orders",{method:"POST",headers:{Authorization:"Basic "+Buffer.from(`${process.env.RAZORPAY_KEY_ID}:${process.env.RAZORPAY_KEY_SECRET}`).toString("base64"),"Content-Type":"application/json"},body:JSON.stringify({amount:Math.round(order.total*100),currency:"INR",receipt:order.order_code,notes:{order_code:order.order_code}})});const data=await response.json();if(!response.ok)throw new Error(data.error?.description||"Razorpay could not create a payment order.");db.prepare("UPDATE orders SET razorpay_order_id=?,payment_method='RAZORPAY' WHERE id=?").run(data.id,order.id);res.json({key_id:process.env.RAZORPAY_KEY_ID,razorpay_order_id:data.id,amount:data.amount,currency:data.currency,order_code:order.order_code,name:order.customer_name,phone:order.phone});}
 catch(e){res.status(502).json({error:e.message||"Payment provider is unavailable."})}
});
app.post("/api/payments/razorpay/verify",(req,res)=>{
 if(!paymentReady)return res.status(503).json({error:"Online payments are not configured."});
 const {razorpay_order_id,razorpay_payment_id,razorpay_signature}=req.body||{};if(!razorpay_order_id||!razorpay_payment_id||!razorpay_signature)return res.status(400).json({error:"Payment verification details are incomplete."});
 const crypto=require("crypto");const expected=crypto.createHmac("sha256",process.env.RAZORPAY_KEY_SECRET).update(`${razorpay_order_id}|${razorpay_payment_id}`).digest("hex");
 const a=Buffer.from(expected),b=Buffer.from(String(razorpay_signature));if(a.length!==b.length||!crypto.timingSafeEqual(a,b))return res.status(400).json({error:"Payment signature could not be verified."});
 const order=db.prepare("SELECT * FROM orders WHERE razorpay_order_id=?").get(razorpay_order_id);if(!order)return res.status(404).json({error:"Payment order not found."});
 db.prepare("UPDATE orders SET payment_status='paid',razorpay_payment_id=?,updated_at=CURRENT_TIMESTAMP WHERE id=?").run(razorpay_payment_id,order.id);db.prepare("INSERT INTO order_events(order_id,status,note) VALUES(?,?,?)").run(order.id,order.status,"Online payment verified successfully");res.json({ok:true,order_code:order.order_code});
});

// Customer address book, loyalty wallet, reviews and printable invoices.
app.get("/api/addresses",requireAuth,(req,res)=>res.json(db.prepare("SELECT * FROM customer_addresses WHERE user_id=? ORDER BY is_default DESC,id DESC").all(req.session.user.id)));
app.post("/api/addresses",requireAuth,(req,res)=>{
 const b=req.body||{}; if(!b.recipient||!b.phone||!b.address||String(b.address).trim().length<8) return res.status(400).json({error:"Recipient, phone and a complete address are required."});
 const run=db.transaction(()=>{if(b.is_default)db.prepare("UPDATE customer_addresses SET is_default=0 WHERE user_id=?").run(req.session.user.id);const r=db.prepare("INSERT INTO customer_addresses(user_id,label,recipient,phone,address,landmark,is_default) VALUES(?,?,?,?,?,?,?)").run(req.session.user.id,String(b.label||"Home").slice(0,40),String(b.recipient).slice(0,100),String(b.phone).slice(0,20),String(b.address).slice(0,500),String(b.landmark||"").slice(0,200),b.is_default?1:0);return r.lastInsertRowid;});
 res.json({id:run()});
});
app.delete("/api/addresses/:id",requireAuth,(req,res)=>{db.prepare("DELETE FROM customer_addresses WHERE id=? AND user_id=?").run(money(req.params.id),req.session.user.id);res.json({ok:true});});
app.get("/api/loyalty",requireAuth,(req,res)=>{const user_id=req.session.user.id;const points=db.prepare("SELECT COALESCE(SUM(points),0) points FROM loyalty_ledger WHERE user_id=?").get(user_id).points;const history=db.prepare("SELECT points,reason,created_at FROM loyalty_ledger WHERE user_id=? ORDER BY id DESC LIMIT 30").all(user_id);res.json({points,history,earn_rule:"Earn 1 point for every ₹100 spent on delivered orders."});});
app.get("/api/products/:id/reviews",(req,res)=>res.json(db.prepare("SELECT r.rating,r.comment,r.created_at,u.name customer FROM product_reviews r JOIN users u ON u.id=r.user_id WHERE r.product_id=? ORDER BY r.id DESC LIMIT 50").all(money(req.params.id))));
app.post("/api/products/:id/reviews",requireAuth,(req,res)=>{const rating=Number(req.body.rating),comment=String(req.body.comment||"").slice(0,800),pid=money(req.params.id);if(!Number.isInteger(rating)||rating<1||rating>5)return res.status(400).json({error:"Choose a rating from 1 to 5."});const bought=db.prepare("SELECT o.id FROM orders o JOIN order_items i ON i.order_id=o.id WHERE o.user_id=? AND i.product_id=? AND o.status='delivered' LIMIT 1").get(req.session.user.id,pid);if(!bought)return res.status(403).json({error:"Reviews are available after this item has been delivered to you."});try{db.prepare("INSERT INTO product_reviews(product_id,user_id,order_id,rating,comment) VALUES(?,?,?,?,?)").run(pid,req.session.user.id,bought.id,rating,comment);res.json({ok:true});}catch(e){res.status(409).json({error:"You have already reviewed this item for that order."});}});
const htmlEscape=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
app.get("/api/orders/:code/invoice",requireAuth,(req,res)=>{const o=db.prepare("SELECT * FROM orders WHERE order_code=? AND user_id=?").get(req.params.code,req.session.user.id);if(!o)return res.status(404).send("Invoice not found.");const items=db.prepare("SELECT * FROM order_items WHERE order_id=?").all(o.id);res.type("html").send(`<!doctype html><html><head><meta charset="utf-8"><title>CRAVORA Invoice ${htmlEscape(o.order_code)}</title><style>body{font:15px Arial;color:#34251f;max-width:760px;margin:40px auto;padding:24px}h1{letter-spacing:5px}table{width:100%;border-collapse:collapse;margin:28px 0}td,th{padding:12px;border-bottom:1px solid #ddd;text-align:left}.right{text-align:right}.muted{color:#777}@media print{button{display:none}}</style></head><body><button onclick="print()">Print / Save as PDF</button><h1>CRAVORA</h1><p class="muted">Cravings Made Extraordinary.</p><h2>Tax Invoice / Order Receipt</h2><p><b>Order:</b> ${htmlEscape(o.order_code)}<br><b>Date:</b> ${htmlEscape(o.created_at)}<br><b>Status:</b> ${htmlEscape(o.status)}</p><p><b>Bill to:</b> ${htmlEscape(o.customer_name)}<br>${htmlEscape(o.phone)}<br>${htmlEscape(o.address)} ${htmlEscape(o.landmark)}</p><table><thead><tr><th>Item</th><th>Qty</th><th class="right">Amount</th></tr></thead><tbody>${items.map(i=>`<tr><td>${htmlEscape(i.name)}</td><td>${i.quantity}</td><td class="right">₹${Number(i.line_total).toLocaleString("en-IN")}</td></tr>`).join("")}</tbody></table><p class="right">Subtotal: ₹${o.subtotal}<br>Delivery: ₹${o.delivery_fee}<br>Discount: −₹${o.discount}<br><b>Total: ₹${o.total}</b></p><p class="muted">Payment: ${htmlEscape(o.payment_method)} · ${htmlEscape(o.payment_status)}</p></body></html>`);});

app.get("/api/admin/summary",requireRole("admin"),(req,res)=>{
  const today=db.prepare("SELECT COUNT(*) n,COALESCE(SUM(total),0) revenue FROM orders WHERE date(created_at)=date('now','localtime') AND status!='rejected'").get();
  const all=db.prepare("SELECT COUNT(*) n,COALESCE(SUM(total),0) revenue FROM orders WHERE status!='rejected'").get();
  const pending=db.prepare("SELECT COUNT(*) n FROM orders WHERE status IN ('placed','accepted','preparing')").get().n;
  const low=db.prepare("SELECT COUNT(*) n FROM products WHERE active=1 AND stock<=5").get().n;
  const recent=db.prepare("SELECT * FROM orders ORDER BY id DESC LIMIT 8").all();
  res.json({today,all,pending,low,recent});
});
app.get("/api/admin/orders",requireRole("admin"),(req,res)=>{
  const rows=db.prepare("SELECT o.*,u.name staff_name FROM orders o LEFT JOIN users u ON u.id=o.staff_id ORDER BY o.id DESC LIMIT 200").all();
  res.json(rows.map(o=>({...o,items:db.prepare("SELECT * FROM order_items WHERE order_id=?").all(o.id)})));
});
app.patch("/api/admin/orders/:id",requireRole("admin"),(req,res)=>{
  const allowed=["accepted","preparing","ready","picked_up","out_for_delivery","delivered","rejected"];
  const {status,staff_id,payment_status}=req.body||{};
  if(status&&!allowed.includes(status)) return res.status(400).json({error:"Invalid order status."});
  if(staff_id && !db.prepare("SELECT id FROM users WHERE id=? AND role='delivery' AND active=1").get(staff_id)) return res.status(400).json({error:"Choose an active delivery staff member."});
  const id=money(req.params.id), existing=db.prepare("SELECT * FROM orders WHERE id=?").get(id); if(!existing)return res.status(404).json({error:"Order not found."});
  const update=db.transaction(()=>{db.prepare("UPDATE orders SET status=COALESCE(?,status),staff_id=COALESCE(?,staff_id),payment_status=COALESCE(?,payment_status),updated_at=CURRENT_TIMESTAMP WHERE id=?").run(status||null,staff_id||null,payment_status||null,id);
   if(status && status!==existing.status){db.prepare("INSERT INTO order_events(order_id,status,note) VALUES(?,?,?)").run(id,status,"Order status updated to "+status.replaceAll("_"," "));if(status==="delivered"&&existing.user_id){const pts=Math.floor(existing.total/100);if(pts>0)db.prepare("INSERT OR IGNORE INTO loyalty_ledger(user_id,order_id,points,reason) VALUES(?,?,?,?)").run(existing.user_id,id,pts,"Delivered order reward");}}
  });update();if(status&&status!==existing.status){const n=db.prepare("SELECT order_code,customer_name,phone,total FROM orders WHERE id=?").get(id);sendWhatsAppStatus(n,status)}res.json({ok:true});
});
app.get("/api/admin/products",requireRole("admin"),(req,res)=>res.json(db.prepare("SELECT p.*,c.name category FROM products p LEFT JOIN categories c ON c.id=p.category_id ORDER BY p.id DESC").all()));
app.post("/api/admin/products",requireRole("admin"),(req,res)=>{
  const {name,description,price,category_id,veg,stock,image,featured}=req.body||{};
  if(!name||money(price)<=0) return res.status(400).json({error:"Product name and valid price are required."});
  const r=db.prepare("INSERT INTO products(name,description,price,category_id,veg,stock,image,featured) VALUES(?,?,?,?,?,?,?,?)")
    .run(name,description||"",money(price),category_id||null,veg?1:0,money(stock),image||"",featured?1:0);
  res.json({id:r.lastInsertRowid});
});
app.patch("/api/admin/products/:id",requireRole("admin"),(req,res)=>{
  const p=db.prepare("SELECT * FROM products WHERE id=?").get(money(req.params.id)); if(!p)return res.status(404).json({error:"Product not found."});
  const b=req.body||{};
  db.prepare("UPDATE products SET name=?,description=?,price=?,stock=?,active=?,featured=? WHERE id=?")
    .run(b.name??p.name,b.description??p.description,money(b.price??p.price),money(b.stock??p.stock),b.active===undefined?p.active:(b.active?1:0),b.featured===undefined?p.featured:(b.featured?1:0),p.id);
  res.json({ok:true});
});
app.get("/api/admin/staff",requireRole("admin"),(req,res)=>res.json(db.prepare("SELECT id,name,email,phone,active,vehicle_type,vehicle_number FROM users WHERE role='delivery' ORDER BY name").all()));
app.post("/api/admin/staff",requireRole("admin"),(req,res)=>{
  const {name,email,password,phone,vehicle_type,vehicle_number,profile_photo}=req.body||{};
  if(!name||!email||!password||password.length<8)return res.status(400).json({error:"Name, email and password (8+ characters) are required."});
  try{db.prepare("INSERT INTO users(name,email,phone,password_hash,role,vehicle_type,vehicle_number,profile_photo) VALUES(?,?,?,?, 'delivery',?,?,?)").run(String(name).trim(),String(email).toLowerCase().trim(),String(phone||"").trim(),bcrypt.hashSync(password,12),String(vehicle_type||"").trim(),String(vehicle_number||"").trim(),String(profile_photo||"").trim());res.json({ok:true});}
  catch(e){res.status(409).json({error:"Email already exists."});}
});
app.get("/api/delivery/orders",requireRole("delivery"),(req,res)=>{
  const rows=db.prepare("SELECT * FROM orders WHERE staff_id=? ORDER BY id DESC").all(req.session.user.id);
  res.json(rows.map(o=>({...o,items:db.prepare("SELECT * FROM order_items WHERE order_id=?").all(o.id)})));
});
app.patch("/api/delivery/orders/:id",(req,res)=>{
  if(!req.session.user || !["delivery","admin"].includes(req.session.user.role))return res.status(401).json({error:"Login required."});
  const id=money(req.params.id), o=db.prepare("SELECT * FROM orders WHERE id=?").get(id);
  if(!o || (req.session.user.role==="delivery" && o.staff_id!==req.session.user.id))return res.status(404).json({error:"Assigned order not found."});
  const transitions={ready:["picked_up"],picked_up:["out_for_delivery"],out_for_delivery:["delivered"]};
  if(!transitions[o.status]?.includes(req.body.status))return res.status(400).json({error:"This delivery status update is not allowed."});
  const update=db.transaction(()=>{db.prepare("UPDATE orders SET status=?,updated_at=CURRENT_TIMESTAMP WHERE id=?").run(req.body.status,id);db.prepare("INSERT INTO order_events(order_id,status,note) VALUES(?,?,?)").run(id,req.body.status,"Delivery update: "+req.body.status.replaceAll("_"," "));if(req.body.status==="delivered"&&o.user_id){const pts=Math.floor(o.total/100);if(pts>0)db.prepare("INSERT OR IGNORE INTO loyalty_ledger(user_id,order_id,points,reason) VALUES(?,?,?,?)").run(o.user_id,id,pts,"Delivered order reward");}});update();const updated=db.prepare("SELECT order_code,customer_name,phone,total FROM orders WHERE id=?").get(id);sendWhatsAppStatus(updated,req.body.status);
  res.json({ok:true});
});
app.get("/api/admin/coupons",requireRole("admin"),(req,res)=>res.json(db.prepare("SELECT * FROM coupons ORDER BY id DESC").all()));
app.post("/api/admin/coupons",requireRole("admin"),(req,res)=>{
  const {code,type,value,min_order,max_uses}=req.body||{};
  if(!code||!["percent","flat"].includes(type)||money(value)<=0)return res.status(400).json({error:"Enter a code, type and valid value."});
  try{db.prepare("INSERT INTO coupons(code,type,value,min_order,max_uses) VALUES(?,?,?,?,?)").run(code.toUpperCase(),type,money(value),money(min_order),money(max_uses)||100);res.json({ok:true});}
  catch(e){res.status(409).json({error:"Coupon code already exists."});}
});
app.get("/api/admin/settings",requireRole("admin"),(req,res)=>{
  const out={}; db.prepare("SELECT key,value FROM settings").all().forEach(x=>out[x.key]=x.value);res.json(out);
});
app.put("/api/admin/settings",requireRole("admin"),(req,res)=>{
  const allowed=["delivery_fee","min_order","free_delivery_above","upi_id","whatsapp","open"];
  const stmt=db.prepare("INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value");
  for(const k of allowed) if(req.body[k]!==undefined)stmt.run(k,String(req.body[k]));
  res.json({ok:true});
});
app.get("/api/admin/reports",requireRole("admin"),(req,res)=>{
  const daily=db.prepare("SELECT date(created_at) day,COUNT(*) orders,COALESCE(SUM(total),0) revenue FROM orders WHERE status!='rejected' GROUP BY date(created_at) ORDER BY day DESC LIMIT 14").all();
  const popular=db.prepare("SELECT name,SUM(quantity) quantity,SUM(line_total) revenue FROM order_items GROUP BY product_id,name ORDER BY quantity DESC LIMIT 8").all();
  res.json({daily,popular});
});

app.get("/admin", (req,res)=>res.sendFile(path.join(__dirname,"public","admin.html")));
app.get("/delivery", (req,res)=>res.sendFile(path.join(__dirname,"public","delivery.html")));
app.get("*",(req,res)=>res.sendFile(path.join(__dirname,"public","index.html")));
app.listen(PORT,()=>console.log(`CRAVORA is running at http://localhost:${PORT}`));
