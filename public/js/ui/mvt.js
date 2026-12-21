// Mapbox Vector Tiles, decoded far enough to draw a basemap and no further.
//
// A .mvt is a protobuf holding layers of features, each feature a run of drawing
// commands in tile-local coordinates. There are libraries for this; this is ~150 lines
// because we need four of the wire types and none of the rest, and a dependency that
// has to be fetched from a cdn is exactly what a client with no build step should not
// be adding to its map.
//
// Points carry their names through, and basemap.js draws the PLACE ones. What is
// deliberately not attempted is the rest of vector text - street names bent along a
// path, and the glyph atlases and signed-distance fields a general label engine needs.
// A place name is a point with a string on it, and canvas has always had fillText.
//
// Geometry stays in TILE coordinates (0..extent, normally 4096). The caller scales:
// that is what lets one z14 tile be drawn at z15 through z19 without refetching, which
// is where the format earns back its size.

// --- protobuf, the four wire types this format uses --------------------------------

// A cursor over the buffer. One object reused across a whole tile rather than a new
// {value, offset} pair per field - a tile has tens of thousands of varints in it, and
// allocating for each one is what makes a naive decoder slow enough to notice.
class Reader {
	constructor(buf) {
		this.buf = buf;
		this.pos = 0;
	}
	varint() {
		const b = this.buf;
		let r = 0;
		let s = 0;
		for (;;) {
			const x = b[this.pos++];
			r += (x & 0x7f) * 2 ** s; // not <<: a varint can exceed 32 bits and shifting wraps
			if (!(x & 0x80)) return r;
			s += 7;
		}
	}
	skip(wire) {
		if (wire === 0) this.varint();
		else if (wire === 2) this.pos += this.varint();
		else if (wire === 5) this.pos += 4;
		else if (wire === 1) this.pos += 8;
		else throw new Error("bad wire type " + wire);
	}
	string(len) {
		const s = new TextDecoder().decode(this.buf.subarray(this.pos, this.pos + len));
		this.pos += len;
		return s;
	}
}

// walk one length-delimited message, calling back per field
function eachField(r, end, fn) {
	while (r.pos < end) {
		const key = r.varint();
		fn(key >> 3, key & 7);
	}
}

// --- the tile ----------------------------------------------------------------------

export const GEOM_POINT = 1;
export const GEOM_LINE = 2;
export const GEOM_POLYGON = 3;

// Decode `buf` into { layerName: { extent, features: [...] } }.
//
// `wanted` names the layers to keep and, for each, the property keys worth decoding.
// Everything else is skipped without being turned into objects at all: a street-level
// tile is ~4000 features and most of the work in a decoder that returns everything is
// building strings nobody reads.
export function decodeTile(buf, wanted) {
	const r = new Reader(buf instanceof Uint8Array ? buf : new Uint8Array(buf));
	const out = {};
	eachField(r, r.buf.length, (field, wire) => {
		if (field !== 3 || wire !== 2) return r.skip(wire);
		const len = r.varint();
		const end = r.pos + len;
		const layer = readLayer(r, end, wanted);
		if (layer) out[layer.name] = layer;
		else r.pos = end;
	});
	return out;
}

function readLayer(r, end, wanted) {
	// The name is field 1 and comes before the features, so an unwanted layer can be
	// abandoned before a single feature is decoded. That is most of the tile: `poi`
	// alone is a hundred-odd features we never draw.
	let name = "";
	let extent = 4096;
	const keys = [];
	const values = [];
	const featureSpans = [];
	eachField(r, end, (field, wire) => {
		if (field === 1 && wire === 2) {
			name = r.string(r.varint());
			if (!wanted[name]) {
				r.pos = end; // not ours; stop here
				return;
			}
		} else if (field === 2 && wire === 2) {
			const len = r.varint();
			featureSpans.push([r.pos, r.pos + len]);
			r.pos += len;
		} else if (field === 3 && wire === 2) {
			keys.push(r.string(r.varint()));
		} else if (field === 4 && wire === 2) {
			// the length FIRST, then the end - `r.pos + r.varint()` reads pos before the
			// varint has advanced it, which lands the end short by the length's own bytes
			// and desynchronises the whole rest of the layer
			const vlen = r.varint();
			values.push(readValue(r, r.pos + vlen));
		} else if (field === 5 && wire === 0) {
			extent = r.varint();
		} else {
			r.skip(wire);
		}
	});
	if (!name || !wanted[name]) {
		r.pos = end;
		return null;
	}
	const keep = wanted[name];
	const features = [];
	for (const [from, to] of featureSpans) {
		r.pos = from;
		features.push(readFeature(r, to, keys, values, keep));
	}
	r.pos = end;
	return { name, extent, features };
}

function readValue(r, end) {
	let v = null;
	eachField(r, end, (field, wire) => {
		if (field === 1 && wire === 2) v = r.string(r.varint());
		else if (field === 4 && wire === 0) v = r.varint();
		else if (field === 5 && wire === 0) v = r.varint();
		else if (field === 6 && wire === 0) {
			const n = r.varint();
			v = (n >>> 1) ^ -(n & 1); // sint64 zigzag
		} else if (field === 7 && wire === 0) v = !!r.varint();
		else r.skip(wire);
	});
	r.pos = end;
	return v;
}

function readFeature(r, end, keys, values, keep) {
	let type = 0;
	let props = null;
	let geom = null;
	eachField(r, end, (field, wire) => {
		if (field === 2 && wire === 2) {
			// Length first, THEN the end. `r.pos + r.varint()` evaluates r.pos before the
			// varint advances it, so the end lands short by however many bytes the length
			// itself took and everything after is misaligned. This is the third place in
			// this file that had to be written out longhand for the same reason; the
			// inline form is simply not safe against a cursor that mutates.
			const tlen = r.varint();
			const stop = r.pos + tlen;
			while (r.pos < stop) {
				const k = keys[r.varint()];
				const v = values[r.varint()];
				// `keep` is a set of key names; anything outside it is read past and
				// dropped rather than stored
				if (k !== undefined && keep.has(k)) (props ||= {})[k] = v;
			}
		} else if (field === 3 && wire === 0) {
			type = r.varint();
		} else if (field === 4 && wire === 2) {
			const glen = r.varint(); // see the note in readLayer: length first, then end
			geom = readGeometry(r, r.pos + glen);
		} else {
			r.skip(wire);
		}
	});
	r.pos = end;
	return { type, props: props || {}, rings: geom || [] };
}

// The command stream -> an array of rings, each a flat [x0,y0,x1,y1,...] in tile space.
//
// Flat arrays rather than {x,y} objects: a single tile carries ~20,000 points, and
// twenty thousand short-lived objects per tile is the difference between a map that
// pans smoothly and one that stutters every time a tile lands.
function readGeometry(r, end) {
	const rings = [];
	let ring = null;
	let x = 0;
	let y = 0;
	while (r.pos < end) {
		const cmd = r.varint();
		const id = cmd & 0x7;
		const count = cmd >> 3;
		if (id === 1) {
			// MoveTo: starts a new ring (several per feature for a multipolygon)
			for (let i = 0; i < count; i++) {
				const dx = r.varint();
				const dy = r.varint();
				x += (dx >>> 1) ^ -(dx & 1);
				y += (dy >>> 1) ^ -(dy & 1);
				ring = [x, y];
				rings.push(ring);
			}
		} else if (id === 2) {
			for (let i = 0; i < count; i++) {
				const dx = r.varint();
				const dy = r.varint();
				x += (dx >>> 1) ^ -(dx & 1);
				y += (dy >>> 1) ^ -(dy & 1);
				if (ring) ring.push(x, y);
			}
		} else if (id === 7) {
			// ClosePath carries no parameters; the ring's own first point closes it and
			// the canvas does that for us on fill()
			ring = null;
		} else {
			break; // unknown command: the rest of this geometry is not decodable
		}
	}
	return rings;
}
