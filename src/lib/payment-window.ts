// src/lib/payment-window.ts
// Umur tagihan pembayaran — SATU angka untuk semua payment gateway. Murni, tanpa I/O.
//
// Pesanan yang menunggu bayar MENAHAN STOK (checkout sudah memotongnya), jadi tagihan berumur panjang
// = stok terkunci tanpa uang masuk. Saat umur ini habis, gateway mengirim notifikasi kedaluwarsa →
// webhook membatalkan pesanan & mengembalikan stok. Penyapu cron (expire-orders) memakai angka yang
// SAMA untuk tenggatnya, jadi angka ini tak boleh berbeda antar-gateway: cron tak tahu tagihan sebuah
// pesanan diterbitkan siapa.
//
// Dulu hidup sebagai SESSION_DURATION_SECONDS di lib/xendit/session.ts (masih diekspor ulang di sana
// supaya pemanggil lama tak berubah). Dipindah ke sini saat Midtrans ditambahkan 2026-10-21.
export const PAYMENT_DURATION_SECONDS = 24 * 60 * 60
