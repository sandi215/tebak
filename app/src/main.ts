// Tebak — entry point. Polyfills MUST load first (Buffer for the Solana
// SDKs), then the app is imported dynamically so nothing else runs before
// the polyfill is in place.
import "./polyfills";
import "./style.css";

void import("./app").then(({ startApp }) => startApp());
