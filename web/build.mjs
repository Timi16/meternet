// Bundles the browser pages into public/dist. The MeterNet node's address is
// baked in at build time; override with BOX_ADDR / BOX_PUBKEY / CKB_RPC.
//
//   demo.js   the Meter (index.html); fiber-js and hls.js load as separate
//             chunks after the page is shown, so it appears at once
//   board.js  the Board (dashboard.html); no wallet, small
//   spike.js  the connection test (spike.html)
//   portal.js the hotspot box's portal (portal.html); its Fiber node comes
//             from the box at runtime, not from these build-time values
import * as esbuild from "esbuild";

const env = {
  BOX_ADDR:
    process.env.BOX_ADDR ??
    "/dns4/fiber.162-35-37-143.sslip.io/tcp/443/wss/p2p/Qmbs8WRZ5yttZSvzqvqpkynXUC9niS9FeTN6sRdhgnucGq",
  BOX_PUBKEY: process.env.BOX_PUBKEY ?? "02e65a781550491003c2102bc42294c81e358e266a6b5b477a4415bda4e9f64371",
  CKB_RPC: process.env.CKB_RPC ?? "https://testnet.ckbapp.dev/",
};

await esbuild.build({
  entryPoints: ["src/demo.ts", "src/board.ts", "src/spike.ts", "src/portal.ts"],
  outdir: "public/dist",
  bundle: true,
  splitting: true,
  format: "esm",
  target: "es2022",
  minify: true,
  sourcemap: true,
  chunkNames: "chunks/[name]-[hash]",
  define: Object.fromEntries(Object.entries(env).map(([k, v]) => [`__${k}__`, JSON.stringify(v)])),
  logLevel: "info",
});
