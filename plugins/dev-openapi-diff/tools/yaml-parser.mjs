/**
 * Zero-dependency YAML & JSON parser + local JSON-Pointer (`#/...`) `$ref` resolver
 * tailored for OpenAPI 3.x and Swagger 2.0 specifications.
 */

function stripYamlComment(line) {
  let quote = null;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (quote) {
      if (ch === "\\" && quote === '"') {
        i += 1;
        continue;
      }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === "#" && (i === 0 || /\s/.test(line[i - 1]))) {
      return line.slice(0, i);
    }
  }
  return line;
}

function splitKeyValue(text) {
  let quote = null;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quote) {
      if (ch === "\\" && quote === '"') {
        i += 1;
        continue;
      }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === ":") {
      const next = text[i + 1];
      if (next === undefined || /\s/.test(next)) {
        const rawKey = text.slice(0, i).trim();
        const rawVal = text.slice(i + 1).trim();
        return { key: String(parseScalar(rawKey)), val: rawVal };
      }
    }
  }
  return null;
}

function splitTopLevelComma(inner) {
  const parts = [];
  let cur = "";
  let quote = null;
  let depth = 0;

  for (let i = 0; i < inner.length; i += 1) {
    const ch = inner[i];
    if (quote) {
      cur += ch;
      if (ch === "\\" && quote === '"' && i + 1 < inner.length) {
        cur += inner[i + 1];
        i += 1;
        continue;
      }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      cur += ch;
      continue;
    }
    if (ch === "[" || ch === "{") depth += 1;
    else if (ch === "]" || ch === "}") depth -= 1;
    else if (ch === "," && depth === 0) {
      if (cur.trim()) parts.push(cur.trim());
      cur = "";
      continue;
    }
    cur += ch;
  }
  if (cur.trim()) parts.push(cur.trim());
  return parts;
}

function parseScalar(raw) {
  const s = String(raw || "").trim();
  if (s === "" || s === "null" || s === "~") return null;
  if (s === "true") return true;
  if (s === "false") return false;

  if (
    (s.startsWith('"') && s.endsWith('"') && s.length >= 2) ||
    (s.startsWith("'") && s.endsWith("'") && s.length >= 2)
  ) {
    const q = s[0];
    const inner = s.slice(1, -1);
    if (q === '"') {
      return inner
        .replace(/\\n/g, "\n")
        .replace(/\\r/g, "\r")
        .replace(/\\t/g, "\t")
        .replace(/\\"/g, '"')
        .replace(/\\\\/g, "\\");
    }
    return inner.replace(/''/g, "'");
  }

  if (s.startsWith("[") && s.endsWith("]")) {
    const inner = s.slice(1, -1).trim();
    if (!inner) return [];
    return splitTopLevelComma(inner).map((item) => parseScalar(item));
  }

  if (s.startsWith("{") && s.endsWith("}")) {
    const inner = s.slice(1, -1).trim();
    if (!inner) return {};
    const obj = {};
    for (const pair of splitTopLevelComma(inner)) {
      const kv = splitKeyValue(pair);
      if (kv) obj[kv.key] = parseScalar(kv.val);
    }
    return obj;
  }

  if (/^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(s)) {
    return Number(s);
  }

  return s;
}

function preprocessLines(text) {
  const rawLines = String(text || "").replace(/\r\n/g, "\n").split("\n");
  const lines = [];
  for (const rawLine of rawLines) {
    if (rawLine.trim() === "---" || rawLine.trim() === "...") continue;
    const cleaned = stripYamlComment(rawLine).replace(/\s+$/, "");
    if (!cleaned.trim()) continue;
    const indent = cleaned.match(/^(\s*)/)[1].length;
    lines.push({ indent, trimmed: cleaned.trim(), raw: cleaned });
  }
  return lines;
}

function parseBlock(lines, idx, expectedIndent) {
  if (idx >= lines.length) return { value: null, nextIdx: idx };
  const first = lines[idx];
  if (first.trimmed.startsWith("- ") || first.trimmed === "-") {
    return parseSequence(lines, idx, first.indent);
  }
  return parseMapping(lines, idx, expectedIndent ?? first.indent);
}

function parseSequence(lines, startIdx, seqIndent) {
  const arr = [];
  let i = startIdx;

  while (i < lines.length) {
    const line = lines[i];
    if (line.indent < seqIndent) break;
    if (line.indent > seqIndent) break;
    if (!line.trimmed.startsWith("- ") && line.trimmed !== "-") break;

    const rest = line.trimmed === "-" ? "" : line.trimmed.slice(2).trim();
    i += 1;

    if (!rest) {
      if (i < lines.length && lines[i].indent > seqIndent) {
        const nested = parseBlock(lines, i, lines[i].indent);
        arr.push(nested.value);
        i = nested.nextIdx;
      } else {
        arr.push(null);
      }
      continue;
    }

    const kv = splitKeyValue(rest);
    if (kv) {
      const itemIndent = seqIndent + 2;
      const obj = {};
      if (!kv.val) {
        if (i < lines.length && lines[i].indent > seqIndent) {
          const child = parseBlock(lines, i, lines[i].indent);
          obj[kv.key] = child.value;
          i = child.nextIdx;
        } else {
          obj[kv.key] = null;
        }
      } else {
        obj[kv.key] = parseScalar(kv.val);
      }

      if (i < lines.length && lines[i].indent >= itemIndent && !lines[i].trimmed.startsWith("- ")) {
        const restMap = parseMapping(lines, i, lines[i].indent);
        if (restMap.value && typeof restMap.value === "object" && !Array.isArray(restMap.value)) {
          Object.assign(obj, restMap.value);
        }
        i = restMap.nextIdx;
      }
      arr.push(obj);
      continue;
    }

    arr.push(parseScalar(rest));
  }

  return { value: arr, nextIdx: i };
}

function parseMapping(lines, startIdx, mapIndent) {
  const obj = {};
  let i = startIdx;

  while (i < lines.length) {
    const line = lines[i];
    if (line.indent < mapIndent) break;
    if (line.indent > mapIndent) break;
    if (line.trimmed.startsWith("- ") || line.trimmed === "-") break;

    const kv = splitKeyValue(line.trimmed);
    if (!kv) {
      i += 1;
      continue;
    }

    i += 1;

    if (/^[>|][+-]?$/.test(kv.val)) {
      const scalarLines = [];
      const baseIndent = i < lines.length && lines[i].indent > mapIndent ? lines[i].indent : mapIndent + 2;
      while (i < lines.length && lines[i].indent >= baseIndent) {
        scalarLines.push(lines[i].raw.slice(baseIndent));
        i += 1;
      }
      obj[kv.key] = kv.val.startsWith("|")
        ? scalarLines.join("\n")
        : scalarLines.map((s) => s.trim()).join(" ");
      continue;
    }

    if (kv.val === "") {
      if (i < lines.length && lines[i].indent > mapIndent) {
        const nested = parseBlock(lines, i, lines[i].indent);
        obj[kv.key] = nested.value;
        i = nested.nextIdx;
      } else if (
        i < lines.length &&
        lines[i].indent === mapIndent &&
        (lines[i].trimmed.startsWith("- ") || lines[i].trimmed === "-")
      ) {
        const nestedSeq = parseSequence(lines, i, mapIndent);
        obj[kv.key] = nestedSeq.value;
        i = nestedSeq.nextIdx;
      } else {
        obj[kv.key] = null;
      }
      continue;
    }

    obj[kv.key] = parseScalar(kv.val);
  }

  return { value: obj, nextIdx: i };
}

/**
 * Parses a JSON or YAML document string into a JS value.
 * @param {string} rawContent
 * @returns {any}
 */
export function parseYamlOrJson(rawContent) {
  const text = String(rawContent || "").trim();
  if (!text) {
    throw new Error("OpenAPI specification content is empty.");
  }

  if (text.startsWith("{") || text.startsWith("[")) {
    return JSON.parse(text);
  }

  const lines = preprocessLines(text);
  if (lines.length === 0) {
    throw new Error("OpenAPI YAML content contains no data.");
  }
  return parseBlock(lines, 0, lines[0].indent).value;
}

function lookupPointer(root, refString) {
  if (!refString || !refString.startsWith("#/")) return null;
  const segments = refString
    .slice(2)
    .split("/")
    .map((s) => s.replace(/~1/g, "/").replace(/~0/g, "~"));
  let cur = root;
  for (const seg of segments) {
    if (cur && typeof cur === "object" && seg in cur) {
      cur = cur[seg];
    } else {
      return null;
    }
  }
  return cur;
}

/**
 * Resolves internal `#/...` `$ref` nodes safely with cycle protection.
 * @param {any} rootDoc
 * @returns {any}
 */
export function resolveLocalRefs(rootDoc) {
  const resolveNode = (node, activeRefs) => {
    if (Array.isArray(node)) {
      return node.map((item) => resolveNode(item, activeRefs));
    }
    if (!node || typeof node !== "object") {
      return node;
    }

    if (typeof node.$ref === "string" && node.$ref.startsWith("#/")) {
      const ref = node.$ref;
      if (activeRefs.has(ref)) {
        return { $circularRef: ref };
      }
      const target = lookupPointer(rootDoc, ref);
      if (target && typeof target === "object") {
        const nextActive = new Set(activeRefs);
        nextActive.add(ref);
        const resolvedTarget = resolveNode(target, nextActive);
        const { $ref: _ignored, ...siblings } = node;
        if (Object.keys(siblings).length > 0 && resolvedTarget && typeof resolvedTarget === "object") {
          return { ...resolvedTarget, ...resolveNode(siblings, activeRefs) };
        }
        return resolvedTarget;
      }
    }

    const out = {};
    for (const [k, v] of Object.entries(node)) {
      out[k] = resolveNode(v, activeRefs);
    }
    return out;
  };

  return resolveNode(rootDoc, new Set());
}
