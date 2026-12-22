# Price monitor

A phone-friendly web app that runs in a browser such as Safari. It shows prices for crypto tokens, gold and stocks, with common indicators (EMA, SMA, RSI, Bollinger bands, Fibonacci levels) and entry, exit and DCA levels for short, medium and long holding periods. A 4-week view gives a range of 5% either side of the last close and an 80% price range for each of the next four weeks, and shows how often each held in the past. A direction path from five indicators is kept below it for research, and so is a second opinion from a small neural network, with its own past test.

Confluence zones mark the price areas where moving averages, Fibonacci levels and swing highs or lows meet, below and above the price. Tap an earlier bar to see the zones that were known on that date. In a test on past prices, the price turned at these zones about as often as at random levels, so they are reference areas and not signals.

Drag the chart to see past prices and tap a bar for its open, high, low, close, change and indicator values. Pinch to zoom, or hold and slide to move across the bars.

For research only. This is not financial advice.

## Files

- `index.html`: the page and its styles
- `core.js`: the indicator and level maths
- `forecast.js`: the 4-week prediction and its past test
- `ml.js`: the neural network of the machine learning section, loaded when the 4-week view is opened. Trained on public domain data only: currencies (US Federal Reserve, H.10) and oil prices (US Energy Information Administration) up to December 2021
- `app.js`: price loading, the chart and the screen
- `snapshot.json`: saved prices from 14 December 2026, used when the price sources cannot be reached
- `manifest.webmanifest`, `price-monitor-icon.svg`, `price-monitor-32.png`, `price-monitor-180.png`, `price-monitor-192.png`, `price-monitor-512.png`: the app icon (green candlesticks) for bookmarks and the Home Screen

## Price sources (all free)

- Crypto: Binance spot market against USDT, no key needed
- Gold: gold-api.com spot price, with history from the PAXG gold token on Binance
- Stocks: Binance stock tokens, the USDT perpetual contracts that follow a US stock (for example NVDAUSDT), no key needed. They trade around the clock, so they can differ from the US market price, most of all while that market is closed. NVDA is on the default watchlist.
- Stocks Binance does not list: Twelve Data, with your own free key entered in the app's settings and kept on your device (the saved key is shown only by its last 4 characters). Without a key, only AAPL works this way.

History goes back up to 10 years, or as far as the source has it: Binance spot starts in August 2017, the PAXG gold token in August 2020, and newer tokens and stock contracts later. The newest bars load first and older ones follow.

The Add box suggests Binance crypto and stock markets as you type.

## Running it

There is no build step. Serve the folder with any static web server and open `index.html`. Opened from a normal web address, the app loads live prices. If the sources cannot be reached, it falls back to the saved prices and says so.
