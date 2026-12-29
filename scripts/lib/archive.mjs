// GitHub tar.gz 归档拉取、tar/PAX 解析与安全路径校验。

import { gunzipSync } from "node:zlib";
import { normalizeMode } from "./tree.mjs";

function fail(message) {
  throw new Error(message);
}

async function fetchBuffer(url, { retryDelayMs = 1000 } = {}) {
  let lastError;

  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const response = await fetch(url, {
        headers: { "user-agent": "koco-co/skills-sync" },
        signal: AbortSignal.timeout(60_000),
      });
      if (!response.ok) {
        throw new Error(`${response.status} ${response.statusText}`);
      }
      return Buffer.from(await response.arrayBuffer());
    } catch (error) {
      lastError = error;
      if (attempt < 3 && retryDelayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, attempt * retryDelayMs));
      }
    }
  }

  fail(`拉取 ${url} 失败（已重试 3 次）：${lastError.message}`);
}

function parseTarNumber(buffer, label) {
  const text = buffer
    .toString("ascii")
    .replace(/\0.*$/, "")
    .trim();
  if (!text) {
    return 0;
  }
  if (!/^[0-7]+$/.test(text)) {
    fail(`GitHub 归档的 tar ${label} 字段不合法`);
  }

  const value = Number.parseInt(text, 8);
  if (!Number.isSafeInteger(value)) {
    fail(`GitHub 归档的 tar ${label} 字段过大`);
  }
  return value;
}

function decodeTarString(buffer) {
  const end = buffer.indexOf(0);
  return buffer.toString("utf8", 0, end === -1 ? buffer.length : end);
}

function normalizeArchivePath(pathname) {
  if (
    !pathname ||
    pathname.startsWith("/") ||
    pathname.includes("\\") ||
    pathname.includes("\0")
  ) {
    fail(`GitHub 归档包含不安全的路径：${pathname}`);
  }

  const segments = pathname.split("/");
  if (segments.includes("..")) {
    fail(`GitHub 归档包含不安全的路径：${pathname}`);
  }

  const normalized = segments.filter((segment) => segment && segment !== ".").join("/");
  if (!normalized) {
    fail(`GitHub 归档包含空路径：${pathname}`);
  }
  return normalized;
}

function parsePax(data) {
  const records = {};
  let offset = 0;

  while (offset < data.length) {
    const space = data.indexOf(0x20, offset);
    if (space === -1) {
      fail("GitHub 归档的 PAX 扩展头格式错误");
    }

    const length = Number.parseInt(data.toString("ascii", offset, space), 10);
    if (
      !Number.isSafeInteger(length) ||
      length <= 0 ||
      offset + length > data.length ||
      data[offset + length - 1] !== 0x0a
    ) {
      fail("GitHub 归档的 PAX 扩展头长度非法");
    }

    const recordEnd = offset + length - 1;
    const equals = data.indexOf(0x3d, space + 1);
    if (equals === -1 || equals >= recordEnd) {
      fail("GitHub 归档的 PAX 扩展头记录非法");
    }

    const key = data.toString("utf8", space + 1, equals);
    records[key] = data.toString("utf8", equals + 1, recordEnd);
    offset += length;
  }

  return records;
}

/**
 * 解析 GitHub tar.gz 归档字节流，返回唯一根目录名与规范化条目表。
 */
export function parseArchive(buffer) {
  let archive;
  try {
    archive = gunzipSync(buffer);
  } catch (error) {
    fail(`解压 GitHub 归档失败：${error.message}`);
  }

  const entries = new Map();
  const roots = new Set();
  let offset = 0;
  let pax = {};
  let longName;

  while (offset + 512 <= archive.length) {
    const header = archive.subarray(offset, offset + 512);
    if (header.every((byte) => byte === 0)) {
      break;
    }

    let checksum = 0;
    for (let index = 0; index < 512; index += 1) {
      checksum += index >= 148 && index < 156 ? 0x20 : header[index];
    }
    if (parseTarNumber(header.subarray(148, 156), "checksum") !== checksum) {
      fail("GitHub 归档的 tar 头校验失败");
    }

    const size = parseTarNumber(header.subarray(124, 136), "size");
    const type = String.fromCharCode(header[156]);
    const dataStart = offset + 512;
    const dataEnd = dataStart + size;
    const nextOffset = dataStart + Math.ceil(size / 512) * 512;
    if (dataEnd > archive.length || nextOffset > archive.length) {
      fail("GitHub 归档数据不完整");
    }
    const data = archive.subarray(dataStart, dataEnd);

    if (type === "x") {
      pax = { ...pax, ...parsePax(data) };
      offset = nextOffset;
      continue;
    }
    if (type === "g") {
      offset = nextOffset;
      continue;
    }
    if (type === "L") {
      longName = decodeTarString(data);
      offset = nextOffset;
      continue;
    }

    const headerPrefix = decodeTarString(header.subarray(345, 500));
    const headerName = decodeTarString(header.subarray(0, 100));
    const rawName =
      pax.path ??
      longName ??
      (headerPrefix ? `${headerPrefix}/${headerName}` : headerName);
    pax = {};
    longName = undefined;

    const pathname = normalizeArchivePath(rawName);
    roots.add(pathname.split("/")[0]);
    const mode = normalizeMode(parseTarNumber(header.subarray(100, 108), "mode") & 0o777);

    if (type === "0" || type === "\0" || type === "7") {
      entries.set(pathname, { type: "file", data, mode });
    } else if (type === "5") {
      entries.set(pathname, { type: "directory" });
    } else {
      entries.set(pathname, { type: "unsupported" });
    }

    offset = nextOffset;
  }

  if (roots.size !== 1) {
    fail(`无法识别 GitHub 归档根目录（候选：${[...roots].join(", ") || "无"}）`);
  }

  return { root: [...roots][0], entries };
}

/**
 * 拉取并解析指定 GitHub 仓库锁定 commit 的 tar.gz 归档。
 */
export async function loadArchive(repo, ref, options = {}) {
  const url = `https://codeload.github.com/${repo}/tar.gz/${ref}`;
  const buffer = await fetchBuffer(url, options);
  try {
    return parseArchive(buffer);
  } catch (error) {
    fail(`${repo}@${ref}：${error.message}`);
  }
}
