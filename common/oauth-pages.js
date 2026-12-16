// ── HTML pages shown during the OAuth sign-in (HTTP transport) ─────────────
//
// Sign-in itself happens on Freedcamp's consent screen. This server only
// renders two small pages: a confirmation step for redirect destinations that
// are not a known MCP client, and a plain error page for broken callbacks.

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

const STYLE = `
      body { font-family: system-ui, sans-serif; background: #f6f7f9; margin: 0; display: flex; justify-content: center; padding: 3rem 1rem; }
      main, form { background: #fff; padding: 2rem; border-radius: 12px; box-shadow: 0 2px 12px rgba(0,0,0,.08); max-width: 26rem; width: 100%; }
      h1 { font-size: 1.25rem; margin: 0 0 .5rem; }
      p { color: #555; font-size: .9rem; }
      button { margin-top: 1.5rem; width: 100%; padding: .65rem; border: 0; border-radius: 8px; background: #2563eb; color: #fff; font-size: 1rem; font-weight: 600; cursor: pointer; }
      .client { background: #f1f5f9; border-radius: 8px; padding: .7rem .8rem; font-size: .85rem; color: #334155; margin-top: 1rem; overflow-wrap: anywhere; }
      .warn { background: #fffbeb; border: 1px solid #f59e0b; color: #78350f; border-radius: 8px; padding: .7rem .8rem; font-size: .85rem; margin-top: 1rem; }`;

export function escapeHtml(s) {
    return String(s)
        .replaceAll("&", "&amp;")
        .replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;")
        .replaceAll('"', "&quot;")
        .replaceAll("'", "&#39;");
}

/** Human-readable redirect destination: the host for web URLs, otherwise the scheme. */
export function describeRedirect(uri) {
    try {
        const u = new URL(uri);
        if (u.protocol === "http:" || u.protocol === "https:") {
            return LOOPBACK_HOSTS.has(u.hostname) ? "an app on this computer (localhost)" : u.host;
        }
        return `an app on this device (${u.protocol}//)`;
    } catch {
        return String(uri);
    }
}

// Never framed (clickjacking), cached, or leaked via Referer.
function sendHtml(res, status, html) {
    res.status(status);
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Content-Security-Policy", "frame-ancestors 'none'");
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.send(html);
}

function page(title, body) {
    return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>${escapeHtml(title)}</title>
    <style>${STYLE}
    </style>
  </head>
  <body>
    ${body}
  </body>
</html>`;
}

/**
 * Confirmation step shown before sending the user to Freedcamp when the
 * application's redirect destination is not a known MCP client.
 * @param {object} res express response
 * @param {{ clientName: string, redirectUri: string, fields: Record<string, string> }} view
 *   fields are re-posted as hidden inputs (the original request + confirm token)
 */
export function renderConfirmPage(res, { clientName, redirectUri, fields, unverified = true }) {
    const destination = escapeHtml(describeRedirect(redirectUri));
    const hiddenInputs = Object.entries(fields)
        .map(([k, v]) => `<input type="hidden" name="${escapeHtml(k)}" value="${escapeHtml(v)}">`)
        .join("\n      ");
    sendHtml(
        res,
        200,
        page(
            "Connect Freedcamp",
            `<form method="post" autocomplete="off">
      <h1>Connect your Freedcamp account</h1>
      <div class="client">
        <div><strong>${escapeHtml(clientName)}</strong> <em>(name provided by the application)</em> is requesting full access to your Freedcamp account.</div>
        <div style="margin-top:.4rem">After you sign in with Freedcamp, you will be sent to: <strong>${destination}</strong></div>
      </div>
      ${
          unverified
              ? `<div class="warn"><strong>Warning: unverified application.</strong> Your access will be handed to
         <strong>${destination}</strong>, which is not a known MCP client. Only continue if you started
         this connection yourself from an app you trust.</div>`
              : `<p>Only continue if you started this connection yourself.</p>`
      }
      ${hiddenInputs}
      <button type="submit">Continue to Freedcamp</button>
    </form>`
        )
    );
}

/** Plain error page for callbacks that cannot be redirected back to an application. */
export function renderErrorPage(res, status, message) {
    sendHtml(
        res,
        status,
        page(
            "Freedcamp sign-in",
            `<main>
      <h1>Sign-in could not be completed</h1>
      <p>${escapeHtml(message)}</p>
      <p>Go back to your application and start the connection again.</p>
    </main>`
        )
    );
}
