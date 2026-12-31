# Arcade Booking — Feature Guide

This document lists the features that are **already implemented** in the Arcade Booking project, grouped by who uses them and by module. Use it to get a picture of what the product does today.

Arcade Booking is a venue booking system for arcade machine play and party packages. Customers book on the public website. Front-desk staff and admins run the venue from the admin portal. Both websites talk to the same backend through one API gateway.

## Where to open it locally

| Surface | URL | Who uses it |
|---|---|---|
| Public website | `http://localhost:3001` | Customers and visitors |
| Admin / staff portal | `http://localhost:3000` | Admin, managers, front-desk staff |
| API gateway | `http://localhost:4000` | Both websites |

Local sign-in examples:

- Admin: Staff ID `ADMIN` / password `Test@123`
- Front desk: Staff ID `EMP-002` / password `Test@123`
- Customer: mobile `9999990001` with OTP on the public site

---

## 1. Who can do what

| Role | How they sign in | What they use |
|---|---|---|
| Visitor | No login | Browse locations, games, parties, reviews |
| Customer | Mobile OTP on the public site | Book, pay, manage bookings, rewards, profile |
| Guest (walk-in) | Created by staff from a mobile number | Exists as a customer record; cannot log in online until OTP upgrade |
| Staff / front desk | Staff ID + password | Modules granted by menu rights; venue-scoped work |
| Manager | Staff ID + password, designation Venue Manager or Admin | Staff operations for assigned venues |
| Admin | Staff ID + password | Full admin modules, users, groups, menus, offers, loyalty settings |

Staff venue scope:

- **Admin** can work across all venues.
- **Staff** can only see and book venues they are assigned to.

Menu rights are assigned to a user group. After login, staff see only the menus granted to their group. Login roles (`ADMIN`, `STAFF`, `CUSTOMER`) still decide portal and API access.

---

## 2. Public website (customer)

### 2.1 Browse without login

- **Home** — venue highlights and links to book, locations, games, and parties.
- **Locations** — list of venues, filter by city, venue detail with hours, rooms, and public reviews.
- **Games** — machine list with hourly pricing and public reviews.
- **Parties** — party types and package booking entry.
- **Public reviews** — approved ratings and comments on games, venues, and party types.

### 2.2 Customer login

- Sign in or register with a **10-digit Indian mobile number** and OTP.
- New customers enter a name when the OTP is sent.
- In local/dev, the OTP is shown on screen or in the identity service console. Real SMS is not connected yet.
- Existing email/password customer accounts can still sign in as a fallback.
- After a walk-in guest later verifies the same mobile with OTP, that **same account** becomes a registered, verified customer. Booking history stays on that account.

### 2.3 Machine booking

On **Book**, the customer chooses the **Machine** tab:

1. Pick a machine.
2. Pick start time and duration (30 / 60 / 90 / 120 minutes).
3. See the live lane total, including promotions, coupon, and GST.
4. Sign in with OTP if needed.
5. Pay with Razorpay (or simulated checkout in local setups without Razorpay keys).

Coupons and automatic promotions can apply. Loyalty point redemption is **not** offered on machine checkout.

### 2.4 Party booking

On **Book** or a party page, the customer uses a stepper:

**Location → Package → Guests → Date & Time → Extras → Details → Review → Pay**

Implemented party behavior:

- Venue, package, guest count, date, and start time.
- Optional add-ons.
- Availability calendar and time slots.
- A short hold on the chosen slot while reviewing and paying.
- Coupon code and loyalty point redemption on review.
- GST breakdown before payment.
- OTP required to claim the hold and pay.
- Razorpay checkout after the booking is created.

### 2.5 My bookings and account

After login, the customer can:

- List their bookings and filter by type, status, and dates.
- Open a booking, see bill, payments, documents, and history.
- Pay or retry payment if the booking is still pending or failed.
- Reschedule a confirmed booking within the cutoff rules. Party reschedule can change package, guests, and add-ons. Extra amount is collected if the new price is higher.
- Request cancellation with a reason. Cutoff hours and refund policy come from booking rules.
- Download bills and credit notes (HTML receipt and PDF).
- Leave a review after the visit is completed (stars, text, and optional photos/video/PDF).
- View loyalty points, tier progress, birthday reward, and points history.
- Edit profile name and email. Changing mobile requires a new OTP.

---

## 3. Admin and staff portal

Staff and admin sign in at `/login` with **Staff ID and password**. After login they land on the **Modules** launcher. Opening a module shows only that module’s menus. The sidebar is built from the menus granted to their group.

### 3.1 Command Center

Route: `/admin/dashboard`

Shows operational snapshot: gateway health, player count, active machines, booking count, loyalty summary, and utilization.

### 3.2 Walk-in Booking

Route: `/admin/walk-in`

Front-desk staff create bookings for customers who arrive in person.

Customer step:

1. Type the mobile number. Matching customers appear as staff type.
2. Select an existing customer. Details show name, mobile, guest/registered status, verification, reward points, and pending payments.
3. If a full 10-digit number has no match, click **Add**, enter a name, and create a **GUEST** account (`mobile not verified`, no OTP).
4. Inactive customers cannot be booked.

Then choose **Machine** or **Party**, using the same style as the public website.

**Machine walk-in**

- Two-column Book + Lane total layout.
- Machine, start, duration, coupon.
- Promotions and coupons apply. Loyalty redemption is not used on machine walk-in.
- GST shown on the lane total.
- After the pending booking is created, Razorpay checkout opens on the staff screen. Staff can retry if payment is closed or fails.

**Party walk-in**

- Stepper: Location → Package → Guests → Date & Time → Extras → Review.
- Staff only see venues they are allowed to book.
- Add-ons are optional.
- Coupon and loyalty redemption can apply on review.
- GST shown on review.
- Same Razorpay pay / retry flow as machine walk-in.

The booking belongs to the **customer**. The staff JWT only authorizes the desk user.

### 3.3 All Bookings

Route: `/admin/bookings`

Admin and staff use this list to operate existing bookings. The **+ New** button is not on this page; new desk bookings are created from Walk-in Booking.

List columns:

- Actions
- User name
- Mobile number
- Bill no (bill number if a bill was issued, otherwise booking number)
- Booking date and time
- Package / machine
- Status

Filters: user name or mobile, package/machine, status, add-on, from/to dates.

From the list and Details, staff can:

- Open full booking details (booking number, booked-on time, duration, guests, amounts, tax, payments, refunds, receipts).
- Pay or retry a pending booking.
- Approve or reject a cancellation request.
- Complete a visit so the customer can review it.
- Open bills and credit notes.
- See reschedule history.
- Delete unpaid bookings when menu rights allow.

Staff see bookings according to venue scope.

### 3.4 Catalog and party setup

| Page | Route | What it manages |
|---|---|---|
| Catalog | `/admin/catalog` | Machines, status, and pricing |
| Venues | `/admin/venues` | Venues, slug, rooms, hours, blackouts, venue packages, venue add-on overrides |
| Party types | `/admin/party-types` | Party type list used on the public site |
| Inclusions | `/admin/inclusions` | Items included in packages |
| Package defaults | `/admin/package-defaults` | Global package templates |
| Add-ons | `/admin/addons` | Add-on categories and items (price, sizes, toppings) |
| Booking rules | `/admin/booking-rules` | Hold minutes, payment grace, min guests, slot size, cancellation and reschedule cutoffs, refund policy |
| Tax settings | `/admin/tax-settings` | GST on/off, rates, inclusive/exclusive, state, gateway fee/tax |

Venue hours are used for **customer booking availability**. Staff shift times are scheduled separately and are not required to follow those customer hours.

### 3.5 Offers: coupons and promotions

Route: `/admin/coupons`

- **Coupons** — codes customers or staff can apply. Targeting can include venue, package, add-on, customer, weekday, and booking kind. Limits and stacking rules are supported.
- **Promotions** — automatic discounts with no code.
- **Report** — usage, discounts, unused and expired offers.

Offers apply on public checkout and walk-in quotes.

### 3.6 Loyalty

Route: `/admin/loyalty`

- Program overview and reports (issued, redeemed, outstanding, pending).
- Earn rules and redeem rules.
- Tiers.
- Automatic rewards list (for example birthday).
- Customer lookup by email, points history, and admin point adjustments.

Customers earn points from bookings. They can redeem points on **party** checkout (public site and walk-in).

### 3.7 Reviews

Route: `/admin/reviews`

Staff moderate customer reviews: filter, approve, hide, or reject, and view uploaded media. Only approved reviews appear on the public site.

### 3.8 Analytics

Route: `/admin/analytics`

Tabs: Overview, Revenue, Bookings, Performance, Demand.

Reports include booking counts, revenue, GST splits, discounts, refunds, venue and package performance, utilization, and peak demand. Date presets and **Excel export** are available.

### 3.9 Notifications

Route: `/admin/notifications`

Shows the email delivery log for booking, payment, cancellation, and loyalty events. Local Docker uses Mailhog to catch those emails.

SMS and WhatsApp confirmations are not implemented.

### 3.10 Users, groups, menus

| Page | Route | What it does |
|---|---|---|
| Users | `/admin/users` | List and manage accounts. Shows Staff ID and mobile. Filter by name, Staff ID, email, mobile, group. |
| User groups | `/admin/user-groups` | Custom groups and which modules a group can open |
| Module Master | `/admin/module-master` | Create and update modules with icon, name, and description |
| Module Assignment | `/admin/module-assignment` | Assign a default module and extra modules to a user group |
| Menus | `/admin/menus` | Menu labels, module, description, URLs, order, parent/child |
| Menu rights | `/admin/menu-rights` | All / Add / Delete / Edit / Details per menu for a user group |

Admin registration is not offered on the admin login screen. Staff accounts are created through Users or Staff directory.

### 3.11 Staff management

| Page | Route | What it does |
|---|---|---|
| Staff dashboard | `/admin/staff` | Absences, late arrivals, leave, pending corrections/swaps/leave/tasks, upcoming shifts |
| Directory | `/admin/staff/directory` | Create and edit staff profiles, photo, employee code / Staff ID, login |
| Assignments | `/admin/staff/assignments` | Primary and secondary venue assignment |
| Shifts | `/admin/staff/shifts` | Shift templates, default shifts, assign a custom date or custom week, cancel shifts, shift-swap requests |
| Leave | `/admin/staff/leave` | Staff request leave; manager approve or reject |
| Attendance | `/admin/staff/attendance` | Check-in / check-out, summaries, correction requests |
| Tasks | `/admin/staff/tasks` | Assign and update venue tasks |
| My staff | `/admin/staff/me` | The signed-in staff member’s own profile and shifts |

Staff rules in the product:

- Maximum 12 hours per day.
- Check-in can start 15 minutes before the shift.
- Late grace is 15 minutes.
- Managers see staff data for their assigned venues. Admin designation sees all venues.

---

## 4. Shared booking, payment, and billing behavior

These rules apply across the public site and the admin portal.

### Booking types

- **Machine booking** — one machine, start time, duration.
- **Party booking** — venue, package, guests, date/time, optional add-ons.

### Statuses used in the product

Pending payment, confirmed, payment failed, expired, completed, cancelled.

### Pricing

- Server-calculated quotes. The browser does not invent the payable amount.
- Promotions, coupons, and (for parties) loyalty discounts.
- GST from tax settings, stored as a snapshot on the booking.
- Bills look like `2026-27/0002/BILL02`. Booking numbers look like `2026-27/0009`.

### Payments

- Razorpay checkout when Razorpay keys are configured.
- Simulated checkout when keys are absent (local/dev).
- Failed or closed checkout can be retried while the booking is still pending.
- Payment capture confirms the booking and issues a bill.

### Holds and availability

- Party slots are held for a short time while the customer or staff reviews and pays.
- Machine times are checked against the machine calendar so the same machine is not double-booked.

### Cancellation

- Customer or staff can request cancellation.
- Booking rules decide cutoff hours, auto vs approval mode, and fee/refund amount.
- Staff approve or reject pending requests from All Bookings.
- Refunds are recorded and credit notes can be issued. Paying the refund back through Razorpay is not fully built.

### Reschedule

- Customers can reschedule from My bookings, within cutoff rules.
- Admin Details shows reschedule history.
- Admin does not currently have a screen to start a reschedule.

### Guest to registered customer

1. Staff create a walk-in guest from mobile + name.
2. Guest cannot sign in on the public site.
3. Later, the same mobile completes OTP on the public site.
4. The same account becomes registered and mobile-verified. Past bookings remain.

---

## 5. Backend services behind the features

Each service owns its own database. The websites never talk to a service database directly.

| Service | Features it supports |
|---|---|
| Identity | Customer OTP, staff ID login, users, groups, menus, menu rights, modules, guest customers, customer search |
| Catalog | Machines, pricing, venues, party types, packages, inclusions, add-ons, booking rules, tax settings |
| Booking | Machine and party bookings, quotes, holds, coupons, promotions, cancellations, reschedule, bills, reviews |
| Payment | Razorpay / simulated checkout, payment confirm, refund records |
| Inventory | Machine calendar and slot reservation |
| Loyalty | Points, tiers, earn/redeem, rewards, customer loyalty dashboard |
| Staff | Profiles, venue assignment, shifts, leave, attendance, tasks, venue scope |
| Notification | Email sending and delivery log |
| Analytics | Overview, revenue, booking, utilization, and demand reports |
| API gateway | Login token checks, role gates, routing `/api/{service}` to each service |

Local Docker also runs PostgreSQL, Redis, Kafka, and Mailhog.

---

## 6. Features not built yet

These items are listed as remaining work. They are **not** part of the current product:

- Real SMS OTP delivery
- Email / SMS / WhatsApp confirmation suite beyond the current email log
- POS product sales (food, drinks, credits, merchandise)
- Split payments, cash, and shift cash reconciliation
- Partial prepaid / pay-on-arrival settlement
- Guest-count changes after a booking is already made
- Full refund payout and refund-approval workflow
- Waitlist for fully booked slots
- Multiple contact persons on a party booking
- Gift cards and stored-value cards
- Customer CRM (notes, segmentation, spend reports)
- Machine maintenance dashboard
- Admin screens for starting a reschedule, booking check-in, games catalog, and loyalty reward create/edit
- Support tickets and full admin audit log for every change

Walk-in Booking covers desk **booking and Razorpay payment**. It does not include a POS cart or extra product sales.

---

## 7. Quick map of main screens

**Public site**

- `/` Home
- `/locations` and `/locations/:slug`
- `/games`
- `/parties` and `/parties/:code`
- `/book`
- `/login`
- `/account/bookings`, `/account/rewards`, `/account/profile`

**Admin portal**

- `/login` Staff ID
- `/admin/modules`
- `/admin/module-master`
- `/admin/module-assignment`
- `/admin/dashboard` Command Center
- `/admin/walk-in` Walk-in Booking
- `/admin/bookings` All Bookings
- `/admin/catalog`, `/admin/venues`, party setup pages
- `/admin/coupons`, `/admin/loyalty`, `/admin/reviews`
- `/admin/analytics`, `/admin/notifications`
- `/admin/users`, `/admin/user-groups`, `/admin/menus`, `/admin/menu-rights`, `/admin/module-master`, `/admin/module-assignment`
- `/admin/staff` and staff sub-pages
