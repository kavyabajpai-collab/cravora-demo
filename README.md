# CRAVORA 2.2 — Cravings Made Extraordinary.

A delivery-only cafe ordering platform with customer storefront, admin dashboard and delivery-partner portal. The premium cream-and-espresso visual identity is retained.

## Run locally

Requirements: Node.js 20+ and npm.

1. For an existing installation, extract the update ZIP directly into your current CRAVORA project folder and choose **Replace files** when Windows asks.
2. **Keep your existing `.env` file and `data` folder.** It contains your private session/admin configuration. This package deliberately does not ship that secret file.
3. If this is a fresh install, copy `.env.example` to `.env` and set a unique `SESSION_SECRET` (32+ characters), `ADMIN_EMAIL` and `ADMIN_PASSWORD`.
4. Open a terminal in this folder and run:

   ```powershell
   npm.cmd install
   npm.cmd start
   ```

5. Open http://localhost:3000

If PowerShell blocks `npm.ps1`, use `npm.cmd` as shown. Do not type `.env` assignments directly into PowerShell; edit the `.env` file.

## Portals

- Customer storefront: http://localhost:3000
- Admin dashboard: http://localhost:3000/admin
- Delivery partner: http://localhost:3000/delivery

## CRAVORA 2.2 additions

- Working refresh controls for the storefront menu, current admin tab, delivery list and order-tracking view
- Razorpay Checkout order creation and server-side signature verification; requires your Razorpay credentials
- Delivery-partner GPS sharing from the phone browser; customer tracking polls for the latest driver location and links to Google Maps
- WhatsApp Cloud API template notifications for new orders and order-status changes; requires approved Meta templates and credentials
- `/health` deployment health endpoint and a Render blueprint with persistent SQLite/session storage
- Customer account area with order history and saved delivery addresses
- Order status timeline with timestamped events
- Printable order invoice (browser Print → Save as PDF)
- CRAVORA loyalty points: 1 point per ₹100 on delivered orders
- Verified-purchase product ratings and reviews API
- Product catalogue rating/review aggregates
- Admin and delivery status changes recorded in the order timeline
- Additive SQLite schema migrations; existing users, products, orders and admin password hashes are retained

## Existing platform features

Responsive storefront, category/search, cart, customer registration/login, wishlist, server-calculated checkout, coupons, COD and Razorpay online payment selection, admin order/menu/stock/staff/coupon/settings/reports, delivery partner portal and SQLite persistence.

## Production integrations and required credentials

- **Razorpay:** set `RAZORPAY_KEY_ID` and `RAZORPAY_KEY_SECRET` in the hosting environment. Start with test-mode keys, verify the full payment flow, then switch to live keys only after merchant onboarding. The server verifies Razorpay Checkout signatures.
- **GPS:** delivery staff must sign in on a device with location permission and HTTPS, then tap **Share live GPS** while the order is picked up / out for delivery. The customer tracking view polls for the latest location. Browser GPS is not available on a non-secure public origin (localhost is permitted for development).
- **WhatsApp:** set a Meta WhatsApp Cloud API system-user token, phone number ID, and an approved template name. The order template must have three body variables: customer name, order reference, and total. For status notifications, also set `WHATSAPP_STATUS_TEMPLATE` to a separate approved template with four body variables: customer name, order reference, status, and total.
- **Hosting:** deploy with `render.yaml` or use an equivalent Node host with a persistent mounted disk. SQLite must never be placed on ephemeral server storage or shared across multiple app instances. Keep `/var/data` persistent and back it up.
- WhatsApp and Razorpay remain inactive until valid provider credentials are configured. Do not commit `.env` or provider secrets to source control.
- Reviews are accepted only for products in a customer's delivered orders.
- Loyalty points are earned on delivered orders; redemption is not enabled in this release.
- Before public launch, finish provider onboarding, configure HTTPS, persistent database storage and backups, delivery zones, tax/legal policies, business contact details and production-grade monitoring/security.

## Updating your existing local installation

1. Stop the current server with `Ctrl+C`.
2. Back up `data/cravora.sqlite` and `.env`.
3. Extract this update over your existing CRAVORA 2.0 project folder and replace the application files. **Do not replace or delete `.env` or the `data` folder.**
4. Run `npm.cmd install`, then `npm.cmd start`. The database schema changes are additive and run automatically at startup.

## Database and upgrade safety

The SQLite database is in `data/cravora.sqlite`. Back it up before making changes. This update ZIP deliberately excludes the database and `.env` so it cannot overwrite your latest orders or private credentials. For public hosting, the Render blueprint creates a persistent disk at `/var/data`; a new cloud deployment starts with its own database unless you deliberately migrate your local database backup to that disk. Render's attached persistent disks are available on paid services and pin the app to one instance; only files under the mount path persist. See [Render persistent disk documentation](https://render.com/docs/disks).


## CRAVORA 2.2 delivery workflow
- Create a delivery partner account in Admin → Delivery Team. The email and temporary password entered there are used on `/delivery`.
- Assign the delivery partner to an order in Admin → Orders.
- Move the order to `ready`; the partner can then mark it `picked_up`, then `out_for_delivery`.
- The partner must press **Share live GPS** and allow browser location access. GPS requires HTTPS on public hosting (localhost is allowed for local testing).
- Customer tracking displays the assigned partner's available name, phone, vehicle details and latest location. Location updates are visible only after the partner starts sharing.
- Refresh buttons reload server data; they do not clear database records.
