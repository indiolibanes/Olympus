# Stage 3 D7 pinned visual qualification

Start: `507f3f6a42ab9166392aef9879650cf3b96aba11`, main `605c672`.

The full visual verifier reached comparison in the OCI image pinned by
`ui-safety-net.yml`. The environment matched Playwright 1.63.0, Chromium
153.0.8010.12 and the reference fonts. It reported two desktop Meu Drive
differences, during loading and error. The other 97 records match, including
both redirects. Each difference affects 56 pixels in the rail border and a
status dot. Scroll and measured DOM geometry match. An exact-main control
matches the reference across all 12 Drive captures and both redirects.
Both differences reproduce in a targeted candidate run.

Disposable builds isolated the trigger to the Activity mount work. Restoring
the old Activity controller restored both references. The same result was
obtained while keeping the new controller and skipping the projection clear
on the initial empty-to-account transition. That transition has no previous
account projection to clear. A switch away from an existing account still
clears it synchronously, before refreshing. The fixture, oracle and screenshot
reference are retained.
