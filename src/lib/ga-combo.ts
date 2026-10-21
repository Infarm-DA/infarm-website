// src/lib/ga-combo.ts
// Penanda paket pada item GA4 — DIPAKAI BERSAMA add_to_cart combo (lib/analytics.ts, browser) dan
// purchase (lib/analytics-server.ts, webhook), supaya laporan GA4 mengelompokkan keduanya di baris
// yang sama. File sendiri karena analytics.ts adalah modul browser dan analytics-server.ts modul
// server; aturan yang sama tak boleh ditulis dua kali.
//
// Cara membaca di GA4 (permintaan tim sales 2026-10-21): Explore → dimensi "Item list name" ×
// metrik "Items purchased" / "Item revenue" → baris "Paket: <nama>" = produk yang terjual lewat
// paket itu. Item non-paket tak membawa parameter ini, jadi terbaca "(not set)".

export function comboListParams(comboId: string, comboName: string | undefined) {
  return { item_list_id: `combo_${comboId}`, item_list_name: `Paket: ${comboName || comboId}` }
}
