import React, { useMemo, useState } from 'react';
import {
  Search,
  Printer,
  Download,
  Loader2,
  AlertTriangle,
  Award,
  CheckCircle2,
  MinusCircle,
  ShieldCheck,
  Calendar,
  FileText,
  RotateCcw,
  BookOpen,
  Users,
  ArrowRight,
  Clock,
  XCircle,
  Paperclip
} from 'lucide-react';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import {
  SheetRecord,
  ParentLookupSubmission,
  lookupStudentRecordsForParents
} from '../lib/googleSheets';

interface ParentStudentLookupProps {
  appsScriptUrl: string;
  selectedYear: string;
  previewLocalRecords?: SheetRecord[];
  normalizeStatus: (status?: string) => 'KPM' | 'LUAR KPM (PENGIKTIRAFAN)' | 'LUAR KPM';
  formatTarikhPaparan: (jenisTarikh?: string, tarikhMula?: string, tarikhTamat?: string) => string;
  onPreviewSurat: (info: { nama: string; data: string; pertandingan?: string; murid?: string }) => void;
  onSwitchToSubmit: () => void;
}

interface StudentIdentity {
  key: string;
  nama: string;
  noKp: string;
  aliran: string;
  kelas: string;
  records: SheetRecord[];
  pending: ParentLookupSubmission[];
}

const RANK_PERINGKAT: Record<string, number> = {
  ANTARABANGSA: 5,
  KEBANGSAAN: 4,
  NEGERI: 3,
  DAERAH: 2,
  BAHAGIAN: 2,
  ZON: 2,
  SEKOLAH: 1
};

function getRecognitionMeta(
  status: string | undefined,
  normalizeStatus: (s?: string) => 'KPM' | 'LUAR KPM (PENGIKTIRAFAN)' | 'LUAR KPM'
): {
  category: 'KPM' | 'LUAR KPM (PENGIKTIRAFAN)' | 'LUAR KPM';
  shortLabel: string;
  recognitionText: string;
  printText: string;
  colorClass: string;
  iconType: 'kpm' | 'ada' | 'tiada';
} {
  const norm = normalizeStatus(status);
  if (norm === 'KPM') {
    return {
      category: 'KPM',
      shortLabel: 'KPM',
      recognitionText: 'Anjuran KPM (Diiktiraf)',
      printText: 'KPM\n(Anjuran KPM)',
      colorClass: 'text-emerald-700',
      iconType: 'kpm'
    };
  }
  if (norm === 'LUAR KPM (PENGIKTIRAFAN)') {
    return {
      category: 'LUAR KPM (PENGIKTIRAFAN)',
      shortLabel: 'Luar KPM',
      recognitionText: 'Pengiktirafan KPM: Ada',
      printText: 'LUAR KPM\nPengiktirafan: ADA',
      colorClass: 'text-sky-700',
      iconType: 'ada'
    };
  }
  return {
    category: 'LUAR KPM',
    shortLabel: 'Luar KPM',
    recognitionText: 'Pengiktirafan KPM: Tiada',
    printText: 'LUAR KPM\nPengiktirafan: TIADA',
    colorClass: 'text-amber-700',
    iconType: 'tiada'
  };
}

function isTopAward(pencapaian?: string): boolean {
  const p = (pencapaian || '').trim().toUpperCase();
  return (
    p.includes('JOHAN') ||
    p.includes('EMAS') ||
    p.includes('PERAK') ||
    p.includes('GANGSA') ||
    p.includes('PERTAMA') ||
    p.includes('KEDUA') ||
    p.includes('KETIGA') ||
    p.includes('KE-4') ||
    p.includes('KEEMPAT') ||
    p.includes('KE-5') ||
    p.includes('KELIMA') ||
    p.includes('TEMPAT 1') ||
    p.includes('TEMPAT 2') ||
    p.includes('TEMPAT 3') ||
    p.includes('TERBAIK') ||
    p.includes('ANUGERAH') ||
    p.includes('SAGUHATI')
  );
}

function isPodiumAward(pencapaian?: string): boolean {
  const p = (pencapaian || '').trim().toUpperCase();
  if (p.includes('NAIB JOHAN')) return true;
  return (
    p.includes('JOHAN') ||
    p.includes('EMAS') ||
    p.includes('PERAK') ||
    p.includes('GANGSA') ||
    p.includes('PERTAMA') ||
    p.includes('KEDUA') ||
    p.includes('KETIGA') ||
    p.includes('TEMPAT 1') ||
    p.includes('TEMPAT 2') ||
    p.includes('TEMPAT 3') ||
    p.includes('TERBAIK')
  );
}

function formatMaskedIc(ic?: string): string {
  const digits = (ic || '').replace(/\D/g, '');
  if (digits.length === 12) {
    return `${digits.slice(0, 6)}-${digits.slice(6, 8)}-${digits.slice(8)}`;
  }
  return (ic || '').trim() || '-';
}

function buildStudentIdentities(
  records: SheetRecord[],
  pending: ParentLookupSubmission[]
): StudentIdentity[] {
  const map = new Map<string, StudentIdentity>();

  const getKey = (nama: string, noKp: string) => {
    const ic = (noKp || '').replace(/\D/g, '');
    if (ic.length >= 6) return `IC_${ic}`;
    return `NAME_${nama.trim().toUpperCase()}`;
  };

  records.forEach((r) => {
    const key = getKey(r.nama, r.noKp);
    const existing = map.get(key);
    if (existing) {
      existing.records.push(r);
      if (!existing.noKp && r.noKp) existing.noKp = r.noKp;
      // Keep latest year aliran/kelas if newer
      const existingMaxYear = Math.max(...existing.records.map(x => parseInt(x.tahunKalendar, 10) || 0));
      const thisYear = parseInt(r.tahunKalendar, 10) || 0;
      if (thisYear >= existingMaxYear && r.aliran) {
        existing.aliran = r.aliran;
        existing.kelas = r.kelas;
      }
    } else {
      map.set(key, {
        key,
        nama: r.nama,
        noKp: r.noKp,
        aliran: r.aliran,
        kelas: r.kelas,
        records: [r],
        pending: []
      });
    }
  });

  pending.forEach((p) => {
    const key = getKey(p.nama, p.noKp);
    const existing = map.get(key);
    if (existing) {
      existing.pending.push(p);
    } else {
      map.set(key, {
        key,
        nama: p.nama,
        noKp: p.noKp,
        aliran: p.aliran,
        kelas: p.kelas,
        records: [],
        pending: [p]
      });
    }
  });

  return Array.from(map.values()).sort((a, b) => a.nama.localeCompare(b.nama));
}

function getDateSortValue(r: { tahunKalendar?: string; tarikhMula?: string }): number {
  if (r.tarikhMula && /^\d{4}-\d{2}-\d{2}$/.test(r.tarikhMula.trim())) {
    const t = new Date(r.tarikhMula.trim()).getTime();
    if (!Number.isNaN(t)) return t;
  }
  const y = parseInt(r.tahunKalendar || '0', 10);
  return Number.isNaN(y) ? 0 : new Date(`${y}-01-01`).getTime();
}

export default function ParentStudentLookup({
  appsScriptUrl,
  selectedYear,
  previewLocalRecords,
  normalizeStatus,
  formatTarikhPaparan,
  onPreviewSurat,
  onSwitchToSubmit
}: ParentStudentLookupProps) {
  const [searchInput, setSearchInput] = useState('');
  const [searching, setSearching] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [hasSearched, setHasSearched] = useState(false);
  const [lastSearchedQuery, setLastSearchedQuery] = useState('');
  const [fetchedAt, setFetchedAt] = useState('');
  const [students, setStudents] = useState<StudentIdentity[]>([]);
  const [activeStudentKey, setActiveStudentKey] = useState<string | null>(null);

  // Filters within the selected child's records
  const [yearFilter, setYearFilter] = useState<string>('SEMUA');
  const [statusFilter, setStatusFilter] = useState<'SEMUA' | 'KPM' | 'LUAR KPM (PENGIKTIRAFAN)' | 'LUAR KPM'>('SEMUA');
  const [bahagianFilter, setBahagianFilter] = useState<string>('SEMUA');
  const [pdfBusy, setPdfBusy] = useState(false);

  const activeStudent = useMemo(
    () => students.find(s => s.key === activeStudentKey) || null,
    [students, activeStudentKey]
  );

  const availableYears = useMemo(() => {
    if (!activeStudent) return [];
    const set = new Set<string>();
    activeStudent.records.forEach(r => {
      if (r.tahunKalendar) set.add(r.tahunKalendar);
    });
    activeStudent.pending.forEach(p => {
      if (p.tahunKalendar) set.add(p.tahunKalendar);
    });
    return Array.from(set).sort((a, b) => (parseInt(b, 10) || 0) - (parseInt(a, 10) || 0));
  }, [activeStudent]);

  const availableBahagian = useMemo(() => {
    if (!activeStudent) return [];
    const set = new Set<string>();
    activeStudent.records.forEach(r => {
      if (r.bahagian) set.add(r.bahagian);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [activeStudent]);

  const studentYearRecords = useMemo(() => {
    if (!activeStudent) return [];
    const list = yearFilter === 'SEMUA'
      ? activeStudent.records
      : activeStudent.records.filter(r => r.tahunKalendar === yearFilter);
    return [...list].sort((a, b) => getDateSortValue(b) - getDateSortValue(a));
  }, [activeStudent, yearFilter]);

  const filteredRecords = useMemo(() => {
    return studentYearRecords.filter(r => {
      const matchStatus = statusFilter === 'SEMUA' || normalizeStatus(r.statusPertandingan) === statusFilter;
      const matchBahagian = bahagianFilter === 'SEMUA' || r.bahagian === bahagianFilter;
      return matchStatus && matchBahagian;
    });
  }, [studentYearRecords, statusFilter, bahagianFilter, normalizeStatus]);

  const filteredPending = useMemo(() => {
    if (!activeStudent) return [];
    return activeStudent.pending.filter(p => {
      const matchYear = yearFilter === 'SEMUA' || p.tahunKalendar === yearFilter;
      const matchStatus = statusFilter === 'SEMUA' || normalizeStatus(p.statusPertandingan) === statusFilter;
      const matchBahagian = bahagianFilter === 'SEMUA' || p.bahagian === bahagianFilter;
      return matchYear && matchStatus && matchBahagian;
    });
  }, [activeStudent, yearFilter, statusFilter, bahagianFilter, normalizeStatus]);

  const summary = useMemo(() => {
    const total = studentYearRecords.length;
    const kpmCount = studentYearRecords.filter(r => normalizeStatus(r.statusPertandingan) === 'KPM').length;
    const luarDiiktirafCount = studentYearRecords.filter(r => normalizeStatus(r.statusPertandingan) === 'LUAR KPM (PENGIKTIRAFAN)').length;
    const luarTiadaCount = studentYearRecords.filter(r => normalizeStatus(r.statusPertandingan) === 'LUAR KPM').length;
    const awardCount = studentYearRecords.filter(r => isTopAward(r.pencapaian)).length;

    let highestLevel = '-';
    let highestRank = 0;
    studentYearRecords.forEach(r => {
      const upper = (r.peringkat || '').trim().toUpperCase();
      const rank = RANK_PERINGKAT[upper] || 0;
      if (rank > highestRank) {
        highestRank = rank;
        highestLevel = r.peringkat;
      }
    });

    return {
      total,
      kpmCount,
      luarDiiktirafCount,
      luarTiadaCount,
      awardCount,
      highestLevel
    };
  }, [studentYearRecords, normalizeStatus]);

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    const cleaned = searchInput.trim();
    const digitsOnly = cleaned.replace(/\D/g, '');
    const hasLetters = /[a-zA-Z]/.test(cleaned);

    if (!cleaned) {
      setErrorMsg('Sila masukkan No. KP / MyKid (tanpa sengkang) atau Nama Penuh murid.');
      return;
    }
    if (!hasLetters && digitsOnly.length < 6) {
      setErrorMsg('Sila masukkan sekurang-kurangnya 6 digit No. KP / MyKid (disyorkan 12 digit penuh).');
      return;
    }
    if (hasLetters && cleaned.length < 3) {
      setErrorMsg('Sila masukkan sekurang-kurangnya 3 huruf nama murid.');
      return;
    }

    setSearching(true);
    try {
      const result = await lookupStudentRecordsForParents(appsScriptUrl, cleaned, {
        previewLocalRecords
      });
      const grouped = buildStudentIdentities(result.records, result.pendingSubmissions);
      setStudents(grouped);
      setHasSearched(true);
      setLastSearchedQuery(cleaned);
      setFetchedAt(result.fetchedAt);
      setYearFilter('SEMUA');
      setStatusFilter('SEMUA');
      setBahagianFilter('SEMUA');

      if (grouped.length === 1) {
        setActiveStudentKey(grouped[0].key);
      } else {
        setActiveStudentKey(null);
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Gagal mendapatkan rekod murid. Sila semak sambungan internet dan cuba semula.'
      );
    } finally {
      setSearching(false);
    }
  };

  const handleResetSearch = () => {
    setSearchInput('');
    setHasSearched(false);
    setStudents([]);
    setActiveStudentKey(null);
    setErrorMsg(null);
    setYearFilter('SEMUA');
    setStatusFilter('SEMUA');
    setBahagianFilter('SEMUA');
  };

  const handlePrint = () => {
    window.print();
  };

  const handleDownloadPdf = () => {
    if (!activeStudent) return;
    setPdfBusy(true);
    try {
      const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
      const pageWidth = doc.internal.pageSize.getWidth();

      // Top cheerful accent bar
      doc.setFillColor(2, 132, 199); // Sky 600
      doc.rect(0, 0, pageWidth * 0.72, 4, 'F');
      doc.setFillColor(245, 158, 11); // Amber 500
      doc.rect(pageWidth * 0.72, 0, pageWidth * 0.28, 4, 'F');

      // Header text
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(14);
      doc.setTextColor(15, 23, 42);
      doc.text('SLIP RUJUKAN PENYERTAAN & PENCAPAIAN MURID', 14, 15);

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(9.5);
      doc.setTextColor(71, 85, 105);
      doc.text(
        `SKAUK  •  Rekod Kokurikulum (PAJSK)  •  ${yearFilter === 'SEMUA' ? 'Semua Sesi' : `Sesi ${yearFilter}`}`,
        14,
        21
      );

      // Student profile box
      doc.setDrawColor(203, 213, 225);
      doc.setFillColor(248, 250, 252);
      doc.roundedRect(14, 26, pageWidth - 28, 23, 2.5, 2.5, 'FD');

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8);
      doc.setTextColor(100, 116, 139);
      doc.text('NAMA PENUH MURID', 18, 32);
      doc.text('NO. KP / MYKID', 118, 32);
      doc.text('ALIRAN & KELAS', 18, 42);
      doc.text('TARIKH CETAKAN', 118, 42);

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(10);
      doc.setTextColor(15, 23, 42);
      doc.text(activeStudent.nama, 18, 37, { maxWidth: 96 });
      doc.text(formatMaskedIc(activeStudent.noKp), 118, 37);
      doc.text(`${activeStudent.aliran} (${activeStudent.kelas})`, 18, 46.5);
      doc.setFont('helvetica', 'normal');
      doc.text(new Date().toLocaleDateString('ms-MY', { day: '2-digit', month: '2-digit', year: 'numeric' }), 118, 46.5);

      // Compact summary strip
      const boxY = 53;
      const gap = 3;
      const boxW = (pageWidth - 28 - gap * 3) / 4;
      const stats = [
        { label: 'Jumlah Penyertaan', value: String(summary.total), rgb: [2, 132, 199] as [number, number, number] },
        { label: 'KPM', value: String(summary.kpmCount), rgb: [5, 150, 105] as [number, number, number] },
        { label: 'Luar KPM (Ada)', value: String(summary.luarDiiktirafCount), rgb: [3, 105, 161] as [number, number, number] },
        { label: 'Luar KPM (Tiada)', value: String(summary.luarTiadaCount), rgb: [180, 83, 9] as [number, number, number] }
      ];

      stats.forEach((st, idx) => {
        const x = 14 + idx * (boxW + gap);
        doc.setDrawColor(226, 232, 240);
        doc.setFillColor(255, 255, 255);
        doc.roundedRect(x, boxY, boxW, 13, 2, 2, 'FD');
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(11);
        doc.setTextColor(st.rgb[0], st.rgb[1], st.rgb[2]);
        doc.text(st.value, x + boxW / 2, boxY + 6.5, { align: 'center' });
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(7.2);
        doc.setTextColor(71, 85, 105);
        doc.text(st.label, x + boxW / 2, boxY + 10.7, { align: 'center' });
      });

      const tableRows = filteredRecords.map((r, index) => {
        const meta = getRecognitionMeta(r.statusPertandingan, normalizeStatus);
        const dateStr = formatTarikhPaparan(r.jenisTarikh, r.tarikhMula, r.tarikhTamat) || r.tahunKalendar;
        const activityDetail = `${r.pertandingan}\n${r.bahagian}${r.tahunKalendar ? ` • Sesi ${r.tahunKalendar}` : ''}`;
        return [
          String(index + 1),
          activityDetail,
          dateStr,
          r.peringkat,
          r.pencapaian,
          meta.printText
        ];
      });

      autoTable(doc, {
        startY: 71,
        head: [['Bil', 'Aktiviti / Pertandingan', 'Tarikh', 'Peringkat', 'Pencapaian', 'Status & Pengiktirafan']],
        body: tableRows.length > 0 ? tableRows : [['-', 'Tiada rekod mengikut penapis dipilih.', '-', '-', '-', '-']],
        theme: 'grid',
        styles: {
          fontSize: 8.5,
          cellPadding: 3,
          textColor: [30, 41, 59],
          lineColor: [203, 213, 225],
          lineWidth: 0.25,
          valign: 'middle'
        },
        headStyles: {
          fillColor: [12, 74, 110],
          textColor: [255, 255, 255],
          fontStyle: 'bold',
          halign: 'left'
        },
        columnStyles: {
          0: { halign: 'center', cellWidth: 10 },
          1: { cellWidth: 62 },
          2: { cellWidth: 25 },
          3: { cellWidth: 23 },
          4: { cellWidth: 26, fontStyle: 'bold' },
          5: { cellWidth: 36 }
        },
        didParseCell: (data) => {
          if (data.section === 'body' && data.column.index === 5) {
            const text = String(data.cell.raw || '');
            if (text.includes('TIADA')) {
              data.cell.styles.textColor = [180, 83, 9];
              data.cell.styles.fontStyle = 'bold';
            } else if (text.includes('ADA')) {
              data.cell.styles.textColor = [3, 105, 161];
              data.cell.styles.fontStyle = 'bold';
            } else if (text.startsWith('KPM')) {
              data.cell.styles.textColor = [5, 150, 105];
              data.cell.styles.fontStyle = 'bold';
            }
          }
        },
        didDrawPage: () => {
          const pageH = doc.internal.pageSize.getHeight();
          doc.setFont('helvetica', 'normal');
          doc.setFontSize(7.5);
          doc.setTextColor(100, 116, 139);
          doc.text(
            'Slip ini dijana untuk rujukan ibu bapa / penjaga sahaja. Pengesahan rasmi PAJSK tertakluk kepada rekod Unit Kokurikulum SKAUK.',
            14,
            pageH - 9
          );
        }
      });

      const safeName = activeStudent.nama.replace(/[^A-Z0-9]+/gi, '_').slice(0, 40);
      const suffix = yearFilter === 'SEMUA' ? 'SEMUA_SESI' : yearFilter;
      doc.save(`REKOD_PAJSK_${safeName}_${suffix}.pdf`);
    } finally {
      setPdfBusy(false);
    }
  };

  return (
    <div className="font-parent space-y-6">
      {/* Search Hero Section (hidden when printing a student's report) */}
      <div className={activeStudent ? 'no-print' : ''}>
        {!activeStudent && (
          <div className="bg-white rounded-3xl border border-slate-200/80 shadow-sm overflow-hidden">
            {/* Cheerful geometric header strip (inline SVG accents, crisp & lightweight) */}
            <div className="relative bg-gradient-to-br from-sky-700 via-sky-600 to-cyan-600 px-6 sm:px-9 py-8 sm:py-10 text-white overflow-hidden">
              <svg
                className="absolute right-0 bottom-0 w-64 h-48 opacity-15 pointer-events-none"
                viewBox="0 0 260 180"
                fill="none"
                aria-hidden="true"
              >
                <circle cx="210" cy="40" r="64" fill="#FBBF24" />
                <circle cx="155" cy="145" r="78" fill="#FFFFFF" />
                <rect x="42" y="102" width="44" height="44" rx="12" transform="rotate(14 42 102)" fill="#FDE68A" />
              </svg>

              <div className="relative max-w-2xl space-y-2.5">
                <p className="text-xs font-semibold text-sky-100">
                  Rujukan Rasmi Ibu Bapa &amp; Penjaga · Sesi {selectedYear}
                </p>
                <h2 className="text-2xl sm:text-3xl font-extrabold tracking-tight leading-tight text-balance">
                  Semak Penyertaan &amp; Pencapaian Anak
                </h2>
                <p className="text-sm text-sky-50/95 leading-relaxed max-w-xl">
                  Lihat semua penyertaan, pencapaian, serta status pengiktirafan KPM anak anda di satu tempat. Paparan ini boleh terus dicetak atau disimpan sebagai PDF untuk rujukan keluarga.
                </p>
              </div>
            </div>

            {/* Search Form */}
            <div className="p-6 sm:p-9 space-y-6">
              {!appsScriptUrl.trim() && previewLocalRecords && (
                <div className="p-3.5 rounded-2xl bg-sky-50 border border-sky-200 text-sky-900 text-xs font-medium flex items-start gap-2.5">
                  <BookOpen className="w-4 h-4 text-sky-600 shrink-0 mt-0.5" />
                  <span>
                    Mod Pratonton Guru: Carian sedang menggunakan data sedia ada di papan pemuka sekolah untuk membolehkan anda menguji paparan ibu bapa dan cetakan slip.
                  </span>
                </div>
              )}

              {errorMsg && (
                <div className="p-4 rounded-2xl bg-rose-50 border border-rose-200 text-rose-900 text-sm font-medium flex items-start gap-3">
                  <AlertTriangle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
                  <span>{errorMsg}</span>
                </div>
              )}

              <form onSubmit={handleSearch} className="space-y-3">
                <label
                  htmlFor="parent-lookup-input"
                  className="block text-sm font-semibold text-slate-800"
                >
                  No. KP / MyKid atau Nama Penuh Murid
                </label>
                <div className="flex flex-col sm:flex-row gap-3">
                  <div className="relative flex-1">
                    <Search className="w-5 h-5 text-slate-400 absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      id="parent-lookup-input"
                      type="text"
                      value={searchInput}
                      onChange={(e) => setSearchInput(e.target.value)}
                      placeholder="Contoh: 150101101234 atau nama penuh anak"
                      className="w-full pl-12 pr-4 py-3.5 bg-slate-50 border border-slate-300 rounded-2xl text-sm font-medium text-slate-900 placeholder:text-slate-400 outline-none transition-colors focus:bg-white focus:border-sky-600 focus:ring-4 focus:ring-sky-600/10"
                      autoComplete="off"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={searching}
                    className="inline-flex items-center justify-center gap-2 px-7 py-3.5 rounded-2xl bg-sky-600 hover:bg-sky-700 text-white text-sm font-bold shadow-sm transition-colors cursor-pointer disabled:opacity-60 whitespace-nowrap shrink-0"
                  >
                    {searching ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>Menyemak...</span>
                      </>
                    ) : (
                      <>
                        <span>Semak Rekod</span>
                        <ArrowRight className="w-4 h-4" />
                      </>
                    )}
                  </button>
                </div>
                <p className="text-xs text-slate-500">
                  Disyorkan memasukkan 12 digit No. MyKid tanpa sengkang (<span className="font-parent-mono">-</span>) untuk carian paling tepat dan peribadi.
                </p>
              </form>

              {/* Calm 3-column guidance strip (hairline separated, no nested cards) */}
              <div className="pt-6 border-t border-slate-100 grid grid-cols-1 sm:grid-cols-3 gap-6 text-sm">
                <div className="space-y-1">
                  <div className="flex items-center gap-2 font-bold text-slate-900">
                    <Award className="w-4 h-4 text-amber-500 shrink-0" />
                    <span>Rekod Pencapaian Lengkap</span>
                  </div>
                  <p className="text-xs text-slate-600 leading-relaxed">
                    Menghimpunkan penyertaan sekolah, daerah, negeri, kebangsaan, dan antarabangsa mengikut sesi.
                  </p>
                </div>
                <div className="space-y-1">
                  <div className="flex items-center gap-2 font-bold text-slate-900">
                    <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
                    <span>Status Pengiktirafan Jelas</span>
                  </div>
                  <p className="text-xs text-slate-600 leading-relaxed">
                    Memaparkan sama ada aktiviti Luar KPM mempunyai pengiktirafan KPM (<strong>Ada</strong>) atau tidak (<strong>Tiada</strong>).
                  </p>
                </div>
                <div className="space-y-1">
                  <div className="flex items-center gap-2 font-bold text-slate-900">
                    <Printer className="w-4 h-4 text-sky-600 shrink-0" />
                    <span>Sedia Dicetak &amp; PDF</span>
                  </div>
                  <p className="text-xs text-slate-600 leading-relaxed">
                    Cetak terus dalam format A4 kemas atau muat turun fail PDF untuk simpanan keluarga.
                  </p>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Empty State */}
        {hasSearched && students.length === 0 && (
          <div className="mt-6 bg-white rounded-3xl border border-slate-200/80 p-8 sm:p-10 text-center space-y-4">
            <div className="w-12 h-12 rounded-2xl bg-amber-50 text-amber-600 flex items-center justify-center mx-auto">
              <Search className="w-6 h-6" />
            </div>
            <div className="space-y-1.5 max-w-md mx-auto">
              <h3 className="text-lg font-bold text-slate-900">
                Tiada Rekod Ditemui
              </h3>
              <p className="text-sm text-slate-600 leading-relaxed">
                Kami tidak menemui rekod penyertaan bagi carian <strong>"{lastSearchedQuery}"</strong>. Sila pastikan ejaan nama penuh atau nombor MyKid adalah tepat.
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
              <button
                type="button"
                onClick={handleResetSearch}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-sm font-semibold transition-colors cursor-pointer"
              >
                <RotateCcw className="w-4 h-4" />
                <span>Cuba Carian Lain</span>
              </button>
              <button
                type="button"
                onClick={onSwitchToSubmit}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-900 text-sm font-bold transition-colors cursor-pointer"
              >
                <span>Hantar Pencapaian Baharu</span>
              </button>
            </div>
          </div>
        )}

        {/* Disambiguation List (multiple distinct children matched a name search) */}
        {hasSearched && students.length > 1 && !activeStudent && (
          <div className="mt-6 bg-white rounded-3xl border border-slate-200/80 p-6 sm:p-8 space-y-4">
            <div className="space-y-1">
              <h3 className="text-lg font-bold text-slate-900 flex items-center gap-2">
                <Users className="w-5 h-5 text-sky-600" />
                <span>Pilih Nama Anak Anda</span>
              </h3>
              <p className="text-sm text-slate-600">
                Terdapat {students.length} murid yang sepadan dengan carian <strong>"{lastSearchedQuery}"</strong>. Sila pilih untuk memaparkan slip penyertaan.
              </p>
            </div>

            <div className="divide-y divide-slate-100 border-t border-b border-slate-100">
              {students.map((stu) => (
                <button
                  key={stu.key}
                  type="button"
                  onClick={() => setActiveStudentKey(stu.key)}
                  className="w-full py-4 px-2 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-left hover:bg-sky-50/60 transition-colors cursor-pointer rounded-xl"
                >
                  <div className="space-y-0.5">
                    <p className="text-sm font-bold text-slate-900">{stu.nama}</p>
                    <p className="text-xs text-slate-500 flex flex-wrap items-center gap-x-2">
                      <span>{stu.aliran} ({stu.kelas})</span>
                      {stu.noKp && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-parent-mono tabular-nums">{formatMaskedIc(stu.noKp)}</span>
                        </>
                      )}
                    </p>
                  </div>
                  <div className="flex items-center gap-3 text-xs font-semibold text-sky-700 shrink-0">
                    <span className="tabular-nums">{stu.records.length} rekod rasmi</span>
                    <ArrowRight className="w-4 h-4" />
                  </div>
                </button>
              ))}
            </div>

            <div>
              <button
                type="button"
                onClick={handleResetSearch}
                className="inline-flex items-center gap-1.5 text-sm font-semibold text-slate-600 hover:text-slate-900 cursor-pointer"
              >
                <RotateCcw className="w-4 h-4" />
                <span>Buat carian baru</span>
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Selected Student Results (Screen + Official A4 Print Slip) */}
      {activeStudent && (
        <div className="space-y-5">
          {/* Action Toolbar (Screen only) */}
          <div className="no-print flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={students.length > 1 ? () => setActiveStudentKey(null) : handleResetSearch}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 text-sm font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <RotateCcw className="w-4 h-4" />
                <span>{students.length > 1 ? 'Tukar Murid' : 'Carian Baru'}</span>
              </button>

              {availableYears.length > 1 && (
                <select
                  value={yearFilter}
                  onChange={(e) => setYearFilter(e.target.value)}
                  className="px-4 py-2.5 rounded-xl bg-white border border-slate-200 text-slate-800 text-sm font-semibold outline-none focus:border-sky-600 cursor-pointer"
                  aria-label="Pilih sesi tahun"
                >
                  <option value="SEMUA">Semua Sesi</option>
                  {availableYears.map(yr => (
                    <option key={yr} value={yr}>Sesi {yr}</option>
                  ))}
                </select>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={handleDownloadPdf}
                disabled={pdfBusy}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-white hover:bg-slate-50 border border-slate-300 text-slate-800 text-sm font-semibold transition-colors cursor-pointer disabled:opacity-60 whitespace-nowrap shrink-0"
              >
                {pdfBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4 text-sky-600" />}
                <span>Simpan PDF</span>
              </button>
              <button
                type="button"
                onClick={handlePrint}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-sm font-bold shadow-sm transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <Printer className="w-4 h-4" />
                <span>Cetak Slip Rujukan</span>
              </button>
            </div>
          </div>

          {/* Printable Sheet Container */}
          <article className="bg-white rounded-3xl border border-slate-200/80 shadow-sm overflow-hidden print-reset">
            {/* Subtle cheerful top horizon bar */}
            <div className="h-1.5 bg-gradient-to-r from-sky-600 via-sky-500 to-amber-400" />

            {/* School Document Header */}
            <div className="p-6 sm:p-8 border-b border-slate-200/80 print-avoid-break">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="flex items-center gap-3.5">
                  <img
                    src="https://i.postimg.cc/x1yzrs3k/IMG-20220901-WA0001(1).jpg"
                    alt="Logo SKAU"
                    className="w-12 h-12 object-contain bg-white rounded-xl p-0.5 border border-slate-200 shrink-0"
                    referrerPolicy="no-referrer"
                  />
                  <img
                    src="https://i.postimg.cc/bYsF95Q0/IMG-20220901-WA0002(1).jpg"
                    alt="Logo TS25"
                    className="w-12 h-12 object-contain bg-white rounded-xl p-0.5 border border-slate-200 shrink-0"
                    referrerPolicy="no-referrer"
                  />
                  <div>
                    <h3 className="text-lg sm:text-xl font-extrabold text-slate-900 tracking-tight leading-snug">
                      Slip Rujukan Penyertaan &amp; Pencapaian Murid
                    </h3>
                    <p className="text-xs sm:text-sm text-slate-600 font-medium mt-0.5">
                      SKAUK · Unit Kokurikulum &amp; PAJSK · {yearFilter === 'SEMUA' ? 'Semua Sesi' : `Sesi ${yearFilter}`}
                    </p>
                  </div>
                </div>

                <div className="text-xs text-slate-500 sm:text-right shrink-0">
                  <p className="font-semibold text-slate-700">Tarikh Rujukan</p>
                  <p className="font-parent-mono tabular-nums mt-0.5">
                    {new Date().toLocaleDateString('ms-MY', {
                      day: '2-digit',
                      month: '2-digit',
                      year: 'numeric'
                    })}
                  </p>
                </div>
              </div>

              {/* Student Identity Strip (clean unboxed grid, separated by whitespace) */}
              <div className="mt-6 pt-5 border-t border-slate-100 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="sm:col-span-2">
                  <p className="text-xs font-medium text-slate-500">Nama Penuh Murid</p>
                  <p className="text-base sm:text-lg font-extrabold text-slate-900 mt-0.5 leading-snug">
                    {activeStudent.nama}
                  </p>
                </div>
                <div>
                  <p className="text-xs font-medium text-slate-500">No. KP / MyKid</p>
                  <p className="text-sm font-bold text-slate-800 font-parent-mono tabular-nums mt-1">
                    {formatMaskedIc(activeStudent.noKp)}
                  </p>
                </div>
                <div>
                  <p className="text-xs font-medium text-slate-500">Aliran &amp; Kelas</p>
                  <p className="text-sm font-bold text-slate-800 mt-1">
                    {activeStudent.aliran} · {activeStudent.kelas}
                  </p>
                </div>
              </div>
            </div>

            {/* 4-Column Summary Row */}
            <div className="grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 divide-x divide-slate-200/80 border-b border-slate-200/80 bg-slate-50/70 print-avoid-break">
              <div className="p-5 sm:p-6">
                <p className="text-xs font-medium text-slate-600">Jumlah Penyertaan</p>
                <p className="text-2xl sm:text-3xl font-extrabold text-sky-700 tabular-nums mt-1">
                  {summary.total}
                </p>
                <p className="text-xs text-slate-500 mt-1 tabular-nums">
                  {summary.kpmCount} KPM · {summary.luarDiiktirafCount + summary.luarTiadaCount} Luar KPM
                </p>
              </div>
              <div className="p-5 sm:p-6">
                <p className="text-xs font-medium text-slate-600">Anugerah / Kedudukan</p>
                <p className="text-2xl sm:text-3xl font-extrabold text-amber-600 tabular-nums mt-1">
                  {summary.awardCount}
                </p>
                <p className="text-xs text-slate-500 mt-1">
                  Johan, naib johan, tempat &amp; khas
                </p>
              </div>
              <div className="p-5 sm:p-6">
                <p className="text-xs font-medium text-slate-600">Luar KPM (Diiktiraf)</p>
                <p className="text-2xl sm:text-3xl font-extrabold text-emerald-700 tabular-nums mt-1">
                  {summary.luarDiiktirafCount}
                </p>
                <p className="text-xs text-slate-500 mt-1 tabular-nums">
                  {summary.luarTiadaCount} tiada pengiktirafan
                </p>
              </div>
              <div className="p-5 sm:p-6">
                <p className="text-xs font-medium text-slate-600">Peringkat Tertinggi</p>
                <p className="text-lg sm:text-xl font-extrabold text-slate-900 mt-2 truncate" title={summary.highestLevel}>
                  {summary.highestLevel}
                </p>
                <p className="text-xs text-slate-500 mt-1">
                  Rekod rasmi yang direkodkan
                </p>
              </div>
            </div>

            {/* Interactive Filters (Screen only) */}
            {studentYearRecords.length > 0 && (
              <div className="no-print px-6 sm:px-8 py-4 border-b border-slate-100 flex flex-col md:flex-row md:items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-xl self-start">
                  {([
                    { key: 'SEMUA', label: `Semua (${studentYearRecords.length})` },
                    { key: 'KPM', label: `KPM (${summary.kpmCount})` },
                    { key: 'LUAR KPM (PENGIKTIRAFAN)', label: `Ada Pengiktirafan (${summary.luarDiiktirafCount})` },
                    { key: 'LUAR KPM', label: `Tiada Pengiktirafan (${summary.luarTiadaCount})` }
                  ] as const).map(tab => (
                    <button
                      key={tab.key}
                      type="button"
                      onClick={() => setStatusFilter(tab.key)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 tabular-nums ${
                        statusFilter === tab.key
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>

                {availableBahagian.length > 1 && (
                  <select
                    value={bahagianFilter}
                    onChange={(e) => setBahagianFilter(e.target.value)}
                    className="px-3.5 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs font-semibold text-slate-700 outline-none focus:border-sky-600 cursor-pointer self-start md:self-auto"
                    aria-label="Tapis bahagian kokurikulum"
                  >
                    <option value="SEMUA">Semua Bahagian</option>
                    {availableBahagian.map(b => (
                      <option key={b} value={b}>{b}</option>
                    ))}
                  </select>
                )}
              </div>
            )}

            {/* Official Participation Records Section */}
            <div className="p-6 sm:p-8 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-baseline justify-between gap-1">
                <h4 className="text-base font-bold text-slate-900">
                  Senarai Penyertaan &amp; Pencapaian Rasmi
                </h4>
                <p className="text-xs text-slate-500 tabular-nums">
                  Memaparkan {filteredRecords.length} daripada {studentYearRecords.length} rekod
                </p>
              </div>

              {filteredRecords.length === 0 ? (
                <div className="py-10 px-4 text-center rounded-2xl bg-slate-50 border border-dashed border-slate-200">
                  <p className="text-sm font-medium text-slate-600">
                    Tiada rekod rasmi yang sepadan dengan penapis pilihan ini.
                  </p>
                </div>
              ) : (
                <>
                  {/* Desktop & Print Clean Table */}
                  <div className="hidden md:block print:block overflow-x-auto">
                    <table className="w-full text-left border-collapse print-table">
                      <thead>
                        <tr className="border-b-2 border-slate-200 text-xs font-bold text-slate-600 bg-slate-50/70">
                          <th className="py-3 px-3 text-center w-12">Bil.</th>
                          <th className="py-3 px-3">Aktiviti / Pertandingan</th>
                          <th className="py-3 px-3 w-32">Tarikh</th>
                          <th className="py-3 px-3 w-28">Peringkat</th>
                          <th className="py-3 px-3 w-36">Pencapaian</th>
                          <th className="py-3 px-3 w-52">Status &amp; Pengiktirafan KPM</th>
                          <th className="py-3 px-3 w-32 no-print text-right">Lampiran</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 text-sm">
                        {filteredRecords.map((rec, idx) => {
                          const meta = getRecognitionMeta(rec.statusPertandingan, normalizeStatus);
                          const dateStr = formatTarikhPaparan(rec.jenisTarikh, rec.tarikhMula, rec.tarikhTamat) || `Sesi ${rec.tahunKalendar}`;
                          const podium = isPodiumAward(rec.pencapaian);
                          return (
                            <tr key={rec.id} className="hover:bg-slate-50/60 transition-colors print-avoid-break">
                              <td className="py-4 px-3 text-center text-slate-500 font-parent-mono tabular-nums text-xs align-top">
                                {idx + 1}
                              </td>
                              <td className="py-4 px-3 align-top">
                                <p className="font-bold text-slate-900 leading-snug">
                                  {rec.pertandingan}
                                </p>
                                <p className="text-xs text-slate-500 mt-1 flex flex-wrap items-center gap-x-1.5">
                                  <span>{rec.bahagian}</span>
                                  <span aria-hidden="true">·</span>
                                  <span>Sesi {rec.tahunKalendar}</span>
                                  {rec.guruPengiring && rec.guruPengiring.length > 0 && (
                                    <>
                                      <span aria-hidden="true">·</span>
                                      <span>Guru: {rec.guruPengiring.join(', ')}</span>
                                    </>
                                  )}
                                </p>
                              </td>
                              <td className="py-4 px-3 text-xs text-slate-700 font-parent-mono tabular-nums align-top whitespace-nowrap">
                                {dateStr}
                              </td>
                              <td className="py-4 px-3 text-xs font-semibold text-slate-800 align-top">
                                {rec.peringkat}
                              </td>
                              <td className="py-4 px-3 align-top">
                                <span className={`inline-flex items-center gap-1.5 text-xs font-bold ${
                                  podium ? 'text-amber-700' : 'text-slate-800'
                                }`}>
                                  {podium && <Award className="w-3.5 h-3.5 text-amber-500 shrink-0" />}
                                  <span>{rec.pencapaian}</span>
                                </span>
                              </td>
                              <td className="py-4 px-3 align-top">
                                <div className="space-y-0.5">
                                  <p className="text-xs font-bold text-slate-900">
                                    {meta.shortLabel}
                                  </p>
                                  <p className={`inline-flex items-center gap-1.5 text-xs font-semibold ${meta.colorClass}`}>
                                    {meta.iconType === 'kpm' && <ShieldCheck className="w-3.5 h-3.5 shrink-0" />}
                                    {meta.iconType === 'ada' && <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />}
                                    {meta.iconType === 'tiada' && <MinusCircle className="w-3.5 h-3.5 shrink-0" />}
                                    <span>{meta.recognitionText}</span>
                                  </p>
                                </div>
                              </td>
                              <td className="py-4 px-3 no-print align-top text-right">
                                <div className="flex flex-col items-end gap-1.5">
                                  {rec.suratPengiktirafanData && (
                                    <button
                                      type="button"
                                      onClick={() => onPreviewSurat({
                                        nama: rec.suratPengiktirafanNama || 'Surat Pengiktirafan KPM',
                                        data: rec.suratPengiktirafanData || '',
                                        pertandingan: rec.pertandingan,
                                        murid: activeStudent.nama
                                      })}
                                      className="inline-flex items-center gap-1 text-xs font-semibold text-sky-700 hover:text-sky-900 hover:underline cursor-pointer whitespace-nowrap"
                                    >
                                      <Paperclip className="w-3 h-3" />
                                      <span>Lihat Surat</span>
                                    </button>
                                  )}
                                  {rec.sijilMuridData && (
                                    <button
                                      type="button"
                                      onClick={() => onPreviewSurat({
                                        nama: rec.sijilMuridNama || 'Sijil Murid',
                                        data: rec.sijilMuridData || '',
                                        pertandingan: rec.pertandingan,
                                        murid: activeStudent.nama
                                      })}
                                      className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 hover:text-emerald-900 hover:underline cursor-pointer whitespace-nowrap"
                                    >
                                      <FileText className="w-3 h-3" />
                                      <span>Lihat Sijil</span>
                                    </button>
                                  )}
                                  {!rec.suratPengiktirafanData && !rec.sijilMuridData && (
                                    <span className="text-xs text-slate-400">—</span>
                                  )}
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  {/* Mobile Clean List (Hidden on print so A4 uses the full table) */}
                  <div className="md:hidden print:hidden divide-y divide-slate-200/80 border-t border-b border-slate-200/80">
                    {filteredRecords.map((rec, idx) => {
                      const meta = getRecognitionMeta(rec.statusPertandingan, normalizeStatus);
                      const dateStr = formatTarikhPaparan(rec.jenisTarikh, rec.tarikhMula, rec.tarikhTamat) || `Sesi ${rec.tahunKalendar}`;
                      const podium = isPodiumAward(rec.pencapaian);
                      return (
                        <div key={rec.id} className="py-4 space-y-2.5">
                          <div className="flex items-start justify-between gap-3">
                            <div className="min-w-0 space-y-1">
                              <p className="text-xs text-slate-500 flex flex-wrap items-center gap-x-1.5">
                                <span className="font-parent-mono tabular-nums">#{idx + 1}</span>
                                <span aria-hidden="true">·</span>
                                <span>{rec.bahagian}</span>
                                <span aria-hidden="true">·</span>
                                <span>{rec.peringkat}</span>
                              </p>
                              <h5 className="text-sm font-bold text-slate-900 leading-snug">
                                {rec.pertandingan}
                              </h5>
                            </div>
                          </div>

                          <div className="grid grid-cols-2 gap-3 text-xs">
                            <div>
                              <p className="text-slate-500">Pencapaian</p>
                              <p className={`inline-flex items-center gap-1 font-bold mt-0.5 ${podium ? 'text-amber-700' : 'text-slate-900'}`}>
                                {podium && <Award className="w-3.5 h-3.5 text-amber-500 shrink-0" />}
                                <span>{rec.pencapaian}</span>
                              </p>
                            </div>
                            <div>
                              <p className="text-slate-500">Tarikh Aktiviti</p>
                              <p className="inline-flex items-center gap-1 text-slate-800 font-parent-mono tabular-nums mt-0.5">
                                <Calendar className="w-3 h-3 text-slate-400 shrink-0" />
                                <span>{dateStr}</span>
                              </p>
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                            <p className={`inline-flex items-center gap-1.5 text-xs font-semibold ${meta.colorClass}`}>
                              {meta.iconType === 'kpm' && <ShieldCheck className="w-3.5 h-3.5 shrink-0" />}
                              {meta.iconType === 'ada' && <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />}
                              {meta.iconType === 'tiada' && <MinusCircle className="w-3.5 h-3.5 shrink-0" />}
                              <span>{meta.shortLabel} · {meta.recognitionText}</span>
                            </p>

                            <div className="flex items-center gap-3">
                              {rec.suratPengiktirafanData && (
                                <button
                                  type="button"
                                  onClick={() => onPreviewSurat({
                                    nama: rec.suratPengiktirafanNama || 'Surat Pengiktirafan KPM',
                                    data: rec.suratPengiktirafanData || '',
                                    pertandingan: rec.pertandingan,
                                    murid: activeStudent.nama
                                  })}
                                  className="text-xs font-semibold text-sky-700 hover:underline cursor-pointer"
                                >
                                  Surat KPM
                                </button>
                              )}
                              {rec.sijilMuridData && (
                                <button
                                  type="button"
                                  onClick={() => onPreviewSurat({
                                    nama: rec.sijilMuridNama || 'Sijil Murid',
                                    data: rec.sijilMuridData || '',
                                    pertandingan: rec.pertandingan,
                                    murid: activeStudent.nama
                                  })}
                                  className="text-xs font-semibold text-emerald-700 hover:underline cursor-pointer"
                                >
                                  Sijil
                                </button>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </>
              )}

              {/* Optional Pending Parent Submissions */}
              {filteredPending.length > 0 && (
                <div className="pt-6 border-t border-slate-200/80 space-y-3 print-avoid-break">
                  <div>
                    <h4 className="text-sm font-bold text-slate-900">
                      Status Kiriman Ibu Bapa (Belum Masuk Rekod Rasmi)
                    </h4>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Rekod di bawah dihantar melalui portal ibu bapa dan masih dalam semakan guru.
                    </p>
                  </div>

                  <div className="divide-y divide-slate-100 border-t border-b border-slate-100">
                    {filteredPending.map((sub) => {
                      const meta = getRecognitionMeta(sub.statusPertandingan, normalizeStatus);
                      const isRejected = sub.statusSemakan === 'DITOLAK';
                      return (
                        <div key={sub.id} className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                          <div className="space-y-0.5">
                            <p className="font-bold text-slate-800">{sub.pertandingan}</p>
                            <p className="text-slate-500">
                              {sub.peringkat} · {sub.pencapaian} · {meta.shortLabel} ({meta.recognitionText})
                            </p>
                          </div>
                          <span className={`inline-flex items-center gap-1.5 font-semibold shrink-0 ${
                            isRejected ? 'text-rose-700' : 'text-amber-700'
                          }`}>
                            {isRejected ? <XCircle className="w-3.5 h-3.5" /> : <Clock className="w-3.5 h-3.5" />}
                            <span>{isRejected ? 'Ditolak' : 'Menunggu Semakan Guru'}</span>
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Recognition Legend & Official Footer */}
              <div className="pt-5 mt-2 border-t border-slate-200/80 flex flex-col sm:flex-row sm:items-start justify-between gap-4 text-xs text-slate-600 print-avoid-break">
                <div className="space-y-1">
                  <p className="font-semibold text-slate-800">Panduan Status Pengiktirafan</p>
                  <p>
                    <strong className="text-emerald-700">KPM:</strong> Program anjuran KPM (diiktiraf).
                    {' · '}
                    <strong className="text-sky-700">Luar KPM (Ada):</strong> Anjuran luar yang mempunyai surat pengiktirafan KPM.
                    {' · '}
                    <strong className="text-amber-700">Luar KPM (Tiada):</strong> Penyertaan luar tanpa surat pengiktirafan KPM.
                  </p>
                </div>
                <div className="sm:text-right text-slate-500 shrink-0 max-w-xs">
                  <p>Dokumen ini untuk rujukan ibu bapa / penjaga sahaja.</p>
                  {fetchedAt && (
                    <p className="mt-0.5 font-parent-mono tabular-nums text-[11px]">
                      Disemak: {fetchedAt}
                    </p>
                  )}
                </div>
              </div>
            </div>
          </article>
        </div>
      )}
    </div>
  );
}
