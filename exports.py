"""Excel çıktıları: templates/ içindeki şablonların üzerine yazar, biçimi korur.
Hücre konumları ve kurallar masaüstü uygulamasıyla (nobet/excel/*.py) aynıdır."""
import calendar
import io
import os
from copy import copy
from datetime import datetime

import openpyxl
from openpyxl.styles import Alignment, Border, PatternFill
from openpyxl.utils import get_column_letter

import model

TEMPLATE_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'templates')
WHITE = PatternFill(fill_type='solid', start_color='FFFFFF', end_color='FFFFFF')
NO_FILL = PatternFill(fill_type=None)


def _fill(hex_color):
    c = (hex_color or '#FFFFFF').lstrip('#').upper()
    return PatternFill(fill_type='solid', start_color=c, end_color=c)


def _load(name):
    return openpyxl.load_workbook(os.path.join(TEMPLATE_DIR, name))


def _save(wb):
    out = io.BytesIO()
    wb.save(out)
    out.seek(0)
    return out


def _copy_style(src, dst):
    if src.has_style:
        dst.font = copy(src.font)
        dst.border = copy(src.border)
        dst.fill = copy(src.fill)
        dst.number_format = src.number_format
        dst.alignment = copy(src.alignment)
        dst.protection = copy(src.protection)


def _insert_rows(ws, start, amount, style_row):
    """`start` satırından önce `amount` satır ekler. openpyxl birleştirilmiş hücreleri, satır
    yüksekliklerini ve yazdırma alanını kaydırmadığı için bunlar burada elle kaydırılır."""
    if amount <= 0:
        return
    merged = [(m.min_col, m.min_row, m.max_col, m.max_row) for m in ws.merged_cells.ranges]
    for m in list(ws.merged_cells.ranges):
        ws.unmerge_cells(str(m))
    heights = {r: d.height for r, d in ws.row_dimensions.items() if d.height is not None}
    ws.insert_rows(start, amount)

    def move(r):
        return r + amount if r >= start else r

    for c1, r1, c2, r2 in merged:
        ws.merge_cells(start_row=move(r1), start_column=c1, end_row=move(r2), end_column=c2)
    for r in list(ws.row_dimensions.keys()):
        ws.row_dimensions[r].height = None
    for r, h in heights.items():
        ws.row_dimensions[move(r)].height = h
    for i in range(amount):
        ws.row_dimensions[start + i].height = heights.get(style_row)
        for col in range(1, ws.max_column + 1):
            _copy_style(ws.cell(style_row, col), ws.cell(start + i, col))
    if ws.print_area:
        area = ws.print_area.split('!')[-1].replace('$', '')
        first, last = area.split(':')
        col = ''.join(ch for ch in last if ch.isalpha())
        row = int(''.join(ch for ch in last if ch.isdigit()))
        ws.print_area = '%s:%s%d' % (first, col, move(row))


def _ctx(doc, ym):
    doc = model.normalize(doc)
    year, mon = model.parse_ym(ym)
    return doc, doc['settings'], year, mon, model.days_in_month(ym), model.get_month(doc, ym)


def _title(year, mon):
    return '%d %s AYI' % (year, model.MONTHS_TR[mon - 1])


# ---------------------------------------------------------------- puantaj

P_FIRST_ROW, P_SLOTS, P_DAY_COL, P_TOTAL_COL, P_LAST_COL = 4, 18, 5, 36, 41  # AJ = toplam saat


def build_puantaj(doc, ym):
    doc, s, year, mon, dim, month = _ctx(doc, ym)
    kurum, imza = s['kurum'], s['imzaAlanlari']
    hours, excuses = model.shift_hours(s), model.excuse_map(s)
    upper = s.get('puantajBuyukHarf', True)
    physicians = model.puantaj_order(model.month_physicians(doc, ym), s)

    wb = _load('puantaj.xlsx')
    ws = wb.worksheets[0]
    ws.title = model.MONTHS_TR[mon - 1]
    ws['A1'].value = '\n'.join([
        ' T.C.',
        '%s VALİLİĞİ' % model.tr_upper(kurum['ilAdi']),
        model.tr_upper(kurum['mudurluk']),
        model.tr_upper(kurum['hastaneAdi']),
        '%s  BİLDİRİMİ PUANTAJ ÇİZELGESİ' % _title(year, mon),
    ])
    ws['A2'].value = 'Birim Adı: %s' % kurum['birimAdi']

    # Şablonda 18 hekim satırı var; fazlası için satır eklenir, az ise satırlar boş kalır (form düzeni korunur)
    extra = max(0, len(physicians) - P_SLOTS)
    _insert_rows(ws, P_FIRST_ROW + P_SLOTS, extra, P_FIRST_ROW + P_SLOTS - 1)

    holiday_fill = _fill(s['tatilRengi'])
    for day in range(1, 32):
        c = ws.cell(3, P_DAY_COL + day - 1)
        c.value = day if day <= dim else None
        if day <= dim and day in month['holidays']:   # şablondaki diğer biçime dokunulmaz
            c.fill = holiday_fill

    for i in range(P_SLOTS + extra):
        row = P_FIRST_ROW + i
        for col in range(1, P_LAST_COL + 1):
            ws.cell(row, col).value = None
        if i >= len(physicians):
            continue
        p = physicians[i]
        ws.cell(row, 1).value = i + 1
        ws.cell(row, 2).value = p.get('tc') or None
        ws.cell(row, 3).value = model.tr_upper(p['name']) if upper else p['name']
        ws.cell(row, 4).value = 'UZM.DR.' if model.is_specialist(p, s) else 'TABİP'
        total = 0.0
        for day in range(1, dim + 1):
            v = month['schedule'].get('%s-%d' % (p['id'], day), '')
            out = None
            if v in hours:
                out = model.num(hours[v])
                total += hours[v]
            elif v in excuses:
                out = model.puantaj_code(excuses[v])
            ws.cell(row, P_DAY_COL + day - 1).value = out
        if s.get('puantajToplamSaatYaz') and total:
            ws.cell(row, P_TOTAL_COL).value = model.num(total)

    # İmza alanları (şablondaki konumlar; eklenen satır kadar aşağı kayar)
    ws.cell(33 + extra, 10).value = imza['hazirlayan']                      # J33
    ws.cell(30 + extra, 36).value = '        ' + imza['harcamaYetkilisi']   # AJ30
    ws.cell(33 + extra, 36).value = '           ' + imza['yonetici']        # AJ33
    for row, c1, c2, name in ((32 + extra, 10, 16, imza.get('hazirlayanAd')),   # J32:P32
                              (32 + extra, 36, 40, imza.get('yoneticiAd'))):    # AJ32:AN32
        if name:
            ws.merge_cells(start_row=row, start_column=c1, end_row=row, end_column=c2)
            ws.cell(row, c1).value = name
            ws.cell(row, c1).alignment = Alignment(horizontal='center')

    return _save(wb), 'Puantaj_%s_%d.xlsx' % (model.MONTHS_TR[mon - 1], year)


# ---------------------------------------------------------------- renkli liste

R_HEADER, R_FIRST_DAY, R_FIRST_COL, R_TEMPLATE_COLS = 9, 10, 3, 13   # şablonda C..O


def build_renkli(doc, ym):
    doc, s, year, mon, dim, month = _ctx(doc, ym)
    hours, excuses = model.shift_hours(s), model.excuse_map(s)
    physicians = model.month_physicians(doc, ym)

    wb = _load('nobetprogramirenkli.xlsx')
    ws = wb['Nöbet listesi']
    used = max(R_TEMPLATE_COLS, len(physicians))
    for i in range(used):
        col = R_FIRST_COL + i
        head = ws.cell(R_HEADER, col)
        if i >= R_TEMPLATE_COLS:   # şablondan fazla hekim: ilk sütunun biçimini kopyala
            _copy_style(ws.cell(R_HEADER, R_FIRST_COL), head)
            ws.column_dimensions[get_column_letter(col)].width = ws.column_dimensions['C'].width
            for r in range(R_FIRST_DAY, R_FIRST_DAY + 31):
                _copy_style(ws.cell(r, R_FIRST_COL), ws.cell(r, col))
        if i < len(physicians):
            head.value = physicians[i].get('displayName') or physicians[i]['name']
            head.fill = _fill(physicians[i]['color'])
        else:                      # şablonda boş kalan sütun: tamamen temizle
            for r in [R_HEADER] + list(range(R_FIRST_DAY, R_FIRST_DAY + 31)):
                c = ws.cell(r, col)
                c.value, c.fill, c.border = None, NO_FILL, Border()

    holiday_fill = _fill(s['tatilRengi'])
    excuse_fill = _fill(s['mazeretRengi'])
    for day in range(1, 32):
        row = R_FIRST_DAY + day - 1
        a, b = ws.cell(row, 1), ws.cell(row, 2)
        if day > dim:
            a.value = b.value = None
            b.fill = NO_FILL
            for i in range(len(physicians)):
                ws.cell(row, R_FIRST_COL + i).value = None
                ws.cell(row, R_FIRST_COL + i).fill = NO_FILL
            continue
        a.value = datetime(year, mon, day)
        a.number_format = 'DD.MM.YYYY'
        b.value = model.DAYS_TR[calendar.weekday(year, mon, day)]
        b.fill = holiday_fill if day in month['holidays'] else WHITE
        for i, p in enumerate(physicians):
            c = ws.cell(row, R_FIRST_COL + i)
            v = month['schedule'].get('%s-%d' % (p['id'], day), '')
            c.value = None
            if v in hours:
                c.fill = _fill(p['color'])
                if hours[v] < 24:
                    c.value = model.num(hours[v])
                    c.alignment = Alignment(horizontal='center', vertical='center')
            elif v in excuses:
                c.fill = excuse_fill
            else:
                c.fill = WHITE

    return _save(wb), 'Nobet_Listesi_%s_%d.xlsx' % (model.MONTHS_TR[mon - 1], year)


# ---------------------------------------------------------------- nöbet isimleri

I_FIRST_DAY, I_NOBET_COLS = 7, (4, 5, 6)   # D, E, F


def build_isimler(doc, ym):
    doc, s, year, mon, dim, month = _ctx(doc, ym)
    kurum = s['kurum']
    rows, doctors = model.isimler_rows(doc, ym)

    wb = _load('nobetisimler_template.xlsx')
    ws = wb['Nöbet listesi']
    ws['A1'].value = 'T.C.'
    ws['A2'].value = '%s VALİLİĞİ' % model.tr_upper(kurum['ilAdi'])
    ws['A3'].value = model.tr_upper(kurum['mudurluk'])
    ws['A4'].value = model.tr_upper(kurum['hastaneAdi'])
    ws['A5'].value = '  %s NÖBET LİSTESİ' % _title(year, mon)

    holiday_fill = _fill(s['tatilRengi'])
    for day in range(1, 32):
        row = I_FIRST_DAY + day - 1
        for col in range(1, 8):
            ws.cell(row, col).value = None
        if day > dim:
            ws.cell(row, 2).fill = NO_FILL
            continue
        r = rows[day - 1]
        ws.cell(row, 1).value = datetime(year, mon, day)
        ws.cell(row, 1).number_format = 'DD.MM.YYYY'
        ws.cell(row, 2).value = r['weekday']
        ws.cell(row, 2).fill = holiday_fill if r['holiday'] else WHITE
        ws.cell(row, 3).value = r['mesai'] or None
        for col, name in zip(I_NOBET_COLS, r['nobet']):
            ws.cell(row, col).value = name or None
    for i, name in enumerate(doctors):
        ws.cell(I_FIRST_DAY + i, 7).value = name

    return _save(wb), 'Nobet_Isimleri_%s_%d.xlsx' % (model.MONTHS_TR[mon - 1], year)


BUILDERS = {'puantaj': build_puantaj, 'renkli': build_renkli, 'isimler': build_isimler}
