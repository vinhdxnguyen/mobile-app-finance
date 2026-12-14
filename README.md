# Price monitor

A phone-friendly web app that runs in a browser such as Safari. It shows prices for crypto tokens, gold and stocks, with common indicators (EMA, SMA, RSI, Bollinger bands, Fibonacci levels) and entry, exit and DCA levels for short, medium and long holding periods.

For research only. This is not financial advice.

## Files

- `index.html`: the page and its styles
- `core.js`: the indicator and level maths
- `app.js`: price loading, the chart and the screen
- `snapshot.json`: saved prices from 14 December 2026, used when the price sources cannot be reached

## Price sources (all free)

- Crypto: Binance public market data, no key needed
- Gold: gold-api.com spot price, with history from the PAXG gold token on Binance
- Stocks: Twelve Data. The demo key covers AAPL only. Other stocks need your own free key, entered in the app's settings and kept on your device

## Running it

There is no build step. Serve the folder with any static web server and open `index.html`. Opened from a normal web address, the app loads live prices. If the sources cannot be reached, it falls back to the saved prices and says so.
