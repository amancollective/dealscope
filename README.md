<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/brand/dealscope-logo-on-dark.svg">
    <img src="assets/brand/dealscope-logo.svg" alt="Dealscope" width="300">
  </picture>
</p>

<p align="center"><b>See which rental listings are worth a second look.</b><br>Dealscope scores every listing with your own numbers (down payment, rate, running costs and what counts as a pass) and shows rent, costs, cash flow and returns line by line. It runs in your browser for free. Add the server and your own RentCast key to search areas and get rent estimates.</p>

<p align="center">
  <a href="https://amancollective.github.io/dealscope/app/"><b>Open the app</b></a> ·
  <a href="#install-it">Install it</a> ·
  <a href="#how-the-numbers-work">How the numbers work</a>
</p>

![Dealscope scoring eight made-up listings: two pass, two are close and four don't, beside a deal sheet for a duplex showing rent, running costs, mortgage and about $617 a month of cash flow.](docs/example.png)

## What it does

Finding a good rental means running numbers on dozens of listings that don't work. Dealscope gives every listing the same first pass with your numbers, so you spend your time on the few that do.

- **Your numbers.** Set your down payment, interest rate, running costs and the cash flow and return you want. Change any of them and every listing is scored again.
- **A verdict for each listing.** Passes, close (just short of a target) or doesn't pass, sorted so the best are on top.
- **Deal sheets.** Click a listing to see the rent, each cost, the mortgage and the cash flow, what it takes to buy, which targets it meets, and the highest price at which it would still pass. Print it for your lender or partner.
- **Bring your own listings.** Import a spreadsheet, such as the file Redfin gives you with **Download all** under a search, or add listings by hand. Listings without a rent use your typical rents by bedroom.
- **Or let it search** (with the server). Pull for-sale listings and rent estimates from RentCast with your own key, save a search, and get a Slack or Discord message when a new listing passes.
- **Private.** Your listings and numbers stay in your browser. Nothing is sent anywhere unless you run the server and search with it.

[Open the app](https://amancollective.github.io/dealscope/app/) and choose **Try example listings** to see it with made-up listings.

**Dealscope gives estimates, not financial advice.** Rent, taxes, insurance and repairs vary from house to house. Check every number before you make an offer.

## Install it

### Just the app

Nothing to install: [open the app](https://amancollective.github.io/dealscope/app/). Your listings are kept in that browser on that computer. Use **Download results** to keep a copy as a spreadsheet.

### With the server, for RentCast searches and alerts

You need a [RentCast API](https://www.rentcast.io/api) key. Check RentCast's site for plans and prices. Each search and each new rent estimate is one request; Dealscope stops at the monthly limit you set (50 to start with) and keeps rent estimates for 30 days so it doesn't pay for the same one twice.

**On Render:** fork this repository, then in [Render](https://render.com) choose **New**, then **Blueprint**, and pick your fork. Paste your RentCast key when Render asks for `DEALSCOPE_RENTCAST_KEY`. Saved searches are kept on a small disk, which needs one of Render's paid plans. Sign in with the `DEALSCOPE_PASSWORD` Render made for you, under **Environment**.

**With Docker:**

```bash
docker build -t dealscope .
docker run -d -p 8080:8080 -v dealscope-data:/data \
  -e DEALSCOPE_PASSWORD='choose-a-long-password' \
  -e DEALSCOPE_RENTCAST_KEY='your-rentcast-key' \
  dealscope
```

**On your own computer:** you need [Node.js](https://nodejs.org) 22 or newer.

```bash
git clone https://github.com/amancollective/dealscope.git
cd dealscope
npm start
```

Open [http://localhost:8080](http://localhost:8080), go to **Find listings** and paste your RentCast key. Saved searches only run while the server is running.

## How the numbers work

For each listing, Dealscope works out:

| Figure | How |
| --- | --- |
| Mortgage | The monthly payment on the price minus your down payment, at your rate and loan length. Principal and interest only. |
| Running costs | Either one share of rent for everything but the mortgage (35% to start with), or line by line: vacancy, management, maintenance and big repairs as shares of rent, property tax (the listing's own figure if it has one, otherwise a share of price), insurance, utilities and other. HOA fees come from the listing. |
| Cash flow | Rent minus running costs minus the mortgage, each month. |
| Cash needed | Down payment plus closing costs plus any repairs before renting. |
| Cash-on-cash | A year of cash flow divided by the cash needed. |
| Cap rate | A year of rent minus running costs (not the mortgage), divided by the price. |
| Debt service coverage | The same year of rent minus running costs, divided by a year of mortgage payments. |
| Highest price that passes | The highest price, to the nearest $1,000, at which the listing meets every target you've switched on. |

A listing **passes** when it meets every target. It's **close** when it misses only by a little: under $100 a month of cash flow, 1.5 points of cash-on-cash, half a point of cap rate or 0.1 of debt service coverage.

Rent comes from the listing (yours, from your spreadsheet, or a RentCast estimate), or else from your typical rents by bedroom. RentCast's listings have no rent, so for saved searches add your rents by bedroom under **Your numbers** before you save.

## Spreadsheets

Dealscope reads CSV files. It needs a **Price** column and recognises these headers (in any order, any case): Address, City, State, Zip, Price, Rent, Beds, Baths, Square Feet, HOA, Tax (a year), Rehab or Repairs, Property Type, URL and Notes. Redfin's download works as it is. Rows without a price are left out and counted.

**Download results** gives you every listing with its verdict and figures, ready for a spreadsheet.

## Settings (server)

| Setting | What it does |
| --- | --- |
| `DEALSCOPE_PASSWORD` | The password. Needed on any server. Without it, the server only answers on the computer it runs on. |
| `DEALSCOPE_RENTCAST_KEY` | Optional. Your RentCast key, instead of entering it in the app. |
| `DEALSCOPE_SECRET` | Optional. Signs your sign-in cookie. Set a long random value so sign-ins survive restarts. |
| `DEALSCOPE_DATA_DIR` | Where the server keeps saved searches and settings. Default `./data`. |
| `DEALSCOPE_TRUST_PROXY` | Set to `1` behind a proxy such as Render's. |
| `PORT`, `HOST` | Where to listen. Default `127.0.0.1:8080`; use `HOST=0.0.0.0` on a server. |

The RentCast key is kept in `config.json` in the data folder, readable only by the account running Dealscope. It's never sent to the browser.

## Making changes

```bash
npm test     # the calculations, spreadsheets, RentCast (pretend), saved searches and sign-in
```

The arithmetic is in `site/lib/calc.js`, used by both the app and the server. See [CONTRIBUTING.md](CONTRIBUTING.md).

## Want help?

Dealscope is made by **Aman Dudeja**. If you'd like it set up for your investing, or a fractional CFO to look at the numbers behind your portfolio, get in touch at **[amandudeja.com](https://amandudeja.com)**.

## Licence

Dealscope is released under the [MIT licence](LICENSE). You can use it, change it and build it into your own product, including a paid one. We chose MIT because a deal calculator is most useful when anyone can check the arithmetic and adapt it to how they invest.

The fonts are under the SIL Open Font Licence (see [site/fonts](site/fonts/README.md)). The listings in the examples are made up. RentCast and Redfin are trademarks of their owners, and Dealscope isn't connected with them. The Dealscope name and logo identify this project; see [docs/brand.md](docs/brand.md) for how to use them.

## Contributing

Bug reports, ideas and fixes are welcome, especially from people using Dealscope on real deals. Start with [CONTRIBUTING.md](CONTRIBUTING.md).
