# K-Sleep Console

Prototipe MVP dari sistem **K-Sleep: Learning While the World Sleeps** (Muhammad Kadafi Naufala, Universitas Bengkulu).

Aplikasi web ini mendemonstrasikan *seluruh loop software* yang dijelaskan di esai, berjalan penuh di browser tanpa hardware apa pun:

1. **Study log** — catat topik yang dipelajari hari ini (kesulitan, mastery, revisit, error). Ini mensimulasikan data yang nanti datang dari LMS.
2. **Priority queue** — sistem menghitung *consolidation need* tiap topik, mengurutkan prioritas, dan memberi setiap topik satu **audio signature** unik: motif suara (urutan nada + ritme + timbre) yang dihasilkan secara deterministik dari nama materi, seperti QR code versi suara. Nama yang sama selalu menghasilkan suara yang sama (penting untuk TMR, karena cue saat belajar harus cocok dengan cue saat tidur). Tiap signature ditampilkan sebagai "barcode suara" berwarna plus kode heksadesimal.
3. **Night timeline** — cue dijadwalkan ke jendela NREM dalam pada siklus tidur awal. Topik prioritas tinggi dicue lebih awal dan lebih sering.
4. **Run night** — seluruh malam dikompres jadi 1–4 menit; tone berbunyi pelan lewat Web Audio (di bawah ambang bangun), kursor bergerak, cue aktif menyala.
5. **Morning report** — reaktivasi per topik, proyeksi kenaikan mastery, dan rekomendasi kurikulum untuk besok.

Semua berjalan **on-device**. Data topik disimpan di `localStorage` browser dan tidak pernah dikirim ke mana pun. Setiap topik bisa di-mute atau dihapus (prinsip *cognitive sovereignty*).

**Mode terang & gelap.** Ada tombol toggle di pojok kanan atas untuk berganti antara mode gelap (nocturnal, default) dan mode terang. Satu logo dipakai untuk keduanya: di mode gelap logo otomatis jadi putih, di mode terang tampil warna aslinya. Pilihan mode diingat di `localStorage`. Panel "night timeline" sengaja tetap gelap di kedua mode karena merepresentasikan malam.

## Cara menjalankan

Klik dua kali `index.html` untuk membukanya di browser. Tidak perlu server atau instalasi.

> Catatan: audio (Web Audio API) baru aktif setelah interaksi pertama, jadi tekan **Run night** atau tombol preview ▶ untuk mendengar tone. Font dimuat dari Google Fonts, jadi tampilan paling rapi saat ada koneksi internet (tanpa internet pun tetap jalan dengan font cadangan).

## Struktur file

```
K-Sleep-App/
├── index.html    struktur halaman & markup (logo di-embed sebagai data URI)
├── styles.css    tema nocturnal, layout, komponen
├── app.js        logika: skoring need, audio signature, penjadwalan cue, Web Audio, laporan pagi
├── assets/
│   └── k-sleep-logo.png   logo K-Sleep resolusi penuh (cadangan)
└── README.md     dokumen ini
```

## Batas prototipe (penting)

Ini **open-loop**: cue dijadwalkan pada jendela NREM yang *diperkirakan*, bukan mendeteksi *sleep spindle* individual secara real time. Deteksi spindle itulah satu-satunya bagian yang nanti membutuhkan **headband EEG** untuk closed-loop timing. Untuk memvalidasi dan mendemokan loop software ini, tidak perlu beli hardware apa pun.

Ini **bukan alat medis** dan bukan klaim peningkatan belajar yang dijamin. TMR (Targeted Memory Reactivation) adalah efek nyata dan tervalidasi, tetapi ukurannya di dunia nyata sederhana dan bervariasi, dan tidur yang terganggu merugikan belajar lebih besar daripada manfaat cue.

## Ide pengembangan berikutnya

- Impor topik dari CSV / integrasi LMS nyata.
- Rekaman suara sebagai cue (selain tone sintetis).
- Mode "real overnight" yang menjadwalkan pada jam asli.
- Lapisan closed-loop dengan headband EEG (Muse S Athena / FRENZ / ZMax) untuk cue yang terkunci spindle.
