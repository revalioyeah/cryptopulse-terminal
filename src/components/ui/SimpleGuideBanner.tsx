import { BookOpenCheck, X } from 'lucide-react';
import { useSettingsStore } from '../../store/useSettingsStore';

export type SimpleGuideTab = 'dashboard' | 'screener' | 'analysis' | 'setup' | 'portfolio';

interface GuideItem {
  badge: string;
  text: string;
}

const TAB_GUIDES: Record<
  SimpleGuideTab,
  { title: string; subtitle: string; items: GuideItem[] }
> = {
  dashboard: {
    title: 'Panduan Bahasa Gampang — Cara Baca Cuaca Market',
    subtitle: 'Cek 3 hal ini dalam 15 detik sebelum membuka posisi hari ini:',
    items: [
      {
        badge: 'Cuaca Market',
        text: 'Kalau >60% koin hijau (RISK-ON), cari posisi LONG / beli Spot. Kalau mayoritas merah (RISK-OFF), tahan dulu atau fokus SHORT.',
      },
      {
        badge: 'Uang Baru (Stablecoin)',
        text: 'USDT/USDC bertambah 7 hari terakhir = banyak uang siap masuk ke kripto. Kalau menyusut = uang ditarik keluar, rawan koreksi.',
      },
      {
        badge: 'Radar Squeeze',
        text: 'Funding terlalu tinggi = terlalu banyak orang nekat LONG, hati-hati dibanting. Funding minus dalam = banyak yang SHORT, rawan naik mendadak.',
      },
    ],
  },
  screener: {
    title: 'Panduan Bahasa Gampang — Cara Pakai Mesin Pencari Koin',
    subtitle: 'Biarkan bot menyaring ratusan koin agar Anda hanya fokus ke yang terbaik:',
    items: [
      {
        badge: 'Futures Pro',
        text: 'Hanya meloloskan koin yang trennya jelas, searah BTC, tidak rawan dibanting bandar, dan lolos uji sejarah 500 candle. Cari badge 🐋 Searah Whale HL untuk keyakinan ekstra.',
      },
      {
        badge: 'Spot 100 Coin',
        text: 'Menyaring koin paling kuat dibanding BTC, suplai koin sehat (tidak gampang dibuang developer), dan punya badge 💰 Bandar Akumulasi.',
      },
      {
        badge: 'Limit POI',
        text: 'Jangan FOMO beli di pucuk — gunakan harga Limit POI (area tunggu) supaya entry lebih murah dan Stop Loss lebih rapat.',
      },
    ],
  },
  analysis: {
    title: 'Panduan Bahasa Gampang — Cara Baca Chart & Orderbook',
    subtitle: 'Cocokkan chart harga dengan pergerakan uang nyata sebelum klik entry:',
    items: [
      {
        badge: 'Zona POI & VWAP',
        text: 'Garis VWAP = harga rata-rata bandar hari ini. Kotak hijau (Demand/POI) = area tunggu beli murah; kotak merah (Supply) = area jual/TP.',
      },
      {
        badge: 'Orderbook & CVD',
        text: 'Kalau tembok beli (Bid) lebih tebal dan CVD hijau naik, artinya pembeli benar-benar borong barang — bukan sekadar jebakan naik palsu.',
      },
      {
        badge: 'Funding 3 Bursa',
        text: 'Bandingkan Gate.io, Bitget, dan Hyperliquid. Jika ketiga bursa serempak merah pekat (funding tinggi), jangan kejar LONG dulu.',
      },
    ],
  },
  setup: {
    title: 'Panduan Bahasa Gampang — Atur Risiko Biar Akun Awet',
    subtitle: 'Rahasia trader tahan lama bukan menang terus, tapi rugi kecil & untung besar:',
    items: [
      {
        badge: 'Risiko 1% / Trade',
        text: 'Atur risiko maksimal 1% dari modal. Jadi kalau kena Stop Loss 3x berturut-turut, akun masih aman 97% dan mental tetap tenang.',
      },
      {
        badge: 'TP1 → Geser SL ke BE',
        text: 'Begitu harga menyentuh TP1, ambil profit 40% lalu pindahkan Stop Loss ke harga beli (Breakeven). Sisa posisi jadi bebas risiko!',
      },
      {
        badge: 'Spot 3-Layer DCA',
        text: 'Jangan langsung habiskan uang di 1 harga. Bagi 20% / 30% / 50% di 3 harga lebih bawah, lalu jual sebagian di TP2 agar modal kembali (sisanya Moonbag gratis).',
      },
    ],
  },
  portfolio: {
    title: 'Panduan Bahasa Gampang — Pantau Cuan & Evaluasi Bulanan',
    subtitle: 'Catat setiap beli/jual agar tahu strategi mana yang benar-benar menghasilkan:',
    items: [
      {
        badge: 'Kalender PnL',
        text: 'Kotak hijau = hari profit, kotak merah = hari loss. Evaluasi hari merah agar kesalahan yang sama tidak terulang minggu depan.',
      },
      {
        badge: 'Radar Risiko',
        text: 'Usahakan tidak menaruh >55% uang di 1 sektor saja (misal semua Meme), dan jaga total risiko Futures aktif maksimal 3–5% modal.',
      },
      {
        badge: 'Kas USDT (Peluru)',
        text: 'Selalu sisakan 20–30% Kas USDT agar Anda punya uang cadangan saat market diskon besar.',
      },
    ],
  },
};

export function SimpleGuideBanner({ tab }: { tab: SimpleGuideTab }) {
  const beginnerMode = useSettingsStore((s) => s.beginnerMode);
  const toggleBeginnerMode = useSettingsStore((s) => s.toggleBeginnerMode);

  if (!beginnerMode) return null;

  const content = TAB_GUIDES[tab];

  return (
    <section
      aria-label={content.title}
      className="rounded-2xl border border-[#38BDF8]/35 bg-[#38BDF8]/8 p-3.5"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-start gap-2.5">
          <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[#38BDF8]/15 text-[#38BDF8]">
            <BookOpenCheck className="h-4 w-4" />
          </div>
          <div>
            <h2 className="text-xs font-bold text-[#EAECEF]">{content.title}</h2>
            <p className="text-[11px] text-[#848E9C]">{content.subtitle}</p>
          </div>
        </div>
        <button
          type="button"
          onClick={toggleBeginnerMode}
          aria-label="Sembunyikan Bahasa Gampang"
          title="Matikan Mode Bahasa Gampang"
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-[#848E9C] transition hover:bg-[#1E2329] hover:text-[#EAECEF]"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      <div className="mt-2.5 grid grid-cols-1 gap-2 md:grid-cols-3">
        {content.items.map((item) => (
          <div
            key={item.badge}
            className="rounded-xl border border-[#2B3139] bg-[#0B0E11]/85 p-2.5 text-[11px] leading-relaxed text-[#B7BDC6]"
          >
            <span className="mb-1 inline-block rounded bg-[#38BDF8]/15 px-1.5 py-0.5 text-[10px] font-bold text-[#38BDF8]">
              {item.badge}
            </span>
            <p>{item.text}</p>
          </div>
        ))}
      </div>
    </section>
  );
}
