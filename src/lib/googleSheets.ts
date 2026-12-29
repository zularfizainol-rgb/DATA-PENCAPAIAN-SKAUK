export interface SheetConfig {
  spreadsheetId: string;
  spreadsheetTitle: string;
  sheetTitle: string;
  sheetId: number;
  spreadsheetUrl: string;
}

export interface SheetRecord {
  id: string;
  nama: string;
  noKp: string;
  aliran: string;
  kelas: string;
  bahagian: string;
  pertandingan: string;
  statusPertandingan: string;
  peringkat: string;
  pencapaian: string;
  tahunKalendar: string;
  jenisTarikh?: 'satu_hari' | 'tempoh' | string;
  tarikhMula?: string;
  tarikhTamat?: string;
  suratPengiktirafanNama?: string;
  suratPengiktirafanData?: string;
  sijilMuridNama?: string;
  sijilMuridData?: string;
  guruPengiring?: string[];
  updatedAt?: unknown;
  creatorId?: string;
}

export class SheetApiError extends Error {
  status: number;
  isAuthError: boolean;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'SheetApiError';
    this.status = status;
    this.isAuthError = status === 401;
  }
}

const SHEET_CONFIG_STORAGE_KEY = 'skauk_google_sheet_config';
const ATTACHMENT_CHUNK_SIZE = 45000;
const MAX_ATTACHMENT_CHUNKS = 11; // Columns P..Z (indices 15..25) -> max ~495k chars within default 26-col sheet

export const SHEET_HEADERS = [
  'ID Rekod',
  'Nama Murid',
  'No. KP / MyKid',
  'Aliran',
  'Kelas',
  'Bahagian',
  'Pertandingan / Aktiviti',
  'Status Pertandingan',
  'Peringkat',
  'Pencapaian',
  'Tahun Kalendar',
  'Dikemas Kini',
  'Creator ID',
  'Tarikh Aktiviti',
  'Surat Pengiktirafan (Nama Fail)',
  'Surat Pengiktirafan (Lampiran)'
];

export function loadSavedSheetConfig(): SheetConfig | null {
  try {
    const raw = localStorage.getItem(SHEET_CONFIG_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as SheetConfig;
    if (parsed?.spreadsheetId && parsed?.sheetTitle) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

export function saveSheetConfig(config: SheetConfig | null): void {
  try {
    if (!config) {
      localStorage.removeItem(SHEET_CONFIG_STORAGE_KEY);
    } else {
      localStorage.setItem(SHEET_CONFIG_STORAGE_KEY, JSON.stringify(config));
    }
  } catch (err) {
    console.warn('Tidak dapat menyimpan konfigurasi Google Sheet:', err);
  }
}

export function extractSpreadsheetId(input: string): string {
  const trimmed = input.trim();
  const match = trimmed.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
  return match ? match[1] : trimmed;
}

export function buildSheetConfigFromId(spreadsheetIdInput: string, sheetTitle = 'Rekod Murid', spreadsheetTitle = 'REKOD PENCAPAIAN PAJSK SKAUK'): SheetConfig | null {
  const spreadsheetId = extractSpreadsheetId(spreadsheetIdInput);
  if (!spreadsheetId) return null;
  return {
    spreadsheetId,
    spreadsheetTitle,
    sheetTitle: sheetTitle.trim() || 'Rekod Murid',
    sheetId: 0,
    spreadsheetUrl: `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit`
  };
}

function escapeSheetTitle(title: string): string {
  // Wrap sheet title in single quotes and escape any single quotes inside
  return `'${title.replace(/'/g, "''")}'`;
}

function formatTarikhForSheet(r: SheetRecord): string {
  const mula = (r.tarikhMula || '').trim();
  const tamat = (r.tarikhTamat || '').trim();
  if (!mula) return '-';
  if (r.jenisTarikh === 'tempoh' && tamat && tamat !== mula) {
    return `${mula} hingga ${tamat}`;
  }
  return mula;
}

function parseTarikhFromSheet(raw: string): {
  jenisTarikh: 'satu_hari' | 'tempoh';
  tarikhMula: string;
  tarikhTamat: string;
} {
  const trimmed = (raw || '').trim();
  if (!trimmed || trimmed === '-') {
    return { jenisTarikh: 'satu_hari', tarikhMula: '', tarikhTamat: '' };
  }
  const rangeMatch = trimmed.match(/^(\d{4}-\d{2}-\d{2})\s+(?:hingga|to|-)\s+(\d{4}-\d{2}-\d{2})$/i);
  if (rangeMatch) {
    return {
      jenisTarikh: 'tempoh',
      tarikhMula: rangeMatch[1],
      tarikhTamat: rangeMatch[2]
    };
  }
  return {
    jenisTarikh: 'satu_hari',
    tarikhMula: trimmed,
    tarikhTamat: ''
  };
}

function splitAttachmentChunks(data: string | undefined, padFullRange = false): string[] {
  const clean = (data || '').trim();
  const chunks: string[] = [];
  if (clean) {
    for (let i = 0; i < clean.length && chunks.length < MAX_ATTACHMENT_CHUNKS; i += ATTACHMENT_CHUNK_SIZE) {
      chunks.push(clean.slice(i, i + ATTACHMENT_CHUNK_SIZE));
    }
  }
  if (padFullRange) {
    while (chunks.length < MAX_ATTACHMENT_CHUNKS) {
      chunks.push('');
    }
  } else if (chunks.length === 0) {
    chunks.push('');
  }
  return chunks;
}

export function recordToSheetRow(r: SheetRecord, padAttachmentCols = false): string[] {
  const nowStr = new Date().toLocaleString('ms-MY');
  const suratNama = (r.suratPengiktirafanNama || '').trim();
  const suratData = (r.suratPengiktirafanData || '').trim();
  const sijilNama = (r.sijilMuridNama || '').trim();
  const sijilData = (r.sijilMuridData || '').trim();
  const guruList = (r.guruPengiring || []).map(g => g.trim().toUpperCase()).filter(Boolean);
  const guruStr = guruList.join(', ');
  const hasSijil = sijilNama.length > 0 || sijilData.length > 0;
  const mustPad = padAttachmentCols || guruStr.length > 0 || hasSijil;

  const baseCols = [
    r.id,
    (r.nama || '').trim().toUpperCase(),
    (r.noKp || '').trim(),
    r.aliran || 'Tahun 1',
    r.kelas || 'UIAM',
    r.bahagian || 'Unit Beruniform',
    (r.pertandingan || '').trim().toUpperCase(),
    r.statusPertandingan || 'KPM',
    r.peringkat || 'Daerah',
    r.pencapaian || 'Penyertaan',
    r.tahunKalendar || new Date().getFullYear().toString(),
    nowStr,
    r.creatorId || 'guru_skauk',
    formatTarikhForSheet(r),
    suratNama,
    ...splitAttachmentChunks(suratData, mustPad)
  ];

  if (mustPad) {
    baseCols.push(guruStr);
    if (hasSijil || padAttachmentCols) {
      baseCols.push(sijilNama);
      baseCols.push(...splitAttachmentChunks(sijilData, true));
    }
  }
  return baseCols;
}

async function sheetsFetch<T>(url: string, accessToken: string, options?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...options,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
      ...(options?.headers || {})
    }
  });

  if (!res.ok) {
    let errorMessage = `Ralat Google Sheets (${res.status})`;
    try {
      const errJson = await res.json();
      if (errJson?.error?.message) {
        errorMessage = errJson.error.message;
      }
    } catch {
      // Ignore parse error
    }
    throw new SheetApiError(errorMessage, res.status);
  }

  return res.json() as Promise<T>;
}

/**
 * Inspect spreadsheet metadata (never hardcode tab names like "Sheet1")
 */
export async function inspectSpreadsheet(
  spreadsheetIdInput: string,
  accessToken: string
): Promise<{
  config: SheetConfig;
  hasHeaders: boolean;
  firstRowValues: string[];
}> {
  const spreadsheetId = extractSpreadsheetId(spreadsheetIdInput);
  if (!spreadsheetId) {
    throw new SheetApiError('ID atau pautan Google Sheet tidak sah.', 400);
  }

  const meta = await sheetsFetch<{
    spreadsheetId: string;
    spreadsheetUrl: string;
    properties: { title: string };
    sheets: Array<{ properties: { sheetId: number; title: string } }>;
  }>(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}?fields=spreadsheetId,spreadsheetUrl,properties.title,sheets.properties(sheetId,title)`,
    accessToken
  );

  const preferredSheet =
    meta.sheets?.find(s => s.properties.title.trim().toLowerCase() === 'rekod murid')?.properties ||
    meta.sheets?.find(s => s.properties.title !== PARENT_REVIEW_TAB_NAME)?.properties ||
    meta.sheets?.[0]?.properties;
  if (!preferredSheet) {
    throw new SheetApiError('Tiada tab helaian dijumpai dalam Google Sheet ini.', 400);
  }
  const firstSheet = preferredSheet;

  const config: SheetConfig = {
    spreadsheetId: meta.spreadsheetId,
    spreadsheetTitle: meta.properties?.title || 'Rekod Pencapaian SKAUK',
    sheetTitle: firstSheet.title,
    sheetId: firstSheet.sheetId,
    spreadsheetUrl: meta.spreadsheetUrl || `https://docs.google.com/spreadsheets/d/${meta.spreadsheetId}/edit`
  };

  // Read row 1 to check if all 16 headers are already configured
  const headerRange = `${escapeSheetTitle(config.sheetTitle)}!A1:P1`;
  const headerRes = await sheetsFetch<{ values?: string[][] }>(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(config.spreadsheetId)}/values/${encodeURIComponent(headerRange)}`,
    accessToken
  );

  const firstRowValues = headerRes.values?.[0] || [];
  const hasHeaders =
    firstRowValues.length >= SHEET_HEADERS.length &&
    firstRowValues[0]?.trim().toLowerCase() === 'id rekod' &&
    firstRowValues[1]?.trim().toLowerCase() === 'nama murid' &&
    firstRowValues[13]?.trim().toLowerCase() === 'tarikh aktiviti';

  return { config, hasHeaders, firstRowValues };
}

async function ensureMinSheetGrid(
  config: SheetConfig,
  minRows: number,
  minColumns: number,
  accessToken: string
): Promise<void> {
  try {
    const meta = await sheetsFetch<{
      sheets: Array<{ properties: { sheetId: number; title: string; gridProperties?: { rowCount?: number; columnCount?: number } } }>;
    }>(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(config.spreadsheetId)}?fields=sheets.properties(sheetId,title,gridProperties(rowCount,columnCount))`,
      accessToken
    );
    const targetSheet =
      meta.sheets?.find(s => s.properties.title === config.sheetTitle) ||
      meta.sheets?.find(s => s.properties.sheetId === config.sheetId);
    if (!targetSheet) return;

    const targetSheetId = targetSheet.properties.sheetId;
    const currentRows = targetSheet.properties.gridProperties?.rowCount ?? 1000;
    const currentCols = targetSheet.properties.gridProperties?.columnCount ?? 26;
    const requests: Array<Record<string, unknown>> = [];

    if (currentRows < minRows) {
      requests.push({
        appendDimension: {
          sheetId: targetSheetId,
          dimension: 'ROWS',
          length: minRows - currentRows
        }
      });
    }
    if (currentCols < minColumns) {
      requests.push({
        appendDimension: {
          sheetId: targetSheetId,
          dimension: 'COLUMNS',
          length: minColumns - currentCols
        }
      });
    }

    if (requests.length > 0) {
      await sheetsFetch(
        `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(config.spreadsheetId)}:batchUpdate`,
        accessToken,
        {
          method: 'POST',
          body: JSON.stringify({ requests })
        }
      );
    }
  } catch (err) {
    console.warn('Amaran peluasan grid Google Sheet:', err);
  }
}

/**
 * Write standard header row to A1:P1 + AA1 (Guru Pengiring) and freeze row 1
 */
export async function ensureSheetHeaders(config: SheetConfig, accessToken: string): Promise<void> {
  await ensureMinSheetGrid(config, 100, 40, accessToken);

  const range = `${escapeSheetTitle(config.sheetTitle)}!A1:P1`;
  await sheetsFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(config.spreadsheetId)}/values/${encodeURIComponent(range)}?valueInputOption=USER_ENTERED`,
    accessToken,
    {
      method: 'PUT',
      body: JSON.stringify({
        range,
        majorDimension: 'ROWS',
        values: [SHEET_HEADERS]
      })
    }
  );

  // Tulis header kolum AA1..AC1 untuk Guru Pengiring & Sijil Murid
  const extraHeaderRange = `${escapeSheetTitle(config.sheetTitle)}!AA1:AC1`;
  try {
    await sheetsFetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(config.spreadsheetId)}/values/${encodeURIComponent(extraHeaderRange)}?valueInputOption=USER_ENTERED`,
      accessToken,
      {
        method: 'PUT',
        body: JSON.stringify({
          range: extraHeaderRange,
          majorDimension: 'ROWS',
          values: [['Guru Pengiring / Pembimbing / Jurulatih', 'Sijil Pencapaian / Penyertaan (Nama Fail)', 'Sijil Pencapaian / Penyertaan (Lampiran)']]
        })
      }
    );
  } catch (err) {
    console.warn('Amaran menulis header AA1:AC1:', err);
  }

  // Format header row cleanly
  try {
    await sheetsFetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(config.spreadsheetId)}:batchUpdate`,
      accessToken,
      {
        method: 'POST',
        body: JSON.stringify({
          requests: [
            {
              updateSheetProperties: {
                properties: {
                  sheetId: config.sheetId,
                  gridProperties: { frozenRowCount: 1 }
                },
                fields: 'gridProperties.frozenRowCount'
              }
            },
            {
              repeatCell: {
                range: {
                  sheetId: config.sheetId,
                  startRowIndex: 0,
                  endRowIndex: 1,
                  startColumnIndex: 0,
                  endColumnIndex: 27
                },
                cell: {
                  userEnteredFormat: {
                    backgroundColor: { red: 0.06, green: 0.09, blue: 0.16 },
                    textFormat: {
                      foregroundColor: { red: 1, green: 1, blue: 1 },
                      bold: true
                    }
                  }
                },
                fields: 'userEnteredFormat(backgroundColor,textFormat)'
              }
            }
          ]
        })
      }
    );
  } catch (err) {
    console.warn('Amaran pemformatan header Google Sheet:', err);
  }
}

/**
 * Create a brand-new Google Spreadsheet pre-configured for SKAUK student records
 */
export async function createStudentSpreadsheet(accessToken: string, schoolTitle = 'REKOD PENCAPAIAN PAJSK SKAUK'): Promise<SheetConfig> {
  const created = await sheetsFetch<{
    spreadsheetId: string;
    spreadsheetUrl: string;
    properties: { title: string };
    sheets: Array<{ properties: { sheetId: number; title: string } }>;
  }>(
    'https://sheets.googleapis.com/v4/spreadsheets',
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify({
        properties: {
          title: schoolTitle,
          timeZone: 'Asia/Kuala_Lumpur'
        },
        sheets: [
          {
            properties: {
              title: 'Rekod Murid',
              gridProperties: {
                frozenRowCount: 1,
                columnCount: 40
              }
            }
          }
        ]
      })
    }
  );

  const firstSheet = created.sheets[0].properties;
  const config: SheetConfig = {
    spreadsheetId: created.spreadsheetId,
    spreadsheetTitle: created.properties.title,
    sheetTitle: firstSheet.title,
    sheetId: firstSheet.sheetId,
    spreadsheetUrl: created.spreadsheetUrl
  };

  await ensureSheetHeaders(config, accessToken);
  saveSheetConfig(config);
  return config;
}

function parseSheetRowsToRecords(rows: string[][]): SheetRecord[] {
  const records: SheetRecord[] = [];

  rows.forEach((row, idx) => {
    const firstCol = (row[0] || '').trim().toLowerCase();
    const nama = (row[1] || '').trim();
    const pertandingan = (row[6] || '').trim();
    if (firstCol === 'id rekod' || (!nama && !pertandingan)) return;

    const id = (row[0] || '').trim() || `sheet_row_${idx + 2}`;
    const parsedDate = parseTarikhFromSheet(row[13] || '');
    const suratNama = (row[14] || '').trim();
    const suratData = row.slice(15, 26).join('').trim();
    const guruRaw = (row[26] || '').trim();
    const guruPengiring = guruRaw
      ? guruRaw.split(/[,;\n|]+/).map(s => s.trim().toUpperCase()).filter(Boolean)
      : [];
    const sijilNama = (row[27] || '').trim();
    const sijilData = row.slice(28, 39).join('').trim();

    records.push({
      id,
      nama: nama.toUpperCase(),
      noKp: (row[2] || '').trim(),
      aliran: (row[3] || '').trim() || 'Tahun 1',
      kelas: (row[4] || '').trim() || 'UIAM',
      bahagian: (row[5] || '').trim() || 'Unit Beruniform',
      pertandingan: pertandingan.toUpperCase(),
      statusPertandingan: (row[7] || '').trim() || 'KPM',
      peringkat: (row[8] || '').trim() || 'Daerah',
      pencapaian: (row[9] || '').trim() || 'Penyertaan',
      tahunKalendar: (row[10] || '').trim() || new Date().getFullYear().toString(),
      creatorId: (row[12] || '').trim() || 'guru_skauk',
      jenisTarikh: parsedDate.jenisTarikh,
      tarikhMula: parsedDate.tarikhMula,
      tarikhTamat: parsedDate.tarikhTamat,
      suratPengiktirafanNama: suratNama,
      suratPengiktirafanData: suratData,
      sijilMuridNama: sijilNama,
      sijilMuridData: sijilData,
      guruPengiring,
      updatedAt: row[11] || ''
    });
  });

  // Reverse so newest entries appear near top, matching usual order
  return records.reverse();
}

/**
 * Read all student records from Google Sheets (used for backup view & Firebase quota fallback)
 */
export async function fetchRecordsFromSheet(config: SheetConfig, accessToken: string): Promise<SheetRecord[]> {
  // Always inspect metadata to verify current sheet tab name
  const { config: verifiedConfig } = await inspectSpreadsheet(config.spreadsheetId, accessToken);
  if (verifiedConfig.sheetTitle !== config.sheetTitle || verifiedConfig.spreadsheetTitle !== config.spreadsheetTitle) {
    saveSheetConfig(verifiedConfig);
  }

  const range = `${escapeSheetTitle(verifiedConfig.sheetTitle)}!A2:AM`;
  const data = await sheetsFetch<{ values?: string[][] }>(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(verifiedConfig.spreadsheetId)}/values/${encodeURIComponent(range)}`,
    accessToken
  );

  return parseSheetRowsToRecords(data.values || []);
}

/**
 * Read student records across computers via deployed Google Apps Script Web App (no per-teacher OAuth sign-in required)
 */
export async function fetchRecordsViaAppsScript(
  appsScriptUrl: string,
  preferredTab?: string
): Promise<{ config: SheetConfig | null; records: SheetRecord[] }> {
  const cleanUrl = appsScriptUrl.trim();
  if (!cleanUrl) {
    throw new Error('URL Google Apps Script tidak ditetapkan.');
  }

  const separator = cleanUrl.includes('?') ? '&' : '?';
  const tabParam = preferredTab ? `&tab=${encodeURIComponent(preferredTab)}` : '';
  const targetUrl = `${cleanUrl}${separator}action=records${tabParam}`;

  const res = await fetch(targetUrl, {
    method: 'GET',
    redirect: 'follow'
  });

  if (!res.ok) {
    throw new Error(`Pelayan Apps Script memulangkan ralat (${res.status}).`);
  }

  const text = await res.text();
  let json: {
    ok?: boolean;
    error?: string;
    message?: string;
    config?: SheetConfig;
    records?: SheetRecord[];
  };
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error('Respons Apps Script bukan JSON yang sah. Pastikan skrip telah di-deploy sebagai Web App (Who has access: Anyone).');
  }

  if (!json.ok) {
    throw new AppsScriptActionError(json.error || 'Gagal membaca rekod daripada Google Apps Script.');
  }

  if (!Array.isArray(json.records)) {
    throw new AppsScriptActionError(
      'Skrip Apps Script yang di-deploy masih versi lama (belum menyokong bacaan & kemas kini rekod guru). Sila salin kod terkini dari Urus Google Sheets, tampal ke Code.gs, dan Deploy sebagai versi baharu (New version).',
      'OLD_SCRIPT'
    );
  }

  const parsedRecords: SheetRecord[] = json.records.map((r, idx) => ({
    id: (r.id || '').trim() || `apps_script_${idx + 1}`,
    nama: (r.nama || '').trim().toUpperCase(),
    noKp: (r.noKp || '').trim(),
    aliran: (r.aliran || '').trim() || 'Tahun 1',
    kelas: (r.kelas || '').trim() || 'UIAM',
    bahagian: (r.bahagian || '').trim() || 'Unit Beruniform',
    pertandingan: (r.pertandingan || '').trim().toUpperCase(),
    statusPertandingan: (r.statusPertandingan || '').trim() || 'KPM',
    peringkat: (r.peringkat || '').trim() || 'Daerah',
    pencapaian: (r.pencapaian || '').trim() || 'Penyertaan',
    tahunKalendar: (r.tahunKalendar || '').trim() || new Date().getFullYear().toString(),
    jenisTarikh: r.jenisTarikh === 'tempoh' ? 'tempoh' : 'satu_hari',
    tarikhMula: (r.tarikhMula || '').trim(),
    tarikhTamat: (r.tarikhTamat || '').trim(),
    suratPengiktirafanNama: (r.suratPengiktirafanNama || '').trim(),
    suratPengiktirafanData: (r.suratPengiktirafanData || '').trim(),
    sijilMuridNama: (r.sijilMuridNama || '').trim(),
    sijilMuridData: (r.sijilMuridData || '').trim(),
    guruPengiring: Array.isArray(r.guruPengiring)
      ? r.guruPengiring.map(g => String(g).trim().toUpperCase()).filter(Boolean)
      : [],
    updatedAt: r.updatedAt || '',
    creatorId: (r.creatorId || '').trim() || 'guru_skauk'
  }));

  const returnedConfig = json.config?.spreadsheetId ? json.config : null;
  if (returnedConfig) {
    saveSheetConfig(returnedConfig);
  }

  return {
    config: returnedConfig,
    records: parsedRecords
  };
}

/**
 * Fallback read for Google Sheets shared as "Anyone with the link can view" without requiring OAuth login
 */
export async function fetchRecordsFromPublicSheet(
  spreadsheetIdInput: string,
  sheetTitle?: string
): Promise<SheetRecord[]> {
  const spreadsheetId = extractSpreadsheetId(spreadsheetIdInput);
  if (!spreadsheetId) {
    throw new SheetApiError('ID Google Sheet tidak sah.', 400);
  }

  const sheetQuery = sheetTitle ? `&sheet=${encodeURIComponent(sheetTitle)}` : '';
  const url = `https://docs.google.com/spreadsheets/d/${encodeURIComponent(spreadsheetId)}/gviz/tq?tqx=out:json${sheetQuery}`;

  const res = await fetch(url, { method: 'GET' });
  if (!res.ok) {
    throw new SheetApiError(`Google Sheet memerlukan log masuk atau perkongsian umum (${res.status}).`, res.status);
  }

  const rawText = await res.text();
  const match = rawText.match(/google\.visualization\.Query\.setResponse\(([\s\S]*?)\);\s*$/);
  if (!match?.[1]) {
    throw new SheetApiError('Google Sheet ditetapkan sebagai peribadi. Sila log masuk Google atau gunakan mod Apps Script.', 403);
  }

  const parsed = JSON.parse(match[1]) as {
    status?: string;
    table?: {
      rows?: Array<{ c?: Array<{ v?: unknown; f?: string } | null> }>;
    };
  };

  if (parsed.status !== 'ok' || !parsed.table?.rows) {
    throw new SheetApiError('Tidak dapat membaca data daripada Google Sheet ini tanpa log masuk.', 403);
  }

  const stringRows: string[][] = parsed.table.rows.map(row =>
    (row.c || []).map(cell => {
      if (!cell) return '';
      if (cell.f !== undefined && cell.f !== null && String(cell.f).trim() !== '') {
        return String(cell.f);
      }
      if (cell.v === undefined || cell.v === null) return '';
      return String(cell.v);
    })
  );

  return parseSheetRowsToRecords(stringRows);
}

async function findLastUsedRow(config: SheetConfig, accessToken: string): Promise<number> {
  const range = `${escapeSheetTitle(config.sheetTitle)}!A1:B`;
  const res = await sheetsFetch<{ values?: string[][] }>(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(config.spreadsheetId)}/values/${encodeURIComponent(range)}`,
    accessToken
  );
  const rows = res.values || [];
  let lastUsed = 1; // At least row 1 (header)
  for (let i = rows.length - 1; i >= 0; i--) {
    const colA = (rows[i]?.[0] || '').trim();
    const colB = (rows[i]?.[1] || '').trim();
    if (colA || colB) {
      lastUsed = i + 1; // 1-based row number
      break;
    }
  }
  return lastUsed;
}

/**
 * Append one or multiple new records directly after the last non-empty row in Google Sheets
 */
export async function appendRecordsToSheet(
  config: SheetConfig,
  records: SheetRecord[],
  accessToken: string
): Promise<{ startRow: number; endRow: number }> {
  if (records.length === 0) return { startRow: 0, endRow: 0 };

  const lastUsedRow = await findLastUsedRow(config, accessToken);
  const startRow = lastUsedRow + 1;
  const endRow = startRow + records.length - 1;

  await ensureMinSheetGrid(config, endRow + 10, 40, accessToken);

  const BATCH_SIZE = 5;
  for (let i = 0; i < records.length; i += BATCH_SIZE) {
    const chunk = records.slice(i, i + BATCH_SIZE);
    const chunkStart = startRow + i;
    const chunkEnd = chunkStart + chunk.length - 1;
    const range = `${escapeSheetTitle(config.sheetTitle)}!A${chunkStart}:AM${chunkEnd}`;
    const values = chunk.map(r => recordToSheetRow(r, true));

    await sheetsFetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(config.spreadsheetId)}/values/${encodeURIComponent(range)}?valueInputOption=RAW`,
      accessToken,
      {
        method: 'PUT',
        body: JSON.stringify({
          range,
          majorDimension: 'ROWS',
          values
        })
      }
    );
  }

  return { startRow, endRow };
}

/**
 * Find row index (1-based) by record ID in Column A
 */
async function findRowIndexById(config: SheetConfig, recordId: string, accessToken: string): Promise<number | null> {
  const range = `${escapeSheetTitle(config.sheetTitle)}!A:A`;
  const res = await sheetsFetch<{ values?: string[][] }>(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(config.spreadsheetId)}/values/${encodeURIComponent(range)}`,
    accessToken
  );

  const values = res.values || [];
  for (let i = 1; i < values.length; i++) {
    if ((values[i]?.[0] || '').trim() === recordId) {
      return i + 1; // 1-based row number
    }
  }
  return null;
}

/**
 * Update an existing record row in Google Sheets (or append if not present yet)
 */
export async function updateRecordInSheet(
  config: SheetConfig,
  record: SheetRecord,
  accessToken: string
): Promise<'updated' | 'appended'> {
  const rowIndex = await findRowIndexById(config, record.id, accessToken);
  if (rowIndex === null) {
    await appendRecordsToSheet(config, [record], accessToken);
    return 'appended';
  }

  const range = `${escapeSheetTitle(config.sheetTitle)}!A${rowIndex}:AM${rowIndex}`;
  const body = JSON.stringify({
    range,
    majorDimension: 'ROWS',
    values: [recordToSheetRow(record, true)]
  });

  try {
    await sheetsFetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(config.spreadsheetId)}/values/${encodeURIComponent(range)}?valueInputOption=USER_ENTERED`,
      accessToken,
      {
        method: 'PUT',
        body
      }
    );
  } catch (err) {
    if (err instanceof SheetApiError && err.status === 400) {
      await ensureMinSheetGrid(config, rowIndex + 10, 40, accessToken);
      await sheetsFetch(
        `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(config.spreadsheetId)}/values/${encodeURIComponent(range)}?valueInputOption=USER_ENTERED`,
        accessToken,
        {
          method: 'PUT',
          body
        }
      );
    } else {
      throw err;
    }
  }
  return 'updated';
}

/**
 * Delete a specific record row from Google Sheets by ID
 */
export async function deleteRecordFromSheet(
  config: SheetConfig,
  recordId: string,
  accessToken: string
): Promise<boolean> {
  const { config: verifiedConfig } = await inspectSpreadsheet(config.spreadsheetId, accessToken);
  const rowIndex = await findRowIndexById(verifiedConfig, recordId, accessToken);
  if (rowIndex === null) {
    return false;
  }

  // deleteDimension uses 0-based inclusive startIndex, exclusive endIndex
  await sheetsFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(verifiedConfig.spreadsheetId)}:batchUpdate`,
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify({
        requests: [
          {
            deleteDimension: {
              range: {
                sheetId: verifiedConfig.sheetId,
                dimension: 'ROWS',
                startIndex: rowIndex - 1,
                endIndex: rowIndex
              }
            }
          }
        ]
      })
    }
  );
  return true;
}

/**
 * Sync any records that are not yet in Google Sheets (preserving existing rows)
 */
export async function syncMissingRecordsToSheet(
  config: SheetConfig,
  records: SheetRecord[],
  accessToken: string
): Promise<{
  addedCount: number;
  alreadySyncedCount: number;
  startRow: number;
  endRow: number;
  config: SheetConfig;
}> {
  const { config: verifiedConfig, hasHeaders } = await inspectSpreadsheet(config.spreadsheetId, accessToken);
  saveSheetConfig(verifiedConfig);
  if (!hasHeaders) {
    await ensureSheetHeaders(verifiedConfig, accessToken);
  }

  const range = `${escapeSheetTitle(verifiedConfig.sheetTitle)}!A2:A`;
  const existingRes = await sheetsFetch<{ values?: string[][] }>(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(verifiedConfig.spreadsheetId)}/values/${encodeURIComponent(range)}`,
    accessToken
  );

  const existingIds = new Set(
    (existingRes.values || []).map(row => (row[0] || '').trim()).filter(Boolean)
  );

  const missingRecords = records.filter(r => !existingIds.has(r.id));
  let startRow = 0;
  let endRow = 0;
  if (missingRecords.length > 0) {
    // Append oldest first so chronological order is clean in Sheet
    const writeRes = await appendRecordsToSheet(verifiedConfig, [...missingRecords].reverse(), accessToken);
    startRow = writeRes.startRow;
    endRow = writeRes.endRow;
  }

  return {
    addedCount: missingRecords.length,
    alreadySyncedCount: records.length - missingRecords.length,
    startRow,
    endRow,
    config: verifiedConfig
  };
}

// =========================================================================
// PORTAL IBU BAPA (APPS SCRIPT -> TAB "Semakan Ibu Bapa" + GOOGLE DRIVE)
// =========================================================================

export const PARENT_REVIEW_TAB_NAME = 'Semakan Ibu Bapa';
const PARENT_SCRIPT_STORAGE_KEY = 'skauk_parent_apps_script_url';

export const PARENT_REVIEW_HEADERS = [
  'ID Kiriman',
  'Tarikh Hantar',
  'Status Semakan',
  'Nama Murid',
  'No. KP / MyKid',
  'Aliran',
  'Kelas',
  'Bahagian',
  'Pertandingan / Aktiviti',
  'Tarikh Aktiviti',
  'Status Pertandingan',
  'Peringkat',
  'Pencapaian',
  'Tahun Kalendar',
  'Nama Penjaga & Tel',
  'Surat Pengiktirafan (Nama Fail)',
  'Surat Pengiktirafan (Pautan / Data)',
  'Sijil Pencapaian / Penyertaan (Nama Fail)',
  'Sijil Pencapaian / Penyertaan (Pautan / Data)'
];

export interface ParentSubmission {
  id: string;
  rowIndex: number;
  tarikhHantar: string;
  statusSemakan: 'MENUNGGU SEMAKAN' | 'DISAHKAN' | 'DITOLAK' | string;
  nama: string;
  noKp: string;
  aliran: string;
  kelas: string;
  bahagian: string;
  pertandingan: string;
  jenisTarikh: 'satu_hari' | 'tempoh';
  tarikhMula: string;
  tarikhTamat: string;
  statusPertandingan: string;
  peringkat: string;
  pencapaian: string;
  tahunKalendar: string;
  penjagaInfo: string;
  suratPengiktirafanNama: string;
  suratPengiktirafanData: string;
  sijilMuridNama: string;
  sijilMuridData: string;
}

export function loadSavedParentScriptUrl(): string {
  try {
    return localStorage.getItem(PARENT_SCRIPT_STORAGE_KEY) || '';
  } catch {
    return '';
  }
}

export function saveParentScriptUrl(url: string): void {
  try {
    const clean = url.trim();
    if (!clean) {
      localStorage.removeItem(PARENT_SCRIPT_STORAGE_KEY);
    } else {
      localStorage.setItem(PARENT_SCRIPT_STORAGE_KEY, clean);
    }
  } catch {
    // ignore storage errors
  }
}

async function getParentReviewSheetId(spreadsheetId: string, accessToken: string): Promise<number | null> {
  const meta = await sheetsFetch<{
    sheets: Array<{ properties: { sheetId: number; title: string } }>;
  }>(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}?fields=sheets.properties(sheetId,title)`,
    accessToken
  );
  const found = meta.sheets?.find(s => s.properties.title === PARENT_REVIEW_TAB_NAME);
  return found ? found.properties.sheetId : null;
}

export async function ensureParentReviewTab(config: SheetConfig, accessToken: string): Promise<number> {
  let reviewSheetId = await getParentReviewSheetId(config.spreadsheetId, accessToken);

  if (reviewSheetId === null) {
    const addRes = await sheetsFetch<{
      replies: Array<{ addSheet?: { properties: { sheetId: number } } }>;
    }>(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(config.spreadsheetId)}:batchUpdate`,
      accessToken,
      {
        method: 'POST',
        body: JSON.stringify({
          requests: [
            {
              addSheet: {
                properties: {
                  title: PARENT_REVIEW_TAB_NAME,
                  gridProperties: { frozenRowCount: 1, columnCount: 20 }
                }
              }
            }
          ]
        })
      }
    );
    reviewSheetId = addRes.replies?.[0]?.addSheet?.properties?.sheetId ?? 0;
  }

  const range = `${escapeSheetTitle(PARENT_REVIEW_TAB_NAME)}!A1:S1`;
  await sheetsFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(config.spreadsheetId)}/values/${encodeURIComponent(range)}?valueInputOption=USER_ENTERED`,
    accessToken,
    {
      method: 'PUT',
      body: JSON.stringify({
        range,
        majorDimension: 'ROWS',
        values: [PARENT_REVIEW_HEADERS]
      })
    }
  );

  try {
    await sheetsFetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(config.spreadsheetId)}:batchUpdate`,
      accessToken,
      {
        method: 'POST',
        body: JSON.stringify({
          requests: [
            {
              repeatCell: {
                range: {
                  sheetId: reviewSheetId,
                  startRowIndex: 0,
                  endRowIndex: 1,
                  startColumnIndex: 0,
                  endColumnIndex: PARENT_REVIEW_HEADERS.length
                },
                cell: {
                  userEnteredFormat: {
                    backgroundColor: { red: 0.19, green: 0.18, blue: 0.51 },
                    textFormat: {
                      foregroundColor: { red: 1, green: 1, blue: 1 },
                      bold: true
                    }
                  }
                },
                fields: 'userEnteredFormat(backgroundColor,textFormat)'
              }
            }
          ]
        })
      }
    );
  } catch (err) {
    console.warn('Amaran pemformatan tab Semakan Ibu Bapa:', err);
  }

  return reviewSheetId;
}

export async function fetchParentSubmissionsFromSheet(
  config: SheetConfig,
  accessToken: string
): Promise<{ exists: boolean; submissions: ParentSubmission[] }> {
  const reviewSheetId = await getParentReviewSheetId(config.spreadsheetId, accessToken);
  if (reviewSheetId === null) {
    return { exists: false, submissions: [] };
  }

  const range = `${escapeSheetTitle(PARENT_REVIEW_TAB_NAME)}!A2:S`;
  const data = await sheetsFetch<{ values?: string[][] }>(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(config.spreadsheetId)}/values/${encodeURIComponent(range)}`,
    accessToken
  );

  const rows = data.values || [];
  const submissions: ParentSubmission[] = [];

  rows.forEach((row, idx) => {
    const nama = (row[3] || '').trim();
    const pertandingan = (row[8] || '').trim();
    if (!nama && !pertandingan) return;

    const parsedDate = parseTarikhFromSheet(row[9] || '');
    submissions.push({
      id: (row[0] || '').trim() || `parent_row_${idx + 2}`,
      rowIndex: idx + 2,
      tarikhHantar: (row[1] || '').trim(),
      statusSemakan: ((row[2] || '').trim().toUpperCase() || 'MENUNGGU SEMAKAN'),
      nama: nama.toUpperCase(),
      noKp: (row[4] || '').trim(),
      aliran: (row[5] || '').trim() || 'Tahun 1',
      kelas: (row[6] || '').trim() || 'UIAM',
      bahagian: (row[7] || '').trim() || 'Unit Beruniform',
      pertandingan: pertandingan.toUpperCase(),
      jenisTarikh: parsedDate.jenisTarikh,
      tarikhMula: parsedDate.tarikhMula,
      tarikhTamat: parsedDate.tarikhTamat,
      statusPertandingan: (row[10] || '').trim() || 'KPM',
      peringkat: (row[11] || '').trim() || 'Daerah',
      pencapaian: (row[12] || '').trim() || 'Penyertaan',
      tahunKalendar: (row[13] || '').trim() || new Date().getFullYear().toString(),
      penjagaInfo: (row[14] || '').trim(),
      suratPengiktirafanNama: (row[15] || '').trim(),
      suratPengiktirafanData: (row[16] || '').trim(),
      sijilMuridNama: (row[17] || '').trim(),
      sijilMuridData: (row[18] || '').trim()
    });
  });

  // Newest submissions first
  return { exists: true, submissions: submissions.reverse() };
}

export async function updateParentSubmissionStatusInSheet(
  config: SheetConfig,
  rowIndex: number,
  statusSemakan: 'DISAHKAN' | 'DITOLAK' | 'MENUNGGU SEMAKAN',
  accessToken: string
): Promise<void> {
  const range = `${escapeSheetTitle(PARENT_REVIEW_TAB_NAME)}!C${rowIndex}`;
  await sheetsFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(config.spreadsheetId)}/values/${encodeURIComponent(range)}?valueInputOption=USER_ENTERED`,
    accessToken,
    {
      method: 'PUT',
      body: JSON.stringify({
        range,
        majorDimension: 'ROWS',
        values: [[statusSemakan]]
      })
    }
  );
}

export async function deleteParentSubmissionFromSheet(
  config: SheetConfig,
  rowIndex: number,
  accessToken: string
): Promise<boolean> {
  const reviewSheetId = await getParentReviewSheetId(config.spreadsheetId, accessToken);
  if (reviewSheetId === null) return false;

  await sheetsFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(config.spreadsheetId)}:batchUpdate`,
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify({
        requests: [
          {
            deleteDimension: {
              range: {
                sheetId: reviewSheetId,
                dimension: 'ROWS',
                startIndex: rowIndex - 1,
                endIndex: rowIndex
              }
            }
          }
        ]
      })
    }
  );
  return true;
}

export async function submitParentEntryToAppsScript(
  appsScriptUrl: string,
  payload: {
    nama: string;
    noKp: string;
    aliran: string;
    kelas: string;
    bahagian: string;
    pertandingan: string;
    jenisTarikh: 'satu_hari' | 'tempoh';
    tarikhMula: string;
    tarikhTamat: string;
    statusPertandingan: string;
    peringkat: string;
    pencapaian: string;
    tahunKalendar: string;
    penjagaInfo: string;
    fileName?: string;
    fileMimeType?: string;
    fileBase64?: string;
    sijilFileName?: string;
    sijilFileMimeType?: string;
    sijilFileBase64?: string;
  }
): Promise<{ id: string; fileUrl?: string; sijilUrl?: string }> {
  const res = await fetch(appsScriptUrl.trim(), {
    method: 'POST',
    headers: {
      'Content-Type': 'text/plain;charset=utf-8'
    },
    body: JSON.stringify(payload)
  });

  if (!res.ok) {
    throw new Error(`Pelayan Google Apps Script memulangkan ralat (${res.status}).`);
  }

  const json = await res.json() as { ok?: boolean; error?: string; id?: string; fileUrl?: string; sijilUrl?: string };
  if (!json.ok) {
    throw new Error(json.error || 'Gagal menyimpan kiriman ibu bapa ke Google Sheets.');
  }

  return {
    id: json.id || `sub_${Date.now()}`,
    fileUrl: json.fileUrl,
    sijilUrl: json.sijilUrl
  };
}

// =========================================================================
// MOD PENUH GOOGLE SHEETS + APPS SCRIPT (0 KUOTA FIREBASE · TANPA LOG MASUK GURU)
// =========================================================================

export type AppStorageMode = 'firebase' | 'sheets_only';

const STORAGE_MODE_KEY = 'skauk_storage_mode';
const GURU_PIN_STORAGE_KEY = 'skauk_apps_script_guru_pin';

export function loadSavedStorageMode(): AppStorageMode {
  try {
    const val = localStorage.getItem(STORAGE_MODE_KEY);
    return val === 'sheets_only' ? 'sheets_only' : 'firebase';
  } catch {
    return 'firebase';
  }
}

export function saveStorageMode(mode: AppStorageMode): void {
  try {
    localStorage.setItem(STORAGE_MODE_KEY, mode);
  } catch {
    // ignore storage errors
  }
}

export function loadSavedGuruPin(): string {
  try {
    return localStorage.getItem(GURU_PIN_STORAGE_KEY) || '';
  } catch {
    return '';
  }
}

export function saveGuruPin(pin: string): void {
  try {
    const clean = pin.trim();
    if (!clean) {
      localStorage.removeItem(GURU_PIN_STORAGE_KEY);
    } else {
      localStorage.setItem(GURU_PIN_STORAGE_KEY, clean);
    }
  } catch {
    // ignore storage errors
  }
}

export class AppsScriptActionError extends Error {
  code?: string;
  constructor(message: string, code?: string) {
    super(message);
    this.name = 'AppsScriptActionError';
    this.code = code;
  }
}

async function postTeacherActionToAppsScript<T extends { ok?: boolean; error?: string; code?: string }>(
  appsScriptUrl: string,
  payload: Record<string, unknown>
): Promise<T> {
  const cleanUrl = appsScriptUrl.trim();
  if (!cleanUrl) {
    throw new AppsScriptActionError('URL Google Apps Script belum ditetapkan.', 'NO_URL');
  }

  const res = await fetch(cleanUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'text/plain;charset=utf-8'
    },
    body: JSON.stringify(payload)
  });

  if (!res.ok) {
    throw new AppsScriptActionError(`Pelayan Apps Script memulangkan ralat (${res.status}).`);
  }

  const text = await res.text();
  let json: T;
  try {
    json = JSON.parse(text) as T;
  } catch {
    throw new AppsScriptActionError(
      'Respons Apps Script bukan JSON sah. Pastikan skrip telah dikemas kini dan di-deploy sebagai Web App (Who has access: Anyone).'
    );
  }

  if (!json.ok) {
    throw new AppsScriptActionError(json.error || 'Tindakan Apps Script gagal.', json.code);
  }

  return json;
}

export async function createRecordsViaAppsScript(
  appsScriptUrl: string,
  records: SheetRecord[],
  options?: { pin?: string; preferredTab?: string }
): Promise<{ addedCount: number; startRow: number; endRow: number; config?: SheetConfig }> {
  const json = await postTeacherActionToAppsScript<{
    ok: boolean;
    error?: string;
    code?: string;
    addedCount?: number;
    startRow?: number;
    endRow?: number;
    config?: SheetConfig;
  }>(appsScriptUrl, {
    action: 'create_records',
    pin: options?.pin || '',
    tab: options?.preferredTab || '',
    records: records.map(r => ({
      ...r,
      updatedAt: typeof r.updatedAt === 'string' ? r.updatedAt : ''
    }))
  });

  if (typeof json.addedCount !== 'number') {
    throw new AppsScriptActionError(
      'Skrip Apps Script masih versi lama (belum menyokong simpanan rekod guru). Sila salin kod terkini di Urus Google Sheets dan Deploy versi baharu.',
      'OLD_SCRIPT'
    );
  }

  if (json.config?.spreadsheetId) {
    saveSheetConfig(json.config);
  }

  return {
    addedCount: json.addedCount,
    startRow: json.startRow || 0,
    endRow: json.endRow || 0,
    config: json.config
  };
}

export async function updateRecordViaAppsScript(
  appsScriptUrl: string,
  record: SheetRecord,
  options?: { pin?: string; preferredTab?: string }
): Promise<{ mode: 'updated' | 'appended'; rowIndex?: number }> {
  const json = await postTeacherActionToAppsScript<{
    ok: boolean;
    error?: string;
    code?: string;
    mode?: 'updated' | 'appended';
    rowIndex?: number;
  }>(appsScriptUrl, {
    action: 'update_record',
    pin: options?.pin || '',
    tab: options?.preferredTab || '',
    record: {
      ...record,
      updatedAt: typeof record.updatedAt === 'string' ? record.updatedAt : ''
    }
  });

  if (!json.mode) {
    throw new AppsScriptActionError(
      'Skrip Apps Script masih versi lama (belum menyokong kemas kini rekod). Sila salin kod terkini dan Deploy versi baharu.',
      'OLD_SCRIPT'
    );
  }

  return { mode: json.mode, rowIndex: json.rowIndex };
}

export async function deleteRecordViaAppsScript(
  appsScriptUrl: string,
  recordId: string,
  options?: { pin?: string; preferredTab?: string }
): Promise<boolean> {
  const json = await postTeacherActionToAppsScript<{
    ok: boolean;
    error?: string;
    code?: string;
    deleted?: boolean;
  }>(appsScriptUrl, {
    action: 'delete_record',
    pin: options?.pin || '',
    tab: options?.preferredTab || '',
    id: recordId
  });

  if (typeof json.deleted !== 'boolean') {
    throw new AppsScriptActionError(
      'Skrip Apps Script masih versi lama (belum menyokong padam rekod). Sila salin kod terkini dan Deploy versi baharu.',
      'OLD_SCRIPT'
    );
  }

  return json.deleted;
}

export async function fetchParentSubmissionsViaAppsScript(
  appsScriptUrl: string
): Promise<{ exists: boolean; submissions: ParentSubmission[] }> {
  const cleanUrl = appsScriptUrl.trim();
  if (!cleanUrl) {
    throw new AppsScriptActionError('URL Google Apps Script belum ditetapkan.', 'NO_URL');
  }
  const separator = cleanUrl.includes('?') ? '&' : '?';
  const res = await fetch(`${cleanUrl}${separator}action=submissions`, {
    method: 'GET',
    redirect: 'follow'
  });
  if (!res.ok) {
    throw new AppsScriptActionError(`Pelayan Apps Script memulangkan ralat (${res.status}).`);
  }
  const text = await res.text();
  let json: {
    ok?: boolean;
    error?: string;
    exists?: boolean;
    submissions?: ParentSubmission[];
  };
  try {
    json = JSON.parse(text);
  } catch {
    throw new AppsScriptActionError('Respons Apps Script bukan JSON sah.');
  }
  if (!json.ok) {
    throw new AppsScriptActionError(json.error || 'Gagal membaca kiriman ibu bapa daripada Apps Script.');
  }
  if (!Array.isArray(json.submissions)) {
    throw new AppsScriptActionError(
      'Skrip Apps Script masih versi lama (belum menyokong peti masuk semakan ibu bapa). Sila salin kod terkini dan Deploy versi baharu.',
      'OLD_SCRIPT'
    );
  }
  return {
    exists: Boolean(json.exists),
    submissions: json.submissions
  };
}

export async function ensureParentReviewTabViaAppsScript(
  appsScriptUrl: string,
  options?: { pin?: string }
): Promise<void> {
  await postTeacherActionToAppsScript(appsScriptUrl, {
    action: 'ensure_review_tab',
    pin: options?.pin || ''
  });
}

export async function updateParentSubmissionStatusViaAppsScript(
  appsScriptUrl: string,
  submissionId: string,
  rowIndex: number,
  statusSemakan: 'DISAHKAN' | 'DITOLAK' | 'MENUNGGU SEMAKAN',
  options?: { pin?: string }
): Promise<void> {
  await postTeacherActionToAppsScript(appsScriptUrl, {
    action: 'review_status',
    pin: options?.pin || '',
    id: submissionId,
    rowIndex,
    statusSemakan
  });
}

export async function deleteParentSubmissionViaAppsScript(
  appsScriptUrl: string,
  submissionId: string,
  rowIndex: number,
  options?: { pin?: string }
): Promise<void> {
  await postTeacherActionToAppsScript(appsScriptUrl, {
    action: 'review_delete',
    pin: options?.pin || '',
    id: submissionId,
    rowIndex
  });
}

// =========================================================================
// SEMAKAN REKOD ANAK OLEH IBU BAPA (0 KUOTA FIREBASE VIA APPS SCRIPT)
// =========================================================================

export interface ParentLookupSubmission {
  id: string;
  nama: string;
  noKp: string;
  aliran: string;
  kelas: string;
  bahagian: string;
  pertandingan: string;
  jenisTarikh?: 'satu_hari' | 'tempoh' | string;
  tarikhMula?: string;
  tarikhTamat?: string;
  statusPertandingan: string;
  peringkat: string;
  pencapaian: string;
  tahunKalendar: string;
  tarikhHantar?: string;
  statusSemakan: string;
  suratPengiktirafanNama?: string;
  suratPengiktirafanData?: string;
  sijilMuridNama?: string;
  sijilMuridData?: string;
}

export interface ParentLookupResult {
  source: 'apps_script_lookup' | 'apps_script_records' | 'preview_local';
  records: SheetRecord[];
  pendingSubmissions: ParentLookupSubmission[];
  fetchedAt: string;
}

function normalizeIcDigits(value?: string): string {
  return (value || '').replace(/\D/g, '');
}

function normalizeNameForMatch(value?: string): string {
  return (value || '').toUpperCase().replace(/[^A-Z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
}

function matchesStudentLookupQuery(item: { nama?: string; noKp?: string }, rawQuery: string): boolean {
  const cleanDigits = normalizeIcDigits(rawQuery);
  const hasLetters = /[a-zA-Z]/.test(rawQuery);

  if (!hasLetters && cleanDigits.length >= 6) {
    const itemDigits = normalizeIcDigits(item.noKp);
    return Boolean(itemDigits) && itemDigits === cleanDigits;
  }

  const normQuery = normalizeNameForMatch(rawQuery);
  if (normQuery.length < 3) return false;
  const normName = normalizeNameForMatch(item.nama);
  if (!normName) return false;
  if (normName === normQuery || normName.includes(normQuery)) return true;

  const queryTokens = normQuery.split(' ').filter(t => t.length >= 2);
  if (queryTokens.length >= 2) {
    return queryTokens.every(token => normName.includes(token));
  }
  return false;
}

function mapRawLookupRecord(r: Partial<SheetRecord>, idx: number, prefix: string): SheetRecord {
  return {
    id: (r.id || '').trim() || `${prefix}_${idx + 1}`,
    nama: (r.nama || '').trim().toUpperCase(),
    noKp: (r.noKp || '').trim(),
    aliran: (r.aliran || '').trim() || 'Tahun 1',
    kelas: (r.kelas || '').trim() || 'UIAM',
    bahagian: (r.bahagian || '').trim() || 'Unit Beruniform',
    pertandingan: (r.pertandingan || '').trim().toUpperCase(),
    statusPertandingan: (r.statusPertandingan || '').trim() || 'KPM',
    peringkat: (r.peringkat || '').trim() || 'Daerah',
    pencapaian: (r.pencapaian || '').trim() || 'Penyertaan',
    tahunKalendar: (r.tahunKalendar || '').trim() || new Date().getFullYear().toString(),
    jenisTarikh: r.jenisTarikh === 'tempoh' ? 'tempoh' : 'satu_hari',
    tarikhMula: (r.tarikhMula || '').trim(),
    tarikhTamat: (r.tarikhTamat || '').trim(),
    suratPengiktirafanNama: (r.suratPengiktirafanNama || '').trim(),
    suratPengiktirafanData: (r.suratPengiktirafanData || '').trim(),
    sijilMuridNama: (r.sijilMuridNama || '').trim(),
    sijilMuridData: (r.sijilMuridData || '').trim(),
    guruPengiring: Array.isArray(r.guruPengiring)
      ? r.guruPengiring.map(g => String(g).trim().toUpperCase()).filter(Boolean)
      : [],
    updatedAt: r.updatedAt || '',
    creatorId: (r.creatorId || '').trim() || 'guru_skauk'
  };
}

/**
 * Look up a single child's participation records for parents.
 * Prefers server-side Apps Script `action=lookup` for privacy and speed,
 * gracefully falling back to `action=records` (if script is previous version)
 * or local preview records (in teacher preview mode).
 */
export async function lookupStudentRecordsForParents(
  appsScriptUrl: string,
  rawQuery: string,
  options?: {
    previewLocalRecords?: SheetRecord[];
    preferredTab?: string;
  }
): Promise<ParentLookupResult> {
  const query = rawQuery.trim();
  const cleanUrl = appsScriptUrl.trim();
  const nowStr = new Date().toLocaleString('ms-MY');

  // If teacher preview has loaded local records and no Apps Script URL is set
  if (!cleanUrl && options?.previewLocalRecords) {
    const matched = options.previewLocalRecords.filter(r => matchesStudentLookupQuery(r, query));
    return {
      source: 'preview_local',
      records: matched,
      pendingSubmissions: [],
      fetchedAt: nowStr
    };
  }

  if (!cleanUrl) {
    throw new Error('Pautan Apps Script sekolah belum ditetapkan. Sila minta pautan rasmi daripada guru penyelaras PAJSK.');
  }

  // 1) Try fast server-side filtered lookup
  const separator = cleanUrl.includes('?') ? '&' : '?';
  const tabParam = options?.preferredTab ? `&tab=${encodeURIComponent(options.preferredTab)}` : '';
  const lookupUrl = `${cleanUrl}${separator}action=lookup&q=${encodeURIComponent(query)}${tabParam}`;

  let serverError: Error | null = null;
  try {
    const res = await fetch(lookupUrl, { method: 'GET', redirect: 'follow' });
    if (res.ok) {
      const text = await res.text();
      let json: {
        ok?: boolean;
        error?: string;
        mode?: string;
        records?: Partial<SheetRecord>[];
        pendingSubmissions?: ParentLookupSubmission[];
      } | null = null;
      try {
        json = JSON.parse(text);
      } catch {
        json = null;
      }

      if (json && json.ok === false) {
        serverError = new Error(json.error || 'Gagal menyemak rekod murid daripada Google Sheet.');
      } else if (json && json.ok && Array.isArray(json.records)) {
        const records = json.records.map((r, idx) => mapRawLookupRecord(r, idx, 'lookup'));
        const pending = Array.isArray(json.pendingSubmissions)
          ? json.pendingSubmissions
          : [];
        return {
          source: 'apps_script_lookup',
          records,
          pendingSubmissions: pending,
          fetchedAt: nowStr
        };
      }
    }
  } catch (err) {
    serverError = err instanceof Error ? err : new Error('Gagal menghubungi pelayan semakan.');
  }

  // 2) Graceful fallback for existing deployed Apps Script (action=records)
  try {
    const allRes = await fetchRecordsViaAppsScript(cleanUrl, options?.preferredTab);
    const filtered = allRes.records.filter(r => matchesStudentLookupQuery(r, query));
    return {
      source: 'apps_script_records',
      records: filtered,
      pendingSubmissions: [],
      fetchedAt: nowStr
    };
  } catch (fallbackErr) {
    // 3) Teacher preview local fallback if Apps Script unreachable
    if (options?.previewLocalRecords) {
      const matched = options.previewLocalRecords.filter(r => matchesStudentLookupQuery(r, query));
      return {
        source: 'preview_local',
        records: matched,
        pendingSubmissions: [],
        fetchedAt: nowStr
      };
    }
    throw serverError || (fallbackErr instanceof Error ? fallbackErr : new Error('Gagal menyemak rekod murid buat masa ini.'));
  }
}

export function generateParentAppsScriptCode(spreadsheetId?: string, guruPin = ''): string {
  const targetIdLine = spreadsheetId
    ? `var SPREADSHEET_ID = '${spreadsheetId}';`
    : `var SPREADSHEET_ID = SpreadsheetApp.getActiveSpreadsheet().getId();`;
  const escapedPin = guruPin.replace(/\\/g, '\\\\').replace(/'/g, "\\'");

  return `// =========================================================================
// SKRIP RASMI PAJSK SKAUK (MOD PENUH GOOGLE SHEETS + APPS SCRIPT · 0 KUOTA FIREBASE)
// - Guru: Tambah (Individu/Pukal), Edit, Padam, & Semak Ibu Bapa TANPA log masuk Google
// - Ibu Bapa: Hantar pencapaian baharu & semak rekod anak (?action=lookup&q=...)
// =========================================================================
${targetIdLine}
var TAB_REKOD_DEFAULT = 'Rekod Murid';
var TAB_SEMAKAN = 'Semakan Ibu Bapa';
var NAMA_FOLDER_DRIVE = 'SURAT PENGIKTIRAFAN KPM - PAJSK SKAUK';
// Tetapkan Kod PIN Guru di bawah jika mahu mengawal tindakan tambah/edit/padam guru (biarkan '' jika tidak perlu PIN)
var GURU_PIN = '${escapedPin}';
var CHUNK_SIZE = 45000;
var MAX_CHUNKS = 11;

var HEADER_REKOD = [
  'ID Rekod', 'Nama Murid', 'No. KP / MyKid', 'Aliran', 'Kelas', 'Bahagian',
  'Pertandingan / Aktiviti', 'Status Pertandingan', 'Peringkat', 'Pencapaian',
  'Tahun Kalendar', 'Dikemas Kini', 'Creator ID', 'Tarikh Aktiviti',
  'Surat Pengiktirafan (Nama Fail)', 'Surat Pengiktirafan (Lampiran)'
];

var HEADER_SEMAKAN = [
  'ID Kiriman', 'Tarikh Hantar', 'Status Semakan', 'Nama Murid',
  'No. KP / MyKid', 'Aliran', 'Kelas', 'Bahagian',
  'Pertandingan / Aktiviti', 'Tarikh Aktiviti', 'Status Pertandingan',
  'Peringkat', 'Pencapaian', 'Tahun Kalendar', 'Nama Penjaga & Tel',
  'Surat Pengiktirafan (Nama Fail)', 'Surat Pengiktirafan (Pautan / Data)',
  'Sijil Pencapaian / Penyertaan (Nama Fail)', 'Sijil Pencapaian / Penyertaan (Pautan / Data)'
];

function jsonResp_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function sahkanPinGuru_(inputPin) {
  if (!GURU_PIN) return true;
  return String(inputPin || '').trim() === String(GURU_PIN).trim();
}

function dapatkanTabRekod_(ss, requestedTab) {
  var tabName = requestedTab ? String(requestedTab).trim() : '';
  var sheet = tabName ? ss.getSheetByName(tabName) : null;
  if (!sheet) sheet = ss.getSheetByName(TAB_REKOD_DEFAULT);
  if (!sheet) {
    var allSheets = ss.getSheets();
    for (var i = 0; i < allSheets.length; i++) {
      if (allSheets[i].getName() !== TAB_SEMAKAN) {
        sheet = allSheets[i];
        break;
      }
    }
  }
  if (!sheet) {
    sheet = ss.insertSheet(TAB_REKOD_DEFAULT);
  }
  if (sheet.getLastRow() === 0) {
    sheet.getRange(1, 1, 1, HEADER_REKOD.length).setValues([HEADER_REKOD]);
    sheet.getRange(1, 27, 1, 3).setValues([[
      'Guru Pengiring / Pembimbing / Jurulatih',
      'Sijil Pencapaian / Penyertaan (Nama Fail)',
      'Sijil Pencapaian / Penyertaan (Lampiran)'
    ]]);
    sheet.setFrozenRows(1);
  }
  if (sheet.getMaxColumns() < 40) {
    sheet.insertColumnsAfter(sheet.getMaxColumns(), 40 - sheet.getMaxColumns());
  }
  return sheet;
}

function dapatkanTabSemakan_(ss, createIfMissing) {
  var sheet = ss.getSheetByName(TAB_SEMAKAN);
  if (!sheet && createIfMissing) {
    sheet = ss.insertSheet(TAB_SEMAKAN);
    sheet.appendRow(HEADER_SEMAKAN);
    sheet.setFrozenRows(1);
  } else if (sheet && sheet.getLastColumn() < 19) {
    sheet.getRange(1, 18, 1, 2).setValues([[
      'Sijil Pencapaian / Penyertaan (Nama Fail)',
      'Sijil Pencapaian / Penyertaan (Pautan / Data)'
    ]]);
  }
  return sheet;
}

function binaBarisRekod_(r) {
  var nowStr = Utilities.formatDate(new Date(), 'Asia/Kuala_Lumpur', 'dd/MM/yyyy HH:mm');
  var tarikhMula = String(r.tarikhMula || '').trim();
  var tarikhTamat = String(r.tarikhTamat || '').trim();
  var tarikhStr = '-';
  if (tarikhMula) {
    tarikhStr = (r.jenisTarikh === 'tempoh' && tarikhTamat && tarikhTamat !== tarikhMula)
      ? tarikhMula + ' hingga ' + tarikhTamat
      : tarikhMula;
  }

  var suratData = String(r.suratPengiktirafanData || '').trim();
  var suratChunks = [];
  for (var i = 0; i < MAX_CHUNKS; i++) {
    var start = i * CHUNK_SIZE;
    suratChunks.push(start < suratData.length ? suratData.slice(start, start + CHUNK_SIZE) : '');
  }

  var sijilData = String(r.sijilMuridData || '').trim();
  var sijilChunks = [];
  for (var j = 0; j < MAX_CHUNKS; j++) {
    var sStart = j * CHUNK_SIZE;
    sijilChunks.push(sStart < sijilData.length ? sijilData.slice(sStart, sStart + CHUNK_SIZE) : '');
  }

  var guruArr = [];
  if (Array.isArray(r.guruPengiring)) {
    for (var g = 0; g < r.guruPengiring.length; g++) {
      var cleanG = String(r.guruPengiring[g] || '').trim().toUpperCase();
      if (cleanG) guruArr.push(cleanG);
    }
  }

  var row = [
    String(r.id || '').trim() || ('rec_' + Utilities.getUuid().slice(0, 10)),
    String(r.nama || '').trim().toUpperCase(),
    String(r.noKp || '').trim(),
    String(r.aliran || 'Tahun 1').trim(),
    String(r.kelas || 'UIAM').trim(),
    String(r.bahagian || 'Unit Beruniform').trim(),
    String(r.pertandingan || '').trim().toUpperCase(),
    String(r.statusPertandingan || 'KPM').trim(),
    String(r.peringkat || 'Daerah').trim(),
    String(r.pencapaian || 'Penyertaan').trim(),
    String(r.tahunKalendar || new Date().getFullYear()).trim(),
    nowStr,
    String(r.creatorId || 'guru_skauk').trim(),
    tarikhStr,
    String(r.suratPengiktirafanNama || '').trim()
  ];
  row = row.concat(suratChunks);
  row.push(guruArr.join(', '));
  row.push(String(r.sijilMuridNama || '').trim());
  row = row.concat(sijilChunks);
  return row;
}

function cariBarisMengikutId_(sheet, targetId) {
  var idStr = String(targetId || '').trim();
  if (!idStr) return -1;
  var lastRow = sheet.getLastRow();
  if (lastRow < 2) return -1;
  var vals = sheet.getRange(2, 1, lastRow - 1, 1).getValues();
  for (var i = 0; i < vals.length; i++) {
    if (String(vals[i][0] || '').trim() === idStr) {
      return i + 2;
    }
  }
  return -1;
}

function cariBarisTerakhirTerisi_(sheet) {
  var lastRow = sheet.getLastRow();
  if (lastRow < 2) return 1;
  var vals = sheet.getRange(1, 1, lastRow, 2).getValues();
  for (var i = vals.length - 1; i >= 1; i--) {
    if (String(vals[i][0] || '').trim() || String(vals[i][1] || '').trim()) {
      return i + 1;
    }
  }
  return 1;
}

function simpanFailKeDrive_(folder, namaMurid, awalan, fileName, fileMimeType, fileBase64) {
  if (!fileBase64 || !fileMimeType) return '';
  var bytes = Utilities.base64Decode(fileBase64);
  var safeName = (namaMurid || 'MURID') + '_' + awalan + '_' + (fileName || awalan.toLowerCase());
  var blob = Utilities.newBlob(bytes, fileMimeType, safeName);
  var file = folder.createFile(blob);
  try {
    file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  } catch (shareErr) {
    // Abaikan jika dasar domain mengehadkan perkongsian umum
  }
  return file.getUrl();
}

function formatSelTarikh_(val) {
  if (!val) return '';
  if (Object.prototype.toString.call(val) === '[object Date]' && !isNaN(val.getTime())) {
    return Utilities.formatDate(val, 'Asia/Kuala_Lumpur', 'yyyy-MM-dd');
  }
  return String(val).trim();
}

function parseTarikhAktiviti_(rawVal) {
  var trimmed = formatSelTarikh_(rawVal);
  if (!trimmed || trimmed === '-') {
    return { jenisTarikh: 'satu_hari', tarikhMula: '', tarikhTamat: '' };
  }
  var rangeMatch = trimmed.match(/^(\\d{4}-\\d{2}-\\d{2})\\s+(?:hingga|to|-)\\s+(\\d{4}-\\d{2}-\\d{2})$/i);
  if (rangeMatch) {
    return {
      jenisTarikh: 'tempoh',
      tarikhMula: rangeMatch[1],
      tarikhTamat: rangeMatch[2]
    };
  }
  return {
    jenisTarikh: 'satu_hari',
    tarikhMula: trimmed,
    tarikhTamat: ''
  };
}

function doPost(e) {
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var raw = e && e.postData && e.postData.contents ? e.postData.contents : '{}';
    var data = JSON.parse(raw);
    var action = String(data.action || 'submit_parent').trim();
    var ss = SpreadsheetApp.openById(SPREADSHEET_ID);

    // ---- TINDAKAN GURU (DILINDUNGI GURU_PIN JIKA DITETAPKAN) ----
    if (action !== 'submit_parent') {
      if (!sahkanPinGuru_(data.pin)) {
        return jsonResp_({
          ok: false,
          code: 'INVALID_PIN',
          error: 'Kod PIN Guru tidak sah. Sila masukkan Kod PIN Guru yang betul di Urus Google Sheets.'
        });
      }

      if (action === 'create_records') {
        var recs = Array.isArray(data.records) ? data.records : [];
        if (recs.length === 0) {
          return jsonResp_({ ok: true, addedCount: 0, startRow: 0, endRow: 0 });
        }
        var targetSheet = dapatkanTabRekod_(ss, data.tab);
        var lastUsed = cariBarisTerakhirTerisi_(targetSheet);
        var startRow = lastUsed + 1;
        var rows = [];
        for (var i = 0; i < recs.length; i++) {
          rows.push(binaBarisRekod_(recs[i]));
        }
        var endRow = startRow + rows.length - 1;
        if (targetSheet.getMaxRows() < endRow + 5) {
          targetSheet.insertRowsAfter(targetSheet.getMaxRows(), (endRow + 20) - targetSheet.getMaxRows());
        }
        targetSheet.getRange(startRow, 1, rows.length, 39).setValues(rows);
        return jsonResp_({
          ok: true,
          addedCount: rows.length,
          startRow: startRow,
          endRow: endRow,
          config: {
            spreadsheetId: ss.getId(),
            spreadsheetTitle: ss.getName(),
            sheetTitle: targetSheet.getName(),
            sheetId: targetSheet.getSheetId(),
            spreadsheetUrl: ss.getUrl()
          }
        });
      }

      if (action === 'update_record') {
        var rec = data.record || {};
        var uSheet = dapatkanTabRekod_(ss, data.tab);
        var rowData = binaBarisRekod_(rec);
        var foundRow = cariBarisMengikutId_(uSheet, rec.id);
        if (foundRow > 0) {
          uSheet.getRange(foundRow, 1, 1, 39).setValues([rowData]);
          return jsonResp_({ ok: true, mode: 'updated', rowIndex: foundRow });
        } else {
          var nextRow = cariBarisTerakhirTerisi_(uSheet) + 1;
          if (uSheet.getMaxRows() < nextRow + 5) {
            uSheet.insertRowsAfter(uSheet.getMaxRows(), (nextRow + 20) - uSheet.getMaxRows());
          }
          uSheet.getRange(nextRow, 1, 1, 39).setValues([rowData]);
          return jsonResp_({ ok: true, mode: 'appended', rowIndex: nextRow });
        }
      }

      if (action === 'delete_record') {
        var dSheet = dapatkanTabRekod_(ss, data.tab);
        var delRow = cariBarisMengikutId_(dSheet, data.id);
        if (delRow > 0) {
          dSheet.deleteRow(delRow);
          return jsonResp_({ ok: true, deleted: true, rowIndex: delRow });
        }
        return jsonResp_({ ok: true, deleted: false });
      }

      if (action === 'ensure_review_tab') {
        dapatkanTabSemakan_(ss, true);
        return jsonResp_({ ok: true });
      }

      if (action === 'review_status') {
        var sSheet = dapatkanTabSemakan_(ss, false);
        if (!sSheet) return jsonResp_({ ok: false, error: 'Tab Semakan Ibu Bapa belum wujud.' });
        var targetSubRow = cariBarisMengikutId_(sSheet, data.id);
        if (targetSubRow < 0 && data.rowIndex >= 2) targetSubRow = Number(data.rowIndex);
        if (targetSubRow < 2 || targetSubRow > sSheet.getLastRow()) {
          return jsonResp_({ ok: false, error: 'Baris kiriman ibu bapa tidak ditemui.' });
        }
        sSheet.getRange(targetSubRow, 3).setValue(String(data.statusSemakan || 'MENUNGGU SEMAKAN'));
        return jsonResp_({ ok: true, rowIndex: targetSubRow });
      }

      if (action === 'review_delete') {
        var delSubSheet = dapatkanTabSemakan_(ss, false);
        if (!delSubSheet) return jsonResp_({ ok: false, error: 'Tab Semakan Ibu Bapa belum wujud.' });
        var delSubRow = cariBarisMengikutId_(delSubSheet, data.id);
        if (delSubRow < 0 && data.rowIndex >= 2) delSubRow = Number(data.rowIndex);
        if (delSubRow < 2 || delSubRow > delSubSheet.getLastRow()) {
          return jsonResp_({ ok: false, error: 'Baris kiriman ibu bapa tidak ditemui.' });
        }
        delSubSheet.deleteRow(delSubRow);
        return jsonResp_({ ok: true, deleted: true });
      }

      return jsonResp_({ ok: false, error: 'Tindakan tidak dikenali: ' + action });
    }

    // ---- KIRIMAN BORANG IBU BAPA (TIDAK PERLU PIN) ----
    var sheet = dapatkanTabSemakan_(ss, true);
    var fileUrl = '';
    var sijilUrl = '';
    var fileName = String(data.fileName || '').trim();
    var sijilFileName = String(data.sijilFileName || '').trim();

    if ((data.fileBase64 && data.fileMimeType) || (data.sijilFileBase64 && data.sijilFileMimeType)) {
      var folders = DriveApp.getFoldersByName(NAMA_FOLDER_DRIVE);
      var folder = folders.hasNext() ? folders.next() : DriveApp.createFolder(NAMA_FOLDER_DRIVE);
      fileUrl = simpanFailKeDrive_(folder, data.nama, 'SURAT', fileName, data.fileMimeType, data.fileBase64);
      sijilUrl = simpanFailKeDrive_(folder, data.nama, 'SIJIL', sijilFileName, data.sijilFileMimeType, data.sijilFileBase64);
    }

    var idKiriman = 'sub_' + Utilities.getUuid().slice(0, 8);
    var tarikhHantar = Utilities.formatDate(new Date(), 'Asia/Kuala_Lumpur', 'dd/MM/yyyy HH:mm');
    var tarikhAktiviti = '-';
    if (data.tarikhMula) {
      tarikhAktiviti = (data.jenisTarikh === 'tempoh' && data.tarikhTamat && data.tarikhTamat !== data.tarikhMula)
        ? data.tarikhMula + ' hingga ' + data.tarikhTamat
        : data.tarikhMula;
    }

    sheet.appendRow([
      idKiriman,
      tarikhHantar,
      'MENUNGGU SEMAKAN',
      String(data.nama || '').toUpperCase(),
      String(data.noKp || ''),
      data.aliran || 'Tahun 1',
      data.kelas || 'UIAM',
      data.bahagian || 'Unit Beruniform',
      String(data.pertandingan || '').toUpperCase(),
      tarikhAktiviti,
      data.statusPertandingan || 'KPM',
      data.peringkat || 'Daerah',
      data.pencapaian || 'Penyertaan',
      data.tahunKalendar || String(new Date().getFullYear()),
      data.penjagaInfo || '',
      fileName,
      fileUrl,
      sijilFileName,
      sijilUrl
    ]);

    return jsonResp_({ ok: true, id: idKiriman, fileUrl: fileUrl, sijilUrl: sijilUrl });
  } catch (err) {
    return jsonResp_({ ok: false, error: err.toString() });
  } finally {
    lock.releaseLock();
  }
}

function normIc_(val) {
  return String(val || '').replace(/\\D/g, '');
}

function normNama_(val) {
  return String(val || '').toUpperCase().replace(/[^A-Z0-9\\s]/g, ' ').replace(/\\s+/g, ' ').trim();
}

function sepadanCarianMurid_(nama, noKp, rawQuery) {
  var q = String(rawQuery || '').trim();
  if (!q) return false;
  var qDigits = normIc_(q);
  var hasLetters = /[a-zA-Z]/.test(q);
  if (!hasLetters && qDigits.length >= 6) {
    return normIc_(noKp) === qDigits;
  }
  var qNama = normNama_(q);
  if (qNama.length < 3) return false;
  var rNama = normNama_(nama);
  if (!rNama) return false;
  if (rNama === qNama || rNama.indexOf(qNama) !== -1) return true;
  var tokens = qNama.split(' ').filter(function(t) { return t.length >= 2; });
  if (tokens.length >= 2) {
    for (var t = 0; t < tokens.length; t++) {
      if (rNama.indexOf(tokens[t]) === -1) return false;
    }
    return true;
  }
  return false;
}

function doGet(e) {
  try {
    var action = (e && e.parameter && e.parameter.action) ? String(e.parameter.action).trim() : '';
    if (action !== 'records' && action !== 'lookup' && action !== 'submissions') {
      return jsonResp_({ ok: true, message: 'Portal Rasmi PAJSK SKAUK (Google Sheets + Apps Script) Aktif' });
    }

    var ss = SpreadsheetApp.openById(SPREADSHEET_ID);

    if (action === 'submissions') {
      var reviewSheet = dapatkanTabSemakan_(ss, false);
      if (!reviewSheet) {
        return jsonResp_({ ok: true, exists: false, submissions: [] });
      }
      var subs = [];
      var sLastRow = reviewSheet.getLastRow();
      if (sLastRow >= 2) {
        var sLastCol = Math.min(Math.max(reviewSheet.getLastColumn(), 15), 19);
        var sVals = reviewSheet.getRange(2, 1, sLastRow - 1, sLastCol).getValues();
        for (var si = 0; si < sVals.length; si++) {
          var sr = sVals[si];
          var subNama = String(sr[3] || '').trim();
          var subPertandingan = String(sr[8] || '').trim();
          if (!subNama && !subPertandingan) continue;
          var sParsedDate = parseTarikhAktiviti_(sr[9]);
          subs.push({
            id: String(sr[0] || '').trim() || ('parent_row_' + (si + 2)),
            rowIndex: si + 2,
            tarikhHantar: formatSelTarikh_(sr[1]),
            statusSemakan: String(sr[2] || '').trim().toUpperCase() || 'MENUNGGU SEMAKAN',
            nama: subNama.toUpperCase(),
            noKp: String(sr[4] || '').trim(),
            aliran: String(sr[5] || '').trim() || 'Tahun 1',
            kelas: String(sr[6] || '').trim() || 'UIAM',
            bahagian: String(sr[7] || '').trim() || 'Unit Beruniform',
            pertandingan: subPertandingan.toUpperCase(),
            jenisTarikh: sParsedDate.jenisTarikh,
            tarikhMula: sParsedDate.tarikhMula,
            tarikhTamat: sParsedDate.tarikhTamat,
            statusPertandingan: String(sr[10] || '').trim() || 'KPM',
            peringkat: String(sr[11] || '').trim() || 'Daerah',
            pencapaian: String(sr[12] || '').trim() || 'Penyertaan',
            tahunKalendar: String(sr[13] || '').trim() || String(new Date().getFullYear()),
            penjagaInfo: String(sr[14] || '').trim(),
            suratPengiktirafanNama: sr.length > 15 ? String(sr[15] || '').trim() : '',
            suratPengiktirafanData: sr.length > 16 ? String(sr[16] || '').trim() : '',
            sijilMuridNama: sr.length > 17 ? String(sr[17] || '').trim() : '',
            sijilMuridData: sr.length > 18 ? String(sr[18] || '').trim() : ''
          });
        }
        subs.reverse();
      }
      return jsonResp_({ ok: true, exists: true, submissions: subs });
    }

    var lookupQuery = (e && e.parameter && e.parameter.q) ? String(e.parameter.q).trim() : '';
    if (action === 'lookup' && !lookupQuery) {
      return jsonResp_({ ok: false, error: 'Sila masukkan No. KP / MyKid atau Nama Penuh murid.' });
    }
    var requestedTab = (e && e.parameter && e.parameter.tab) ? String(e.parameter.tab).trim() : '';
    var targetSheet = requestedTab ? ss.getSheetByName(requestedTab) : null;
    if (!targetSheet) {
      targetSheet = ss.getSheetByName('Rekod Murid');
    }
    if (!targetSheet) {
      var allSheets = ss.getSheets();
      for (var sIdx = 0; sIdx < allSheets.length; sIdx++) {
        if (allSheets[sIdx].getName() !== TAB_SEMAKAN) {
          targetSheet = allSheets[sIdx];
          break;
        }
      }
    }
    if (!targetSheet) {
      targetSheet = ss.getSheets()[0];
    }

    var config = {
      spreadsheetId: ss.getId(),
      spreadsheetTitle: ss.getName(),
      sheetTitle: targetSheet.getName(),
      sheetId: targetSheet.getSheetId(),
      spreadsheetUrl: ss.getUrl()
    };

    var lastRow = targetSheet.getLastRow();
    var lastCol = Math.min(Math.max(targetSheet.getLastColumn(), 15), 39);
    var records = [];

    if (lastRow >= 2) {
      var values = targetSheet.getRange(2, 1, lastRow - 1, lastCol).getValues();
      for (var i = 0; i < values.length; i++) {
        var row = values[i];
        var nama = String(row[1] || '').trim();
        var pertandingan = String(row[6] || '').trim();
        if (!nama && !pertandingan) continue;

        var parsedDate = parseTarikhAktiviti_(row[13]);
        var suratParts = [];
        for (var p = 15; p <= 25 && p < row.length; p++) {
          if (row[p]) suratParts.push(String(row[p]));
        }
        var guruRaw = row.length > 26 ? String(row[26] || '').trim() : '';
        var guruList = guruRaw
          ? guruRaw.split(/[,;\\n|]+/).map(function(g) { return g.trim().toUpperCase(); }).filter(Boolean)
          : [];
        var sijilNama = row.length > 27 ? String(row[27] || '').trim() : '';
        var sijilParts = [];
        for (var c = 28; c <= 38 && c < row.length; c++) {
          if (row[c]) sijilParts.push(String(row[c]));
        }

        var tahunRaw = row[10];
        var tahunStr = '';
        if (Object.prototype.toString.call(tahunRaw) === '[object Date]' && !isNaN(tahunRaw.getTime())) {
          tahunStr = String(tahunRaw.getFullYear());
        } else {
          tahunStr = String(tahunRaw || '').trim() || String(new Date().getFullYear());
        }

        var updatedRaw = row[11];
        var updatedStr = '';
        if (Object.prototype.toString.call(updatedRaw) === '[object Date]' && !isNaN(updatedRaw.getTime())) {
          updatedStr = Utilities.formatDate(updatedRaw, 'Asia/Kuala_Lumpur', 'dd/MM/yyyy HH:mm');
        } else {
          updatedStr = String(updatedRaw || '');
        }

        var rowNoKp = String(row[2] || '').trim();
        if (action === 'lookup' && !sepadanCarianMurid_(nama, rowNoKp, lookupQuery)) {
          continue;
        }

        records.push({
          id: String(row[0] || '').trim() || ('sheet_row_' + (i + 2)),
          nama: nama.toUpperCase(),
          noKp: rowNoKp,
          aliran: String(row[3] || '').trim() || 'Tahun 1',
          kelas: String(row[4] || '').trim() || 'UIAM',
          bahagian: String(row[5] || '').trim() || 'Unit Beruniform',
          pertandingan: pertandingan.toUpperCase(),
          statusPertandingan: String(row[7] || '').trim() || 'KPM',
          peringkat: String(row[8] || '').trim() || 'Daerah',
          pencapaian: String(row[9] || '').trim() || 'Penyertaan',
          tahunKalendar: tahunStr,
          updatedAt: updatedStr,
          creatorId: String(row[12] || '').trim() || 'guru_skauk',
          jenisTarikh: parsedDate.jenisTarikh,
          tarikhMula: parsedDate.tarikhMula,
          tarikhTamat: parsedDate.tarikhTamat,
          suratPengiktirafanNama: String(row[14] || '').trim(),
          suratPengiktirafanData: suratParts.join('').trim(),
          guruPengiring: guruList,
          sijilMuridNama: sijilNama,
          sijilMuridData: sijilParts.join('').trim()
        });
      }
      records.reverse();
    }

    if (action === 'lookup') {
      var pendingSubmissions = [];
      var semakanSheet = ss.getSheetByName(TAB_SEMAKAN);
      if (semakanSheet && semakanSheet.getLastRow() >= 2) {
        var sLastCol = Math.min(Math.max(semakanSheet.getLastColumn(), 15), 19);
        var sValues = semakanSheet.getRange(2, 1, semakanSheet.getLastRow() - 1, sLastCol).getValues();
        for (var j = 0; j < sValues.length; j++) {
          var sRow = sValues[j];
          var sNama = String(sRow[3] || '').trim();
          var sNoKp = String(sRow[4] || '').trim();
          var sStatus = String(sRow[2] || 'MENUNGGU SEMAKAN').trim().toUpperCase();
          if (sStatus === 'DISAHKAN') continue;
          if (!sepadanCarianMurid_(sNama, sNoKp, lookupQuery)) continue;

          var sDate = parseTarikhAktiviti_(sRow[9]);
          pendingSubmissions.push({
            id: String(sRow[0] || '').trim() || ('sub_row_' + (j + 2)),
            tarikhHantar: formatSelTarikh_(sRow[1]),
            statusSemakan: sStatus,
            nama: sNama.toUpperCase(),
            noKp: sNoKp,
            aliran: String(sRow[5] || '').trim() || 'Tahun 1',
            kelas: String(sRow[6] || '').trim() || 'UIAM',
            bahagian: String(sRow[7] || '').trim() || 'Unit Beruniform',
            pertandingan: String(sRow[8] || '').trim().toUpperCase(),
            jenisTarikh: sDate.jenisTarikh,
            tarikhMula: sDate.tarikhMula,
            tarikhTamat: sDate.tarikhTamat,
            statusPertandingan: String(sRow[10] || '').trim() || 'KPM',
            peringkat: String(sRow[11] || '').trim() || 'Daerah',
            pencapaian: String(sRow[12] || '').trim() || 'Penyertaan',
            tahunKalendar: String(sRow[13] || '').trim() || String(new Date().getFullYear()),
            suratPengiktirafanNama: sRow.length > 15 ? String(sRow[15] || '').trim() : '',
            suratPengiktirafanData: sRow.length > 16 ? String(sRow[16] || '').trim() : '',
            sijilMuridNama: sRow.length > 17 ? String(sRow[17] || '').trim() : '',
            sijilMuridData: sRow.length > 18 ? String(sRow[18] || '').trim() : ''
          });
        }
        pendingSubmissions.reverse();
      }

      return ContentService
        .createTextOutput(JSON.stringify({
          ok: true,
          mode: 'lookup',
          records: records,
          pendingSubmissions: pendingSubmissions
        }))
        .setMimeType(ContentService.MimeType.JSON);
    }

    return ContentService
      .createTextOutput(JSON.stringify({ ok: true, config: config, records: records }))
      .setMimeType(ContentService.MimeType.JSON);
  } catch (err) {
    return ContentService
      .createTextOutput(JSON.stringify({ ok: false, error: err.toString() }))
      .setMimeType(ContentService.MimeType.JSON);
  }
}`;
}

