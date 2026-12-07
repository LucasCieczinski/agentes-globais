/**
 * Zero-dependency YAML frontmatter parser and YAML/TOML serialization helpers
 * used by the multi-target plugin compiler and validator.
 */

/**
 * Parses a single scalar YAML value into string or boolean.
 * @param {string} raw
 * @returns {string | boolean}
 */
function parseScalar(raw) {
  const trimmed = raw.trim();
  if (trimmed === "true") return true;
  if (trimmed === "false") return false;

  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'") && trimmed.length >= 2)
  ) {
    const quote = trimmed[0];
    const inner = trimmed.slice(1, -1);
    if (quote === '"') {
      return inner
        .replace(/\\n/g, "\n")
        .replace(/\\r/g, "\r")
        .replace(/\\t/g, "\t")
        .replace(/\\"/g, '"')
        .replace(/\\\\/g, "\\");
    }
    return inner.replace(/''/g, "'");
  }

  return trimmed;
}

/**
 * Parses an inline YAML array like `[read, search, "shell"]`.
 * @param {string} raw
 * @returns {Array<string | boolean>}
 */
function parseInlineArray(raw) {
  const inner = raw.slice(1, -1).trim();
  if (!inner) return [];

  const items = [];
  let current = "";
  let quote = null;
  let escaped = false;

  for (let i = 0; i < inner.length; i += 1) {
    const ch = inner[i];
    if (escaped) {
      current += ch;
      escaped = false;
      continue;
    }
    if (ch === "\\" && quote === '"') {
      current += ch;
      escaped = true;
      continue;
    }
    if ((ch === '"' || ch === "'") && !quote) {
      quote = ch;
      current += ch;
      continue;
    }
    if (ch === quote) {
      quote = null;
      current += ch;
      continue;
    }
    if (ch === "," && !quote) {
      if (current.trim() !== "") {
        items.push(parseScalar(current));
      }
      current = "";
      continue;
    }
    current += ch;
  }

  if (current.trim() !== "") {
    items.push(parseScalar(current));
  }
  return items;
}

/**
 * Joins a YAML block scalar (`>`, `>-`, `|`, `|-`).
 * @param {string[]} lines
 * @param {string} style
 * @returns {string}
 */
function joinBlockScalar(lines, style) {
  const nonEmptyIndents = lines
    .filter((l) => l.trim().length > 0)
    .map((l) => l.match(/^(\s*)/)[1].length);
  const minIndent = nonEmptyIndents.length > 0 ? Math.min(...nonEmptyIndents) : 0;
  const dedented = lines.map((l) => (l.length >= minIndent ? l.slice(minIndent) : ""));

  let result;
  if (style.startsWith("|")) {
    result = dedented.join("\n");
  } else {
    // Folded block scalar (`>` / `>-`)
    const paragraphs = [];
    let current = [];
    for (const line of dedented) {
      if (line.trim() === "") {
        if (current.length > 0) {
          paragraphs.push(current.join(" "));
          current = [];
        } else {
          paragraphs.push("");
        }
      } else {
        current.push(line.trim());
      }
    }
    if (current.length > 0) {
      paragraphs.push(current.join(" "));
    }
    result = paragraphs.join("\n");
  }

  if (style.endsWith("-")) {
    return result.replace(/\n+$/, "");
  }
  return result.replace(/\n+$/, "") + "\n";
}

/**
 * Parses Markdown content with optional YAML frontmatter (`--- ... ---`).
 * Supports scalars, booleans, inline arrays, block lists, nested maps, and `>`/`|` block scalars.
 * @param {string} content
 * @returns {{ hasFrontmatter: boolean, data: Record<string, unknown>, body: string }}
 */
export function parseMarkdownWithFrontmatter(content) {
  const normalized = content.replace(/\r\n/g, "\n");
  const match = normalized.match(/^---\n([\s\S]*?)\n---(?:\n|$)([\s\S]*)$/);
  if (!match) {
    return {
      hasFrontmatter: false,
      data: {},
      body: normalized,
    };
  }

  const rawFrontmatter = match[1];
  const body = match[2];
  const lines = rawFrontmatter.split("\n");
  const data = {};

  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim() || line.trim().startsWith("#")) {
      i += 1;
      continue;
    }

    const keyMatch = line.match(/^([A-Za-z0-9_-]+):\s*(.*)$/);
    if (!keyMatch) {
      i += 1;
      continue;
    }

    const key = keyMatch[1];
    const rest = keyMatch[2].trim();

    // Block scalar: >, >-, |, |-
    if (/^[>|]-?$/.test(rest)) {
      const style = rest;
      const blockLines = [];
      i += 1;
      while (i < lines.length) {
        const nextLine = lines[i];
        if (nextLine.trim() === "" || /^\s+/.test(nextLine)) {
          blockLines.push(nextLine);
          i += 1;
        } else {
          break;
        }
      }
      data[key] = joinBlockScalar(blockLines, style);
      continue;
    }

    // Inline array
    if (rest.startsWith("[") && rest.endsWith("]")) {
      data[key] = parseInlineArray(rest);
      i += 1;
      continue;
    }

    // Empty value: could be block list (`- item`) or nested map (`  subkey: val`)
    if (rest === "") {
      i += 1;
      const listItems = [];
      const mapItems = {};
      let mode = null;

      while (i < lines.length) {
        const nextLine = lines[i];
        if (nextLine.trim() === "" || nextLine.trim().startsWith("#")) {
          i += 1;
          continue;
        }
        const listMatch = nextLine.match(/^\s*-\s+(.*)$/);
        if (listMatch && (mode === null || mode === "list")) {
          mode = "list";
          listItems.push(parseScalar(listMatch[1]));
          i += 1;
          continue;
        }
        const nestedMatch = nextLine.match(/^\s+([A-Za-z0-9_-]+):\s*(.*)$/);
        if (nestedMatch && (mode === null || mode === "map")) {
          mode = "map";
          const nestedVal = nestedMatch[2].trim();
          mapItems[nestedMatch[1]] =
            nestedVal.startsWith("[") && nestedVal.endsWith("]")
              ? parseInlineArray(nestedVal)
              : parseScalar(nestedVal);
          i += 1;
          continue;
        }
        break;
      }

      if (mode === "list") {
        data[key] = listItems;
      } else if (mode === "map") {
        data[key] = mapItems;
      } else {
        data[key] = "";
      }
      continue;
    }

    data[key] = parseScalar(rest);
    i += 1;
  }

  return {
    hasFrontmatter: true,
    data,
    body,
  };
}

/**
 * Formats a value as a safely double-quoted single-line YAML string.
 * @param {string} value
 * @returns {string}
 */
export function yamlString(value) {
  const str = String(value ?? "");
  const escaped = str
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"')
    .replace(/\r/g, "\\r")
    .replace(/\n/g, "\\n")
    .replace(/\t/g, "\\t");
  return `"${escaped}"`;
}

/**
 * Formats a value as a safely double-quoted single-line TOML string.
 * @param {string} value
 * @returns {string}
 */
export function tomlString(value) {
  const str = String(value ?? "");
  const escaped = str
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"')
    .replace(/\r/g, "\\r")
    .replace(/\n/g, "\\n")
    .replace(/\t/g, "\\t");
  return `"${escaped}"`;
}

/**
 * Formats a string as a valid TOML multi-line basic string (`"""\n...\n"""`).
 * Escapes backslashes, triple-quote sequences, and trailing quotes so the closing
 * delimiter is never ambiguously merged.
 * @param {string} value
 * @returns {string}
 */
export function formatTomlMultiline(value) {
  const normalized = String(value ?? "").replace(/\r\n/g, "\n").trim();
  let escaped = normalized
    .replace(/\\/g, "\\\\")
    .replace(/"""/g, '\\"\\"\\"');

  if (escaped.endsWith('"')) {
    escaped = escaped.slice(0, -1) + '\\"';
  }

  return `"""\n${escaped}\n"""`;
}
