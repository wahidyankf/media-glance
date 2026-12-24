# Browser Init Scripts

Page init scripts for the browser journeys. Each module exports one function that Playwright injects with
`page.addInitScript`, so the function runs in the page and never reads the test's own scope.

- `er-open-hold.mjs`: holds the first EventSource open and the Mermaid render gate for the ER diagram journey.
- `math-open-hold.mjs`: holds the first EventSource open and the second Mermaid render for the MathML journey.
- `image-fits-hold.mjs`: holds image fit callbacks until a journey releases them.
- `suppress-initial-open.mjs`: suppresses the initial open refresh while a journey inspects scroll state.
