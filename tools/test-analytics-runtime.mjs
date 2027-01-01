import { readFileSync } from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";

const code = readFileSync(new URL("../script.js", import.meta.url), "utf8");
function boot(origin, pathname, withFrame = false) {
  const handlers = {};
  const documentHandlers = {};
  const appended = [];
  const frame = { contentWindow: {} };
  const window = {
    location: { origin, pathname },
    addEventListener(name, fn) { handlers[name] = fn; }
  };
  const document = {
    addEventListener(name, fn) { documentHandlers[name] = fn; },
    createElement() { return {}; },
    head: { append(el) { appended.push(el); } },
    querySelector(selector) { return withFrame && selector === "iframe.game-frame" ? frame : null; }
  };
  vm.runInNewContext(code, { window, document, URL });
  return { window, handlers, documentHandlers, appended, frame };
}
const dev = boot("http://localhost:8000", "/games/new-game/play.html");
assert.equal(dev.appended.length, 0);
assert.equal(dev.window.dataLayer, undefined);
const site = boot("https://jns-network.github.io", "/games/new-game/play.html");
assert.equal(site.appended.length, 1);
assert.ok(site.appended[0].src.includes("googletagmanager.com"));
const config = site.window.dataLayer.find(x => x[0] === "config");
assert.equal(config[2].game_id, "new-game");
assert.equal(config[2].allow_google_signals, false);
assert.equal(config[2].allow_ad_personalization_signals, false);
for (const event of ["game_start", "game_end", "game_clear"]) site.window.trackJnsGameEvent(event);
site.window.trackJnsGameEvent("unsupported");
const events = [...site.window.dataLayer].filter(x => x[0] === "event");
assert.equal(events.length, 3);
assert.ok(events.every(x => x[2].game_id === "new-game"));
site.documentHandlers.click({target:{closest(){return {dataset:{},hasAttribute(name){return name === "data-game-share";},origin:"https://x.com"};}}});
assert.equal(site.window.dataLayer.at(-1)[1], "game_share_click");
const wrapped = boot("https://jns-network.github.io", "/games/neutron-escape/play.html", true);
wrapped.handlers.message({source: {}, origin:"null", data:"game_start"});
wrapped.handlers.message({source: wrapped.frame.contentWindow, origin:"https://example.com", data:"game_start"});
wrapped.handlers.message({source: wrapped.frame.contentWindow, origin:"null", data:"unsupported"});
assert.equal(wrapped.window.dataLayer.filter(x => x[0] === "event").length, 0);
wrapped.handlers.message({source:wrapped.frame.contentWindow,origin:"null",data:"game_start"});
assert.equal(wrapped.window.dataLayer.filter(x => x[0] === "event").length, 1);
const home = boot("https://jns-network.github.io", "/");
assert.equal(home.window.dataLayer.find(x=>x[0]==="config")[2].game_id, undefined);
console.log("Offline runtime tests passed (no network requests sent).");
