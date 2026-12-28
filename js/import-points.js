// Parse quoted fields, escaped quotes, and newlines without losing column boundaries.
function csvRows(text) {
  const rows = [];
  let field = '', row = [], quoted = false, closed = false;
  for (let i = 0; i <= text.length; i++) {
    const c = text[i] ?? '\n';
    if (quoted) {
      if (c !== '"') field += c;
      else if (text[i + 1] === '"') { field += '"'; i++; }
      else { quoted = false; closed = true; }
    } else if (c === ',' || c === '\r' || c === '\n') {
      row.push(field.trim());
      field = '';
      closed = false;
      if (c !== ',') {
        if (row.some(Boolean)) rows.push(row);
        row = [];
      }
    } else if (c === '"' && !field && !closed) quoted = true;
    else if (closed || c === '"') throw new Error(`Check quotes in CSV record ${rows.length + 1}.`);
    else field += c;
  }
  if (quoted) throw new Error('Close the last quoted field in the CSV.');
  return rows;
}

export function coordinate(value, limit) {
  if (typeof value === 'string' && !value.trim()) return null;
  if (typeof value !== 'number' && typeof value !== 'string') return null;
  const n = Number(value);
  return Number.isFinite(n) && Math.abs(n) <= limit ? n : null;
}

export function parsePoints(fileName, text, geo) {
  const points = [], invalid = [];
  function append(index, y, x, props = {}) {
    const lat = coordinate(y, 90), lng = coordinate(x, 180);
    if (lat == null || lng == null) { invalid.push(index); return; }
    points.push({ lat, lng, title: String(props.title || props.name || `Point ${index}`),
      source: String(props.category || props.source || 'Imported point'),
      theater: 'Operator upload', link: props.link || '', gate: null });
  }
  if (/\.csv$/i.test(fileName)) {
    const [headers, ...rows] = csvRows(text.replace(/^\uFEFF/, ''));
    const column = (...names) => headers?.findIndex(k => names.includes(k.toLowerCase())) ?? -1;
    const y = column('lat', 'latitude'), x = column('lng', 'lon', 'longitude');
    if (y < 0 || x < 0) throw new Error('CSV needs latitude and longitude columns (lat, lng).');
    const title = column('name', 'title'), category = column('category', 'source');
    rows.forEach((r, i) => {
      if (r.length !== headers.length) invalid.push(i + 2);
      else append(i + 2, r[y], r[x], { title: r[title], category: r[category] });
    });
  } else {
    const features = geo?.type === 'Feature' ? [geo] : geo?.features;
    if (!Array.isArray(features)) throw new Error('Choose a GeoJSON point feature or feature collection.');
    features.forEach((f, i) => {
      const g = f?.geometry;
      if (g?.type !== 'Point' || !Array.isArray(g.coordinates)) invalid.push(i + 1);
      else append(i + 1, g.coordinates[1], g.coordinates[0], f.properties || {});
    });
  }
  return { points, invalid };
}
