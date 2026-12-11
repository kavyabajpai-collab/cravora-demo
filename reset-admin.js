
require("dotenv").config();

const path = require("path");
const Database = require("better-sqlite3");
const bcrypt = require("bcryptjs");

const dbPath = path.resolve(
  __dirname,
  process.env.DATABASE_FILE || "./data/cravora.sqlite"
);

const db = new Database(dbPath);

const email = (
  process.env.ADMIN_EMAIL || "admin@cravora.local"
).trim().toLowerCase();

const password = process.env.ADMIN_PASSWORD;

if (!password || password.length < 8) {
  throw new Error("Set a password of at least 8 characters in .env");
}

const user = db.prepare(
  "SELECT id FROM users WHERE lower(email) = ?"
).get(email);

const hash = bcrypt.hashSync(password, 12);

if (user) {
  db.prepare(
    "UPDATE users SET password_hash = ?, role = 'admin', active = 1 WHERE id = ?"
  ).run(hash, user.id);

  console.log("Admin password reset successfully!");
} else {
  db.prepare(
    "INSERT INTO users (name, email, password_hash, role) VALUES (?, ?, ?, 'admin')"
  ).run("CRAVORA Admin", email, hash);

  console.log("Admin account created successfully!");
}

db.close();
