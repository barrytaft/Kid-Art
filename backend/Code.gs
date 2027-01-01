/**
 * Kid Art Archiver — Google Apps Script Backend
 *
 * Deployment:
 *   Execute as: Me
 *   Who has access: Anyone
 * Script Property:
 *   APP_PASSCODE = <your shared secret passcode>
 *
 * CORS NOTE:
 *   Apps Script does not support OPTIONS preflight. Do NOT add doOptions().
 *   Clients must POST with Content-Type: text/plain;charset=utf-8 and redirect: "follow".
 */

var ROOT_FOLDER_NAME = 'Kids Art';
var THUMBS_FOLDER_NAME = '_thumbs';
var INDEX_SHEET_NAME = 'ArtIndex';
var HEADERS = [
  'id',
  'kid',
  'box',
  'date',
  'title',
  'dominantHex',
  'hue',
  'saturation',
  'lightness',
  'fileId',
  'thumbId',
  'fileName',
  'createdAt',
];

function doPost(e) {
  try {
    if (!e || !e.postData || !e.postData.contents) {
      return jsonResponse_({ ok: false, error: 'Missing request body' });
    }

    var payload;
    try {
      payload = JSON.parse(e.postData.contents);
    } catch (parseErr) {
      return jsonResponse_({ ok: false, error: 'Invalid JSON payload' });
    }

    var expectedPasscode = PropertiesService.getScriptProperties().getProperty('APP_PASSCODE');
    if (!expectedPasscode) {
      return jsonResponse_({
        ok: false,
        error: 'Server not configured: set APP_PASSCODE in Script Properties',
      });
    }

    if (!payload.passcode || String(payload.passcode) !== String(expectedPasscode)) {
      return jsonResponse_({ ok: false, error: 'Unauthorized: invalid passcode' });
    }

    var action = String(payload.action || '');

    switch (action) {
      case 'ping':
        return jsonResponse_({ ok: true });
      case 'list':
        return jsonResponse_(handleList_());
      case 'upload':
        return jsonResponse_(handleUpload_(payload));
      case 'getThumbs':
        return jsonResponse_(handleGetThumbs_(payload));
      case 'getFull':
        return jsonResponse_(handleGetFull_(payload));
      case 'updateMeta':
        return jsonResponse_(handleUpdateMeta_(payload));
      case 'bulkAssignBox':
        return jsonResponse_(handleBulkAssignBox_(payload));
      case 'replaceImage':
        return jsonResponse_(handleReplaceImage_(payload));
      case 'delete':
        return jsonResponse_(handleDelete_(payload));
      default:
        return jsonResponse_({ ok: false, error: 'Unknown action: ' + action });
    }
  } catch (err) {
    return jsonResponse_({
      ok: false,
      error: err && err.message ? err.message : String(err),
    });
  }
}

function doGet() {
  return jsonResponse_({
    ok: true,
    service: 'Kid Art Archiver API',
    note: 'Send POST requests with Content-Type: text/plain;charset=utf-8',
  });
}

/* -------------------------------------------------------------------------- */
/* Action Handlers                                                            */
/* -------------------------------------------------------------------------- */

function handleList_() {
  var storage = ensureStorage_(false);
  if (!storage.sheet) {
    return { ok: true, items: [] };
  }

  var rows = readAllRows_(storage.sheet);
  rows.sort(function (a, b) {
    if (a.date !== b.date) {
      return a.date < b.date ? 1 : -1;
    }
    if (a.createdAt !== b.createdAt) {
      return a.createdAt < b.createdAt ? 1 : -1;
    }
    return 0;
  });

  return { ok: true, items: rows };
}

function handleUpload_(payload) {
  var id = sanitizeId_(payload.id);
  if (!id) {
    return { ok: false, error: 'Missing or invalid id' };
  }
  if (!payload.fullBase64 || !payload.thumbBase64) {
    return { ok: false, error: 'Missing fullBase64 or thumbBase64' };
  }

  var kid = sanitizeFolderSegment_(payload.kid || 'Unsorted');
  var box = normalizeBox_(payload.box);
  var date = normalizeDateString_(payload.date);
  var title = String(payload.title || '').trim();
  var dominantHex = normalizeHex_(payload.dominantHex);
  var hue = toNumber_(payload.hue, 0);
  var saturation = toNumber_(payload.saturation, 0);
  var lightness = toNumber_(payload.lightness, 50);

  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    var storage = ensureStorage_(true);
    var sheet = storage.sheet;

    // Idempotency: if this id was already uploaded (e.g. client retried after drop), return existing record.
    var existing = findRowById_(sheet, id);
    if (existing) {
      return {
        ok: true,
        id: existing.item.id,
        fileId: existing.item.fileId,
        thumbId: existing.item.thumbId,
        fileName: existing.item.fileName,
        createdAt: existing.item.createdAt,
        deduplicated: true,
      };
    }

    var year = date.slice(0, 4);
    var kidFolder = getOrCreateSubfolder_(storage.rootFolder, kid);
    var yearFolder = getOrCreateSubfolder_(kidFolder, year);
    var thumbsFolder = getOrCreateSubfolder_(storage.rootFolder, THUMBS_FOLDER_NAME);

    var shortId = id.replace(/[^a-zA-Z0-9]/g, '').slice(0, 8) || 'art';
    var fileName = date + '_' + shortId + '.jpg';

    var fullBlob = base64ToJpegBlob_(payload.fullBase64, fileName);
    var fullFile = yearFolder.createFile(fullBlob);

    var thumbBlob = base64ToJpegBlob_(payload.thumbBase64, id + '.jpg');
    var thumbFile = thumbsFolder.createFile(thumbBlob);

    var createdAt = new Date().toISOString();
    var fileId = fullFile.getId();
    var thumbId = thumbFile.getId();

    var nextRow = sheet.getLastRow() + 1;
    var rowRange = sheet.getRange(nextRow, 1, 1, HEADERS.length);
    // Keep text columns explicitly formatted as plain text so Sheets does not reformat dates or box numbers.
    sheet.getRange(nextRow, 1, 1, 6).setNumberFormat('@');
    sheet.getRange(nextRow, 10, 1, 4).setNumberFormat('@');
    rowRange.setValues([
      [
        id,
        kid,
        box,
        date,
        title,
        dominantHex,
        hue,
        saturation,
        lightness,
        fileId,
        thumbId,
        fileName,
        createdAt,
      ],
    ]);

    return {
      ok: true,
      id: id,
      fileId: fileId,
      thumbId: thumbId,
      fileName: fileName,
      createdAt: createdAt,
    };
  } finally {
    lock.releaseLock();
  }
}

function handleGetThumbs_(payload) {
  var ids = Array.isArray(payload.ids) ? payload.ids : [];
  if (ids.length === 0) {
    return { ok: true, thumbs: {} };
  }

  var limitedIds = ids.slice(0, 15).map(function (id) {
    return String(id);
  });

  var storage = ensureStorage_(false);
  var idToThumbId = {};

  if (storage.sheet) {
    var rows = readAllRows_(storage.sheet);
    for (var i = 0; i < rows.length; i++) {
      if (rows[i].id && rows[i].thumbId) {
        idToThumbId[rows[i].id] = rows[i].thumbId;
      }
    }
  }

  var thumbsFolder = storage.rootFolder
    ? findSubfolder_(storage.rootFolder, THUMBS_FOLDER_NAME)
    : null;

  var thumbs = {};
  for (var j = 0; j < limitedIds.length; j++) {
    var artId = limitedIds[j];
    var file = null;

    if (idToThumbId[artId]) {
      try {
        var candidate = DriveApp.getFileById(idToThumbId[artId]);
        if (!candidate.isTrashed()) {
          file = candidate;
        }
      } catch (e) {
        file = null;
      }
    }

    if (!file && thumbsFolder) {
      var files = thumbsFolder.getFilesByName(artId + '.jpg');
      if (files.hasNext()) {
        file = files.next();
      }
    }

    if (file) {
      try {
        var blob = file.getBlob();
        var mime = blob.getContentType() || 'image/jpeg';
        var encoded = Utilities.base64Encode(blob.getBytes());
        thumbs[artId] = 'data:' + mime + ';base64,' + encoded;
      } catch (readErr) {
        // Skip unreadable file so the rest of the batch succeeds.
      }
    }
  }

  return { ok: true, thumbs: thumbs };
}

function handleGetFull_(payload) {
  var fileId = String(payload.fileId || '').trim();
  if (!fileId) {
    return { ok: false, error: 'Missing fileId' };
  }

  var file = DriveApp.getFileById(fileId);
  if (file.isTrashed()) {
    return { ok: false, error: 'File has been deleted' };
  }

  var blob = file.getBlob();
  var mime = blob.getContentType() || 'image/jpeg';
  var encoded = Utilities.base64Encode(blob.getBytes());

  return {
    ok: true,
    dataUrl: 'data:' + mime + ';base64,' + encoded,
    driveUrl: 'https://drive.google.com/file/d/' + fileId + '/view',
  };
}

function handleUpdateMeta_(payload) {
  var id = sanitizeId_(payload.id);
  if (!id) {
    return { ok: false, error: 'Missing id' };
  }

  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    var storage = ensureStorage_(true);
    var sheet = storage.sheet;
    var match = findRowById_(sheet, id);
    if (!match) {
      return { ok: false, error: 'Item not found: ' + id };
    }

    var item = match.item;
    var newKid =
      payload.kid !== undefined ? sanitizeFolderSegment_(payload.kid || item.kid) : item.kid;
    var newBox = payload.box !== undefined ? normalizeBox_(payload.box) : item.box;
    var newDate =
      payload.date !== undefined ? normalizeDateString_(payload.date) : item.date;
    var newTitle = payload.title !== undefined ? String(payload.title).trim() : item.title;

    // Move Drive folder only if kid or date year changed; do NOT rename Drive files when box changes
    if (item.fileId && (newKid !== item.kid || newDate !== item.date)) {
      try {
        var newYear = newDate.slice(0, 4);
        var oldYear = (item.date || '').slice(0, 4);
        if (newKid !== item.kid || newYear !== oldYear) {
          var file = DriveApp.getFileById(item.fileId);
          if (!file.isTrashed()) {
            var kidFolder = getOrCreateSubfolder_(storage.rootFolder, newKid);
            var yearFolder = getOrCreateSubfolder_(kidFolder, newYear);
            file.moveTo(yearFolder);
          }
        }
      } catch (moveErr) {
        // Keep metadata update resilient even if Drive file move fails.
      }
    }

    var rowNum = match.rowIndex;
    sheet.getRange(rowNum, 2, 1, 4).setNumberFormat('@');
    sheet.getRange(rowNum, 2, 1, 4).setValues([[newKid, newBox, newDate, newTitle]]);

    item.kid = newKid;
    item.box = newBox;
    item.date = newDate;
    item.title = newTitle;

    return { ok: true, item: item };
  } finally {
    lock.releaseLock();
  }
}

function handleBulkAssignBox_(payload) {
  var rawIds = Array.isArray(payload.ids) ? payload.ids : [];
  var box = normalizeBox_(payload.box);

  var idSet = {};
  var hasAny = false;
  for (var i = 0; i < rawIds.length; i++) {
    var cleanId = sanitizeId_(rawIds[i]);
    if (cleanId) {
      idSet[cleanId] = true;
      hasAny = true;
    }
  }

  if (!hasAny) {
    return { ok: true, updatedIds: [], box: box };
  }

  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    var storage = ensureStorage_(false);
    if (!storage.sheet) {
      return { ok: true, updatedIds: [], box: box };
    }

    var sheet = storage.sheet;
    var lastRow = sheet.getLastRow();
    if (lastRow <= 1) {
      return { ok: true, updatedIds: [], box: box };
    }

    var numRows = lastRow - 1;
    var values = sheet.getRange(2, 1, numRows, HEADERS.length).getValues();
    var boxColumn = [];
    var updatedIds = [];

    for (var r = 0; r < values.length; r++) {
      var rowId = String(values[r][0] || '');
      if (rowId && idSet[rowId]) {
        boxColumn.push([box]);
        updatedIds.push(rowId);
      } else {
        boxColumn.push([normalizeBox_(values[r][2])]);
      }
    }

    if (updatedIds.length > 0) {
      var boxRange = sheet.getRange(2, 3, numRows, 1);
      boxRange.setNumberFormat('@');
      boxRange.setValues(boxColumn);
    }

    return {
      ok: true,
      updatedIds: updatedIds,
      box: box,
    };
  } finally {
    lock.releaseLock();
  }
}

function handleReplaceImage_(payload) {
  var id = sanitizeId_(payload.id);
  if (!id) {
    return { ok: false, error: 'Missing id' };
  }
  if (!payload.fullBase64 || !payload.thumbBase64) {
    return { ok: false, error: 'Missing fullBase64 or thumbBase64' };
  }

  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    var storage = ensureStorage_(true);
    var sheet = storage.sheet;
    var match = findRowById_(sheet, id);
    if (!match) {
      return { ok: false, error: 'Item not found: ' + id };
    }

    var item = match.item;
    var oldFileId = item.fileId;
    var oldThumbId = item.thumbId;

    // Resolve parent folder and filename from existing Drive file (standard DriveApp only)
    var parentFolder = null;
    var fileName = item.fileName;
    if (oldFileId) {
      try {
        var oldFile = DriveApp.getFileById(oldFileId);
        if (!fileName) {
          fileName = oldFile.getName();
        }
        var parents = oldFile.getParents();
        while (parents.hasNext()) {
          var folder = parents.next();
          if (!folder.isTrashed()) {
            parentFolder = folder;
            break;
          }
        }
      } catch (e) {
        parentFolder = null;
      }
    }

    if (!parentFolder) {
      var kid = sanitizeFolderSegment_(item.kid || 'Unsorted');
      var date = normalizeDateString_(item.date);
      var year = date.slice(0, 4);
      var kidFolder = getOrCreateSubfolder_(storage.rootFolder, kid);
      parentFolder = getOrCreateSubfolder_(kidFolder, year);
    }

    if (!fileName) {
      var fallbackDate = normalizeDateString_(item.date);
      var shortId = id.replace(/[^a-zA-Z0-9]/g, '').slice(0, 8) || 'art';
      fileName = fallbackDate + '_' + shortId + '.jpg';
    }

    var thumbsFolder = getOrCreateSubfolder_(storage.rootFolder, THUMBS_FOLDER_NAME);

    // Create new rotated files first, then trash old files so data is never lost
    var newFullFile = parentFolder.createFile(base64ToJpegBlob_(payload.fullBase64, fileName));
    var newThumbFile = thumbsFolder.createFile(base64ToJpegBlob_(payload.thumbBase64, id + '.jpg'));

    var newFileId = newFullFile.getId();
    var newThumbId = newThumbFile.getId();

    var rowNum = match.rowIndex;
    sheet.getRange(rowNum, 10, 1, 2).setNumberFormat('@');
    sheet.getRange(rowNum, 10, 1, 2).setValues([[newFileId, newThumbId]]);

    trashFileQuietly_(oldFileId);
    trashFileQuietly_(oldThumbId);

    return {
      ok: true,
      id: id,
      fileId: newFileId,
      thumbId: newThumbId,
    };
  } finally {
    lock.releaseLock();
  }
}

function handleDelete_(payload) {
  var id = sanitizeId_(payload.id);
  if (!id) {
    return { ok: false, error: 'Missing id' };
  }

  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    var storage = ensureStorage_(false);
    if (!storage.sheet) {
      return { ok: false, error: 'Index not found' };
    }

    var match = findRowById_(storage.sheet, id);
    if (!match) {
      return { ok: false, error: 'Item not found: ' + id };
    }

    var item = match.item;
    storage.sheet.deleteRow(match.rowIndex);

    trashFileQuietly_(item.fileId);
    trashFileQuietly_(item.thumbId);

    return { ok: true, id: id };
  } finally {
    lock.releaseLock();
  }
}

/* -------------------------------------------------------------------------- */
/* Storage & Sheet Helpers                                                    */
/* -------------------------------------------------------------------------- */

function ensureStorage_(createIfMissing) {
  var props = PropertiesService.getScriptProperties();
  var rootFolder = null;
  var cachedRootId = props.getProperty('ROOT_FOLDER_ID');

  if (cachedRootId) {
    try {
      var candidateRoot = DriveApp.getFolderById(cachedRootId);
      if (!candidateRoot.isTrashed()) {
        rootFolder = candidateRoot;
      }
    } catch (e) {
      rootFolder = null;
    }
  }

  if (!rootFolder) {
    var rootIter = DriveApp.getFoldersByName(ROOT_FOLDER_NAME);
    while (rootIter.hasNext()) {
      var f = rootIter.next();
      if (!f.isTrashed()) {
        rootFolder = f;
        break;
      }
    }
  }

  if (!rootFolder && createIfMissing) {
    rootFolder = DriveApp.createFolder(ROOT_FOLDER_NAME);
  }

  if (rootFolder) {
    props.setProperty('ROOT_FOLDER_ID', rootFolder.getId());
  }

  var sheet = null;
  var cachedSheetId = props.getProperty('INDEX_SHEET_ID');
  if (cachedSheetId) {
    try {
      var fileCheck = DriveApp.getFileById(cachedSheetId);
      if (!fileCheck.isTrashed()) {
        sheet = SpreadsheetApp.openById(cachedSheetId).getSheets()[0];
      }
    } catch (e) {
      sheet = null;
    }
  }

  if (!sheet && rootFolder) {
    var sheetFiles = rootFolder.getFilesByName(INDEX_SHEET_NAME);
    while (sheetFiles.hasNext()) {
      var sf = sheetFiles.next();
      if (!sf.isTrashed() && sf.getMimeType() === MimeType.GOOGLE_SHEETS) {
        sheet = SpreadsheetApp.openById(sf.getId()).getSheets()[0];
        props.setProperty('INDEX_SHEET_ID', sf.getId());
        break;
      }
    }
  }

  if (!sheet && createIfMissing && rootFolder) {
    var ss = SpreadsheetApp.create(INDEX_SHEET_NAME);
    var ssFile = DriveApp.getFileById(ss.getId());
    ssFile.moveTo(rootFolder);
    sheet = ss.getSheets()[0];
    sheet.setName(INDEX_SHEET_NAME);
    sheet.getRange(1, 1, 1, HEADERS.length).setValues([HEADERS]);
    sheet.setFrozenRows(1);
    props.setProperty('INDEX_SHEET_ID', ss.getId());
  }

  if (sheet && createIfMissing) {
    ensureHeaderRow_(sheet);
  }

  return { rootFolder: rootFolder, sheet: sheet };
}

function ensureHeaderRow_(sheet) {
  if (sheet.getLastRow() === 0) {
    sheet.getRange(1, 1, 1, HEADERS.length).setValues([HEADERS]);
    sheet.setFrozenRows(1);
  }
}

function readAllRows_(sheet) {
  var lastRow = sheet.getLastRow();
  if (lastRow <= 1) {
    return [];
  }

  var values = sheet.getRange(2, 1, lastRow - 1, HEADERS.length).getValues();
  var items = [];
  for (var i = 0; i < values.length; i++) {
    var item = rowArrayToItem_(values[i]);
    if (item.id) {
      items.push(item);
    }
  }
  return items;
}

function findRowById_(sheet, id) {
  var lastRow = sheet.getLastRow();
  if (lastRow <= 1) {
    return null;
  }

  var values = sheet.getRange(2, 1, lastRow - 1, HEADERS.length).getValues();
  for (var i = 0; i < values.length; i++) {
    if (String(values[i][0]) === id) {
      return {
        rowIndex: i + 2,
        item: rowArrayToItem_(values[i]),
      };
    }
  }
  return null;
}

function rowArrayToItem_(row) {
  return {
    id: String(row[0] || ''),
    kid: String(row[1] || ''),
    box: normalizeBox_(row[2]),
    date: formatCellDate_(row[3]),
    title: String(row[4] || ''),
    dominantHex: normalizeHex_(row[5]),
    hue: toNumber_(row[6], 0),
    saturation: toNumber_(row[7], 0),
    lightness: toNumber_(row[8], 50),
    fileId: String(row[9] || ''),
    thumbId: String(row[10] || ''),
    fileName: String(row[11] || ''),
    createdAt: formatCellIso_(row[12]),
  };
}

function findSubfolder_(parent, name) {
  var iter = parent.getFoldersByName(name);
  while (iter.hasNext()) {
    var folder = iter.next();
    if (!folder.isTrashed()) {
      return folder;
    }
  }
  return null;
}

function getOrCreateSubfolder_(parent, name) {
  var existing = findSubfolder_(parent, name);
  return existing || parent.createFolder(name);
}

function trashFileQuietly_(fileId) {
  if (!fileId) return;
  try {
    var f = DriveApp.getFileById(fileId);
    if (!f.isTrashed()) {
      f.setTrashed(true);
    }
  } catch (e) {
    // Already removed or inaccessible.
  }
}

/* -------------------------------------------------------------------------- */
/* Formatting & Utility Helpers                                               */
/* -------------------------------------------------------------------------- */

function jsonResponse_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(
    ContentService.MimeType.JSON
  );
}

function base64ToJpegBlob_(input, filename) {
  var str = String(input || '');
  var commaIdx = str.indexOf(',');
  var rawBase64 = commaIdx !== -1 ? str.slice(commaIdx + 1) : str;
  var bytes = Utilities.base64Decode(rawBase64);
  return Utilities.newBlob(bytes, 'image/jpeg', filename);
}

function sanitizeId_(val) {
  var str = String(val || '').trim();
  return str.replace(/[^a-zA-Z0-9_-]/g, '');
}

function sanitizeFolderSegment_(val) {
  var cleaned = String(val || '')
    .trim()
    .replace(/[\\/:*?"<>|]/g, '-');
  return cleaned || 'Unsorted';
}

function normalizeBox_(val) {
  var trimmed = String(val || '').trim();
  if (!trimmed) return '';
  if (trimmed.toLowerCase() === 'recycled') return 'Recycled';
  return trimmed;
}

function slugify_(val) {
  var cleaned = String(val || '')
    .trim()
    .replace(/[^a-zA-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return cleaned || 'Unsorted';
}

function normalizeDateString_(val) {
  if (val instanceof Date && !isNaN(val.getTime())) {
    return Utilities.formatDate(val, Session.getScriptTimeZone(), 'yyyy-MM-dd');
  }
  var str = String(val || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) {
    return str;
  }
  var parsed = new Date(str);
  if (!isNaN(parsed.getTime())) {
    return Utilities.formatDate(parsed, Session.getScriptTimeZone(), 'yyyy-MM-dd');
  }
  return Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd');
}

function formatCellDate_(val) {
  if (val instanceof Date && !isNaN(val.getTime())) {
    return Utilities.formatDate(val, Session.getScriptTimeZone(), 'yyyy-MM-dd');
  }
  return String(val || '').trim();
}

function formatCellIso_(val) {
  if (val instanceof Date && !isNaN(val.getTime())) {
    return val.toISOString();
  }
  return String(val || '').trim();
}

function normalizeHex_(val) {
  var str = String(val || '').trim();
  if (/^#[0-9a-fA-F]{6}$/.test(str)) {
    return str.toUpperCase();
  }
  return '#E6E2DA';
}

function toNumber_(val, fallback) {
  var num = Number(val);
  return isNaN(num) ? fallback : num;
}
