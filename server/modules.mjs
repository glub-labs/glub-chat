// The client is many small ES modules, and the browser asks about every one of them on
// every visit ("has this changed?"), a few at a time. So the page tells it more:
//
//   - an import map gives each module an address carrying a fingerprint of its content
//     (/js/core/time.js -> /js/core/time.js?h=1a2b3c4d5e). A file that has not changed keeps
//     its address, so the browser's own copy is used without asking; a changed one gets a
//     new address, so a deploy still reaches everybody on their next load.
//   - those fingerprinted files are sent compressed, about a third of the size. Each is
//     compressed once and kept in memory.
//   - the modules app.js needs to start are listed up front, so they load side by side
//     instead of each being discovered inside the last.
//
// Nothing depends on this: a browser that ignores import maps loads the plain addresses,
// which are revalidated every time (see the static handler in index.mjs).
import fs from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import { promisify } from "node:util";
import { gzip as gzipCb } from "node:zlib";

const gzip = promisify(gzipCb);

const RECHECK_MS = 2000; // how long a scan is reused; short, so a git pull shows up by itself
const IMPORT_RE = /^(?:import|export)\b[^;"'()]*["'](\.{1,2}\/[^"']+)["']/gm; // no brackets: import("...") is on demand, not at startup

export function createModuleMap(publicDir, entry = "/js/app.js") {
	const files = new Map(); // url -> { mtimeMs, size, hash, deps, text, gz }
	let scan = null;
	let scannedAt = 0;

	async function rescan() {
		const names = (await fs.readdir(path.join(publicDir, "js"), { recursive: true })).filter((n) => n.endsWith(".js"));
		const urls = new Set();
		await Promise.all(
			names.map(async (n) => {
				const url = "/js/" + n.split(path.sep).join("/");
				const file = path.join(publicDir, "js", n);
				const { mtimeMs, size } = await fs.stat(file);
				urls.add(url);
				const had = files.get(url);
				if (had && had.mtimeMs === mtimeMs && had.size === size) return;
				const text = await fs.readFile(file, "utf8");
				const hash = createHash("sha256").update(text).digest("hex").slice(0, 10);
				const deps = [...text.matchAll(IMPORT_RE)].map((m) => path.posix.join(path.posix.dirname(url), m[1]));
				files.set(url, { mtimeMs, size, hash, deps, text, gz: null });
			}),
		);
		for (const url of files.keys()) if (!urls.has(url)) files.delete(url);
	}

	function fresh() {
		if (!scan || Date.now() - scannedAt > RECHECK_MS) {
			scannedAt = Date.now();
			scan = rescan();
		}
		return scan;
	}

	const addressed = (url) => `${url}?h=${files.get(url).hash}`;

	return {
		// { head, entry }: the tags for <head>, and the address for the page's own script tag.
		// Both empty if the scan failed, and the page works without them.
		async tags() {
			try {
				await fresh();
				const imports = Object.fromEntries([...files.keys()].sort().map((url) => [url, addressed(url)]));
				const needed = new Set([entry]);
				for (const url of needed) for (const dep of files.get(url).deps) if (files.has(dep)) needed.add(dep);
				const head =
					`<script type="importmap">${JSON.stringify({ imports })}</script>` +
					[...needed].map((url) => `<link rel="modulepreload" href="${addressed(url)}">`).join("");
				return { head, entry: addressed(entry) };
			} catch {
				scan = null;
				return { head: "", entry: "" };
			}
		},
		// The compressed file for a fingerprinted address, or null. Null unless the address
		// names exactly the content on disk right now, because the answer is kept for good:
		// a page from before a deploy must not pin new code to an old name.
		async gzipped(url, hash) {
			const known = files.get(url);
			if (!known || known.hash !== hash) return null;
			try {
				const { mtimeMs, size } = await fs.stat(path.join(publicDir, url));
				if (mtimeMs !== known.mtimeMs || size !== known.size) return null;
				known.gz ||= gzip(known.text);
				return await known.gz;
			} catch {
				return null;
			}
		},
	};
}
