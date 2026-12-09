// The join page (apps/join), where an invite link is accepted in the browser: served here as Vercel serves it (every
// path that's no file gets index.html), its cloud the local one, and opened in a browser window of a test's app, apart
// from the app's own window.
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");

const PAGE = path.join(__dirname, "..", "..", "..", "join");

/** Serves the join page, its cloud `cloud` (never the hosted one): its address, and how to stop it. */
function serveJoinPage(cloud) {
  const html = fs.readFileSync(path.join(PAGE, "index.html"), "utf8").replace(/const CLOUD = \{[^}]*\};/, `const CLOUD = ${JSON.stringify({ url: cloud.url, key: cloud.key })};`);
  if (!html.includes(JSON.stringify(cloud.url))) throw new Error("The join page's cloud couldn't be pointed at the local one.");
  const server = http.createServer((request, response) => {
    const file = path.join(PAGE, path.basename(new URL(request.url ?? "/", "http://x").pathname));
    if (file.endsWith(".png") && fs.existsSync(file)) {
      response.writeHead(200, { "content-type": "image/png" });
      fs.createReadStream(file).pipe(response);
      return;
    }
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    response.end(html);
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve({ address: `http://127.0.0.1:${server.address().port}`, stop: () => server.close() })));
}

/** Opens `url` in a new browser window of `app` (hidden): its page. */
async function browse(app, url) {
  const opened = app.waitForEvent("window");
  await app.evaluate(({ BrowserWindow }, address) => void new BrowserWindow({ show: false, width: 900, height: 700 }).loadURL(address), url);
  const page = await opened;
  await page.waitForLoadState();
  return page;
}

/** Signs in on the join page showing with a code emailed to `email` (`codeFor` finds it), which joins the org. */
async function joinOnPage(page, email, codeFor) {
  await page.getByLabel("Email").fill(email);
  await page.getByRole("button", { name: "Email me a code" }).click();
  await page.getByLabel("Code").fill((await codeFor(email)) ?? "");
  await page.getByRole("button", { name: "Join", exact: true }).click();
}

module.exports = { serveJoinPage, browse, joinOnPage };
