const http = require("node:http");
const https = require("node:https");
const zlib = require("node:zlib");

// ---------- ZIP files ----------

const crcTable = Array.from({ length: 256 }, (_, index) => {
  let value = index;
  for (let bit = 0; bit < 8; bit += 1) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  return value >>> 0;
});

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function dosDateTime(date) {
  return {
    time: (date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2),
    date: ((date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate()
  };
}

// Builds a ZIP archive from [{ name, content }] entries. Names use forward slashes for folders.
function createZip(entries, modified = new Date()) {
  const { time, date } = dosDateTime(modified);
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name, "utf8");
    const content = Buffer.isBuffer(entry.content) ? entry.content : Buffer.from(String(entry.content), "utf8");
    const compressed = zlib.deflateRawSync(content);
    const useDeflate = compressed.length < content.length;
    const data = useDeflate ? compressed : content;
    const checksum = crc32(content);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6); // UTF-8 names
    local.writeUInt16LE(useDeflate ? 8 : 0, 8);
    local.writeUInt16LE(time, 10);
    local.writeUInt16LE(date, 12);
    local.writeUInt32LE(checksum, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(content.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    localParts.push(local, name, data);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(useDeflate ? 8 : 0, 10);
    central.writeUInt16LE(time, 12);
    central.writeUInt16LE(date, 14);
    central.writeUInt32LE(checksum, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(content.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    centralParts.push(central, name);
    offset += local.length + name.length + data.length;
  }
  const centralDirectory = Buffer.concat(centralParts);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralDirectory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...localParts, centralDirectory, end]);
}

function csv(rows) {
  const cell = (value) => {
    const text = value === null || value === undefined ? "" : String(value);
    // Prefix formula-like text so spreadsheet apps do not run it.
    const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
    return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  return `﻿${rows.map((row) => row.map(cell).join(",")).join("\r\n")}\r\n`;
}

function safeFileName(name) {
  return String(name || "file").replace(/[\\/:*?"<>|\r\n\0]/g, "_").replace(/^\.+/, "_").slice(0, 120) || "file";
}

// ---------- NAS (WebDAV) ----------

// Synology, QNAP and most NAS systems offer WebDAV. NAS_WEBDAV_URL is the folder archives go into,
// for example https://nas.school.edu:5006/nstp-archives.
function nasSettings(env = process.env) {
  const raw = (env.NAS_WEBDAV_URL || "").trim();
  if (!raw) return null;
  let url;
  try {
    url = new URL(raw.endsWith("/") ? raw : `${raw}/`);
  } catch {
    return null;
  }
  if (!["http:", "https:"].includes(url.protocol)) return null;
  const username = env.NAS_USERNAME || decodeURIComponent(url.username || "");
  const password = env.NAS_PASSWORD || decodeURIComponent(url.password || "");
  url.username = "";
  url.password = "";
  return {
    url,
    username,
    password,
    allowSelfSigned: env.NAS_ALLOW_SELF_SIGNED === "true",
    displayUrl: url.toString()
  };
}

function webdavRequest(settings, method, target, body) {
  const transport = target.protocol === "https:" ? https : http;
  const headers = {};
  if (settings.username || settings.password) {
    headers.Authorization = `Basic ${Buffer.from(`${settings.username}:${settings.password}`).toString("base64")}`;
  }
  if (body) {
    headers["Content-Type"] = "application/zip";
    headers["Content-Length"] = body.length;
  }
  return new Promise((resolve, reject) => {
    const request = transport.request(target, {
      method,
      headers,
      timeout: 45000,
      rejectUnauthorized: !settings.allowSelfSigned
    }, (response) => {
      response.resume();
      response.on("end", () => resolve(response.statusCode));
    });
    request.on("timeout", () => request.destroy(new Error("the NAS did not respond in time")));
    request.on("error", (error) => reject(new Error(nasErrorText(error))));
    request.end(body);
  });
}

function nasErrorText(error) {
  if (["ENOTFOUND", "EAI_AGAIN"].includes(error.code)) return "the NAS address could not be found";
  if (["ECONNREFUSED", "ETIMEDOUT", "EHOSTUNREACH", "ENETUNREACH"].includes(error.code)) {
    return "the NAS could not be reached; check that WebDAV is on and reachable from the internet";
  }
  if (/certificate|self[- ]signed/i.test(error.message)) {
    return "the NAS uses a certificate that is not trusted; set NAS_ALLOW_SELF_SIGNED=true or install a trusted certificate";
  }
  return error.message;
}

async function uploadToNas(settings, fileName, content) {
  // Create the folder if it is missing; 405 means it already exists.
  const folderStatus = await webdavRequest(settings, "MKCOL", settings.url);
  if (folderStatus === 401 || folderStatus === 403) throw new Error("the NAS rejected the username or password");
  const status = await webdavRequest(settings, "PUT", new URL(encodeURIComponent(fileName), settings.url), content);
  if (status === 401 || status === 403) throw new Error("the NAS rejected the username or password");
  if (status === 404 || status === 409) throw new Error("the archive folder on the NAS does not exist");
  if (status === 507) throw new Error("the NAS is out of space");
  if (status < 200 || status >= 300) throw new Error(`the NAS answered with status ${status}`);
}

module.exports = { createZip, crc32, csv, safeFileName, nasSettings, uploadToNas };
