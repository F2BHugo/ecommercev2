# E-commerce Express + Airtable 


## 1) Prérequis
- Node.js 18+ (recommandé: 20+)
- Un compte Airtable + un **Personal Access Token**
- L'ID de votre **Base** et les **noms** (ou IDs) des tables


## 2) Schéma Airtable
Créez une base (ex: `ShopBase`) avec **4 tables**:


### Table: `Products`
- `Name` (Single line text)
- `Price` (Number, en **cents**: ex 1999 pour 19,99€)
- `Image` (Attachment) — facultatif
- `Description` (Long text) — facultatif
- `Active` (Checkbox)
- `Stock` (Number)


### Table: `Customers`
- `Email` (Email)
- `Name` (Single line text) — facultatif


### Table: `Orders`
- `OrderCode` (Single line text)
- `Customer` (Link to `Customers` — single)
- `Total` (Number, en **cents**)
- `Status` (Single select: `Pending`, `Paid`, `Cancelled`)
- `CreatedAt` (Created time)


### Table: `OrderItems`
- `Order` (Link to `Orders` — single)
- `Product` (Link to `Products` — single)
- `Quantity` (Number)
- `UnitPrice` (Number, **cents**)
- `Subtotal` (Number, **cents**)


> Vous pouvez renommer les champs, mais **gardez-les synchronisés** avec ceux attendus dans le code.


## 3) Configuration
Copiez `.env.example` vers `.env` puis remplissez:
```
AIRTABLE_TOKEN=pat_xxx
AIRTABLE_BASE_ID=app_xxx
AIRTABLE_TABLE_PRODUCTS=Products
AIRTABLE_TABLE_CUSTOMERS=Customers
AIRTABLE_TABLE_ORDERS=Orders
AIRTABLE_TABLE_ORDER_ITEMS=OrderItems
SESSION_SECRET=change-me
PORT=3000
```


## 4) Installation & lancement
```bash
npm i
npm run dev
```
Ouvrez http://localhost:3000


## 5) Roadmap (proposée)
- [ ] Intégrer Stripe pour le paiement (test)
- [ ] Gérer les stocks ( décrément au paiement )
- [ ] Authentification client
- [ ] Pages CMS (landing via Airtable)
- [ ] SEO (métas, slugs, sitemap)