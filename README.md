# HarvestLink Board: Backend API

**Overview:** REST API for HarvestLink Board, a farmgate price and post-harvest learning platform for Ghanaian farmers and buyers. Node.js, Express, PostgreSQL, JWT auth.

**Frontend repo:** https://github.com/curtissam/harvestlink-frontend  
**Deployment:** Backend (Render): https://harvestlink-backend-rrnz.onrender.com · Frontend (GitHub Pages): https://curtissam.github.io/harvestlink-frontend/

## Login details (seeded automatically on first start)
| Role | Email | Password |
|---|---|---|
| Admin | admin@example.com | password123 |
| Farmer | farmer@example.com | password123 |
| Buyer | buyer@example.com | password123 |

## Feature checklist
- ✅ Registration and login with Farmer and Buyer roles (admin is seeded)
- ✅ Profile with region, contact and preferred market; users can update it
- ✅ Sellers post produce, variety, quantity, unit price, market, availability window and freshness status
- ✅ Search and filter by produce, market/location and freshness status
- ✅ Buyers send inquiries and track Pending / Accepted / Declined; farmers accept or decline
- ✅ Post-harvest guide with search and crop/topic filter
- ✅ Admin edits or removes any listing; admin adds, edits and deletes guides
- ✅ Admin summary: active listings, inquiries placed, users by role

## Run locally
1. Install Node 18+ and PostgreSQL, then `createdb harvestlink`
2. `cp .env.example .env` and edit values
3. `npm install && npm start` (tables and demo data are created on start)

## Deploy on Render
Create a PostgreSQL instance and a Web Service from this repo. Build: `npm install`. Start: `npm start`. Set `DATABASE_URL` (internal URL), `JWT_SECRET`, and `FRONTEND_URL` (your GitHub Pages origin, no trailing slash).

## AI Accountability & Attribution Log
Fill this in honestly with your own details.

| AI tool | Task | What I modified or verified myself |
|---|---|---|
| Claude | Generated the Express/PostgreSQL API, database schema and seed data | Set up Node and PostgreSQL locally, ran the API, and tested every endpoint through the app as buyer, farmer and admin |

**Reflection (2–3 sentences):** describe one bug or design choice you resolved yourself.
My Render deployment kept failing because the app could not find the database. I worked through the logs with Claude's help and found that the Internal Database URL only works inside one region, and my database (Virginia) and web service (Ohio) were in different regions. I noticed the mismatch when the External URL showed "virginia", switched DATABASE_URL to it, redeployed and confirmed the live site loaded data. I also initially pasted the URL into the wrong field in Render's environment settings, so I learned to check key/value placement.
