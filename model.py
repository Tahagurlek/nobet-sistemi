"""Nöbet sistemi veri modeli ve ortak kurallar.

Veri yapısı (version 3):
{
  "version": 3,
  "settings": {...},       # masaüstü uygulamasının config.json dosyasıyla aynı yapı
  "physicians": [{id, name, displayName, color, tc, title, active}],
  "months": {"2026-10": {"schedule": {"<id>-<gün>": "24"}, "holidays": [3, 4]}}
}

Hekimler sabit bir ID ile tutulur; ad değişikliği nöbetleri etkilemez.
Ayarlar masaüstü uygulamasıyla (nobetprogramiV2) aynı anahtarları kullanır; config.json
dosyası web'e olduğu gibi yüklenebilir. Bu dosyadaki kurallar public/app.js ile aynıdır.
"""
import calendar
import copy
import re
import secrets

MONTHS_TR = ['OCAK', 'ŞUBAT', 'MART', 'NİSAN', 'MAYIS', 'HAZİRAN',
             'TEMMUZ', 'AĞUSTOS', 'EYLÜL', 'EKİM', 'KASIM', 'ARALIK']
DAYS_TR = ['PAZARTESİ', 'SALI', 'ÇARŞAMBA', 'PERŞEMBE', 'CUMA', 'CUMARTESİ', 'PAZAR']

PALETTE = ['#C5D3FF', '#FFD966', '#C00000', '#D81CBD', '#E890C2', '#F4B084',
           '#B889DB', '#FFD46B', '#C65911', '#33CCFF', '#FFE699', '#BDD7EE',
           '#A9D08E', '#9BC2E6']

DEFAULT_SETTINGS = {
    'kurum': {
        'ilAdi': 'ANTALYA',
        'mudurluk': 'İl Sağlık Müdürlüğü',
        'hastaneAdi': 'Demre Devlet Hastanesi',
        'birimAdi': 'ACİL SERVİS HEKİM NÖBET',
    },
    'nobetTipleri': [
        {'kod': '24', 'saat': 24, 'ad': '24 saat (08:00-08:00)'},
        {'kod': '16', 'saat': 16, 'ad': '16 saat (16:00-08:00)'},
        {'kod': '8', 'saat': 8, 'ad': '8 saat mesai (08:00-16:00)'},
    ],
    'mazeretKodlari': [
        {'kod': 'YI', 'ad': 'Yıllık İzin', 'puantajKodu': 'Yİ', 'puantajaIslenir': True},
        {'kod': 'R', 'ad': 'Raporlu', 'puantajKodu': 'R', 'puantajaIslenir': True},
        {'kod': 'EV', 'ad': 'Evlilik İzni', 'puantajKodu': 'EV', 'puantajaIslenir': True},
        {'kod': 'EI', 'ad': 'Eğitim İzni', 'puantajKodu': 'Eİ', 'puantajaIslenir': True},
        {'kod': 'GO', 'ad': 'Görevlendirme', 'puantajKodu': 'GÖ', 'puantajaIslenir': True},
        {'kod': 'MI', 'ad': 'Mazeret İzni', 'puantajKodu': 'Mİ', 'puantajaIslenir': True},
        {'kod': 'OI', 'ad': 'Ölüm İzni', 'puantajKodu': 'Öİ', 'puantajaIslenir': True},
        {'kod': 'RI', 'ad': 'Refakat İzni', 'puantajKodu': 'Rİ', 'puantajaIslenir': True},
        {'kod': 'SEI', 'ad': 'Sendika İzni', 'puantajKodu': 'SEİ', 'puantajaIslenir': True},
        {'kod': 'KI', 'ad': 'Kongre İzni', 'puantajKodu': 'Kİ', 'puantajaIslenir': True},
        {'kod': 'IK', 'ad': 'İş Kazası', 'puantajKodu': 'İK', 'puantajaIslenir': True},
        {'kod': 'II', 'ad': 'İdari İzin', 'puantajKodu': 'İİ', 'puantajaIslenir': True},
        {'kod': 'SI', 'ad': 'Sevk İzni', 'puantajKodu': 'Sİ', 'puantajaIslenir': True},
        {'kod': 'B', 'ad': 'Boşluk', 'puantajKodu': '', 'puantajaIslenir': False},
        {'kod': 'X', 'ad': 'Mazeret (genel)', 'puantajKodu': 'R', 'puantajaIslenir': True},
    ],
    'unvanlar': ['Uzm.Dr', 'Dr'],
    'uzmanAnahtarKelime': 'uzm',
    'puantajBuyukHarf': True,
    'puantajToplamSaatYaz': False,
    'haftaSonuTatil': True,
    'mazeretRengi': '#A9A9A9',
    'tatilRengi': '#D1D5DB',
    # Çizelgedeki günlük hekim sayısı rozeti: sayı >= yesil ise yeşil, >= sari ise sarı, aksi halde kırmızı
    'gunlukHekimEsik': {'yesil': 3, 'sari': 1},
    'imzaAlanlari': {
        'hazirlayan': 'ACİL SERVİS SORUMLU HEKİMİ',
        'harcamaYetkilisi': 'HARCAMA YETKİLİSİ',
        'yonetici': 'BAŞHEKİM \\ HASTANE YÖNETİCİSİ',
        # Yalnızca web sürümünde: imza bloklarına yazılacak ad soyad (isteğe bağlı)
        'hazirlayanAd': '',
        'yoneticiAd': '',
    },
    'renkPaleti': PALETTE,
}

# Eski web sürümlerinden kalan kodlar
LEGACY_CODE_MAP = {'I': 'YI'}

_TR_ALPHABET = 'ABCÇDEFGĞHIİJKLMNOÖPRSŞTUÜVWXYZ'


def tr_upper(text):
    """Türkçe büyük harf: i -> İ, ı -> I (Python'un upper() fonksiyonu bunu yanlış yapar)."""
    return str(text or '').replace('i', 'İ').replace('ı', 'I').upper()


def tr_sort_key(text):
    out = []
    for ch in tr_upper(text):
        idx = _TR_ALPHABET.find(ch)
        out.append(idx if idx >= 0 else 100 + ord(ch))
    return out


def num(x):
    """24.0 -> 24, 12.5 -> 12.5"""
    return int(x) if float(x).is_integer() else float(x)


def new_id():
    return 'p' + secrets.token_hex(4)


def parse_ym(ym):
    m = re.fullmatch(r'(\d{4})-(\d{2})', ym or '')
    if not m:
        raise ValueError('Geçersiz ay: %r' % ym)
    year, month = int(m.group(1)), int(m.group(2))
    if not (2000 <= year <= 2100 and 1 <= month <= 12):
        raise ValueError('Geçersiz ay: %r' % ym)
    return year, month


def days_in_month(ym):
    year, month = parse_ym(ym)
    return calendar.monthrange(year, month)[1]


def weekend_days(ym):
    year, month = parse_ym(ym)
    return [d for d in range(1, days_in_month(ym) + 1)
            if calendar.weekday(year, month, d) >= 5]


# ---------------------------------------------------------------- ayarlar

def shift_hours(settings):
    """{'24': 24.0, '16': 16.0, '8': 8.0}"""
    return {str(t['kod']): float(t['saat']) for t in settings.get('nobetTipleri', [])}


def excuse_map(settings):
    return {m['kod']: m for m in settings.get('mazeretKodlari', [])}


def puantaj_code(excuse):
    return (excuse.get('puantajKodu') or None) if excuse.get('puantajaIslenir') else None


def is_specialist(physician, settings):
    keyword = (settings.get('uzmanAnahtarKelime') or 'uzm').lower()
    return keyword in (physician.get('title') or '').lower()


def _merge(base, override):
    out = copy.deepcopy(base)
    for k, v in (override or {}).items():
        if isinstance(v, dict) and isinstance(out.get(k), dict):
            out[k] = _merge(out[k], v)
        else:
            out[k] = copy.deepcopy(v)
    return out


def _settings_from_v2(old):
    """Web sürüm 2 ayarlarını (kurum.il, excuses, colors, ...) masaüstü yapısına çevirir."""
    k = old.get('kurum') or {}
    imza = old.get('imza') or {}
    colors = old.get('colors') or {}
    out = {
        'kurum': {
            'ilAdi': k.get('il', DEFAULT_SETTINGS['kurum']['ilAdi']),
            'mudurluk': k.get('mudurluk', DEFAULT_SETTINGS['kurum']['mudurluk']),
            'hastaneAdi': k.get('hastane', DEFAULT_SETTINGS['kurum']['hastaneAdi']),
            'birimAdi': k.get('birim', DEFAULT_SETTINGS['kurum']['birimAdi']),
        },
        'imzaAlanlari': {
            'hazirlayan': imza.get('hazirlayanUnvan', DEFAULT_SETTINGS['imzaAlanlari']['hazirlayan']),
            'harcamaYetkilisi': imza.get('onayBaslik', DEFAULT_SETTINGS['imzaAlanlari']['harcamaYetkilisi']),
            'yonetici': imza.get('onayUnvan', DEFAULT_SETTINGS['imzaAlanlari']['yonetici']),
            'hazirlayanAd': imza.get('hazirlayanAd', ''),
            'yoneticiAd': imza.get('onayAd', ''),
        },
        'uzmanAnahtarKelime': old.get('specialistKeyword', 'uzm'),
    }
    if colors.get('excuseExcel'):
        out['mazeretRengi'] = colors['excuseExcel']
    if colors.get('holiday'):
        out['tatilRengi'] = colors['holiday']
    if old.get('excuses'):
        out['mazeretKodlari'] = [{
            'kod': e.get('code', ''), 'ad': e.get('label', ''),
            'puantajKodu': e.get('puantaj', ''), 'puantajaIslenir': bool(e.get('puantaj')),
        } for e in old['excuses']]
    return out


def normalize_settings(settings):
    settings = settings or {}
    if 'excuses' in settings or 'il' in (settings.get('kurum') or {}):
        settings = _settings_from_v2(settings)
    # Masaüstündeki gibi: listeler olduğu gibi alınır, sözlükler varsayılanlarla tamamlanır
    merged = _merge(DEFAULT_SETTINGS, settings)
    known = set(DEFAULT_SETTINGS)
    return {k: v for k, v in merged.items() if k in known}


def settings_from_config(cfg):
    """Masaüstü uygulamasının config.json dosyasını web ayarına çevirir (bilinmeyen alanlar atılır)."""
    return normalize_settings(cfg)


# ---------------------------------------------------------------- belge

def default_doc():
    return {'version': 3, 'settings': copy.deepcopy(DEFAULT_SETTINGS),
            'physicians': [], 'months': {}}


def normalize(doc):
    """Eski sürümleri taşır ve eksik alanları varsayılanlarla tamamlar."""
    doc = doc or default_doc()
    doc['settings'] = normalize_settings(doc.get('settings'))
    doc.setdefault('physicians', [])
    doc.setdefault('months', {})
    doc['version'] = 3
    for p in doc['physicians']:
        p.setdefault('active', True)
        p.setdefault('tc', '')
        p.setdefault('title', 'Dr')
        p.setdefault('displayName', p.get('name', ''))
    return doc


def migrate_legacy(old):
    """İlk web sürümünün (ad tabanlı, tek aylık) verisini yeni yapıya taşır."""
    if not old:
        return default_doc()
    if old.get('version') in (2, 3):
        return normalize(old)
    doc = default_doc()
    name_to_id = {}
    for i, p in enumerate(old.get('physicians') or []):
        pid = new_id()
        name_to_id[p.get('name', '')] = pid
        doc['physicians'].append({
            'id': pid,
            'name': p.get('name', ''),
            'displayName': p.get('displayName') or p.get('name', ''),
            'color': p.get('color') or PALETTE[i % len(PALETTE)],
            'tc': p.get('tc', ''),
            'title': p.get('title') or 'Dr',
            'active': True,
        })
    year, month = old.get('year'), old.get('month')
    if isinstance(year, int) and isinstance(month, int):
        ym = '%04d-%02d' % (year, month + 1)   # ilk sürümde ay 0'dan başlıyordu
        schedule = {}
        for key, val in (old.get('schedule') or {}).items():
            if not val or '-' not in key:
                continue
            name, day = key.rsplit('-', 1)
            if name in name_to_id and day.isdigit():
                schedule['%s-%s' % (name_to_id[name], day)] = LEGACY_CODE_MAP.get(val, val)
        holidays = sorted(set(old.get('holidays') or []) | set(weekend_days(ym)))
        doc['months'][ym] = {'schedule': schedule, 'holidays': holidays}
    return doc


def get_month(doc, ym):
    """Ayın verisi; hiç açılmamış ayda (ayar açıksa) hafta sonları tatil sayılır."""
    month = (doc.get('months') or {}).get(ym)
    if month is None:
        weekend = (doc.get('settings') or {}).get('haftaSonuTatil', True)
        return {'schedule': {}, 'holidays': weekend_days(ym) if weekend else []}
    return {'schedule': month.get('schedule') or {}, 'holidays': month.get('holidays') or []}


def month_physicians(doc, ym):
    """Bu ayda gösterilecek hekimler: aktif olanlar + o ayda kaydı olan pasifler (sıra korunur)."""
    schedule = get_month(doc, ym)['schedule']
    used = {key.rsplit('-', 1)[0] for key, val in schedule.items() if val}
    return [p for p in doc.get('physicians', []) if p.get('active', True) or p['id'] in used]


def puantaj_order(physicians, settings):
    """Puantaj sırası: önce uzmanlar, sonra tabipler; her grupta Türkçe alfabetik."""
    return sorted(physicians, key=lambda p: (0 if is_specialist(p, settings) else 1,
                                             tr_sort_key(p.get('name', ''))))


def isimler_rows(doc, ym):
    """Nöbet İsimleri listesinin satırları (ekran ve Excel aynı kuralı kullanır).
    8 saat ve altı = mesai; 24 saat ve üstü = nöbet; arası = kısmi nöbet "(16)" ekiyle, tam nöbetlerden sonra."""
    year, mon = parse_ym(ym)
    month = get_month(doc, ym)
    settings = doc['settings']
    hours = shift_hours(settings)
    physicians = month_physicians(doc, ym)
    rows = []
    for day in range(1, days_in_month(ym) + 1):
        mesai, tam, kismi = [], [], []
        for p in physicians:
            val = month['schedule'].get('%s-%d' % (p['id'], day), '')
            if val not in hours:
                continue
            label = ('UZM.DR.' if is_specialist(p, settings) else 'DR.') + p['name']
            h = hours[val]
            if h >= 24:
                tam.append(label)
            elif h > 8:
                kismi.append('%s(%s)' % (label, num(h)))
            else:
                mesai.append(label)
        nobet = tam + kismi
        cols = (nobet + ['', '', ''])[:3]
        if len(nobet) > 3:
            cols[2] = '+'.join(nobet[2:])
        rows.append({
            'day': day,
            'weekday': DAYS_TR[calendar.weekday(year, mon, day)],
            'holiday': day in month['holidays'],
            'mesai': '+'.join(mesai),
            'nobet': cols,
        })
    doctors = ['%d.%s%s' % (i, 'ACİL UZM.DR.' if is_specialist(p, settings) else 'DR.', p['name'])
               for i, p in enumerate(physicians, 1)]
    return rows, doctors
