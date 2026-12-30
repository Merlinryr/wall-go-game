/** Gathers both built apps into `cloudflare/dist`, the static assets of the Worker. */
import { cpSync, rmSync, writeFileSync } from "node:fs";
import { basename } from "node:path";
import { fileURLToPath } from "node:url";

const at = (path: string) => fileURLToPath(new URL(`../${path}`, import.meta.url));
const dist = at("cloudflare/dist");

rmSync(dist, { recursive: true, force: true });
cpSync(at("apps/screen/dist"), dist, { recursive: true, filter: (file) => basename(file) !== "table.html" });
cpSync(at("apps/phone/dist"), `${dist}/phone`, { recursive: true });
writeFileSync(`${dist}/_headers`, `/*
  X-Content-Type-Options: nosniff
  Referrer-Policy: strict-origin-when-cross-origin

/assets/*
  Cache-Control: public, max-age=31536000, immutable

/phone/assets/*
  Cache-Control: public, max-age=31536000, immutable
`);
