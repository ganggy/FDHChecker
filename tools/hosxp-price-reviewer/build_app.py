import json
import os
import openpyxl

EXCEL_PATH = r"C:\Users\Admin\Downloads\อัตราค่าบริการ โรงพยาบาลโคกศรีสุพรรณ จ.สก(1).xlsx"
P1_P2_MATCH_JSON = r"d:\fdh_migrade\exports\p1_p2_price_update\p1_p2_match_results.json"
HOSXP_JSON = r"d:\fdh_migrade\tools\hosxp-price-reviewer\hosxp_snapshot.json"
TEMPLATE_HTML = r"d:\fdh_migrade\tools\hosxp-price-reviewer\template.html"
OUT_HTML = r"d:\fdh_migrade\tools\hosxp-price-reviewer\hosxp_price_reviewer.html"
OUT_DATA_JSON = r"d:\fdh_migrade\tools\hosxp-price-reviewer\merged_data.json"

CATEGORIES = [
    {"id": "M", "num": 1, "label": "หมวด 1: ยาและบริการเภสัชกรรม", "short": "เภสัชกรรม"},
    {"id": "L", "num": 2, "label": "หมวด 2: เทคนิคการแพทย์ (Lab)", "short": "Lab / พยาธิคลินิก"},
    {"id": "X", "num": 3, "label": "หมวด 3: รังสีวิทยา (X-ray / US)", "short": "รังสีวิทยา"},
    {"id": "G", "num": 4, "label": "หมวด 4: บริการตรวจรักษาทั่วไป / ER / ห้อง", "short": "ตรวจรักษาทั่วไป"},
    {"id": "I", "num": 5, "label": "หมวด 5: ตรวจรักษาโดยวิธีการพิเศษ", "short": "วิธีการพิเศษ"},
    {"id": "D", "num": 6, "label": "หมวด 6: ทันตกรรม", "short": "ทันตกรรม"},
    {"id": "A", "num": 7, "label": "หมวด 7: วิสัญญี", "short": "วิสัญญี"},
    {"id": "S", "num": 8, "label": "หมวด 8: ศัลยกรรม", "short": "ศัลยกรรม"},
    {"id": "T", "num": 9, "label": "หมวด 9: แพทย์แผนไทยและการแพทย์ทางเลือก", "short": "แพทย์แผนไทย"},
    {"id": "R", "num": 10, "label": "หมวด 10: เวชกรรมฟื้นฟู (กายภาพฯ)", "short": "เวชกรรมฟื้นฟู"},
    {"id": "C", "num": 11, "label": "หมวด 11: สุขภาพจิตและจิตเวช", "short": "จิตเวช"},
    {"id": "P", "num": 12, "label": "หมวด 12: พยาธิวิทยากายวิภาคและนิติเวช", "short": "พยาธิฯ/นิติเวช"},
    {"id": "O", "num": 13, "label": "หมวดอื่นๆ ใน HOSxP (เวชภัณฑ์/อุปกรณ์/กองทุน)", "short": "อื่นๆ ใน HOSxP"},
]

INCOME_TO_CAT = {
    "65": "M",
    "05": "L", "26": "L",
    "04": "X", "06": "X",
    "66": "G", "68": "G", "01": "G", "02": "G", "14": "G", "15": "G", "24": "G", "60": "G", "62": "G",
    "23": "I", "07": "I", "10": "I",
    "16": "D",
    "12": "A",
    "11": "S",
    "52": "T",
    "09": "R",
}

def to_num(v):
    if v is None or v == "":
        return None
    try:
        f = float(str(v).replace(",", "").strip())
        return int(f) if f.is_integer() else round(f, 2)
    except ValueError:
        return None

def load_moph_excel():
    wb = openpyxl.load_workbook(EXCEL_PATH, read_only=True, data_only=True)
    ws = wb["อัตราค่าบริการ11101"]
    moph_map = {}
    cur_sub = ""
    for i, row in enumerate(ws.iter_rows(values_only=True)):
        if i < 4:
            continue
        c0, c1, c2, c3, c4, c5, c6, c7 = (list(row) + [None] * 8)[:8]
        code = str(c1 or "").strip()
        name = str(c2 or "").strip()
        if not code:
            continue
        # Sub-category header row (e.g. L01, G01, X01)
        if len(code) <= 4 and c0 is None and name:
            cur_sub = name
            continue
        if len(code) == 6 and code[0].isalpha() and code[1:].isdigit():
            if code in moph_map:
                continue  # skip duplicate block at bottom of Excel
            cat = code[0].upper()
            if cat not in {c["id"] for c in CATEGORIES}:
                cat = "O"
            moph_map[code] = {
                "code": code,
                "cat": cat,
                "sub": cur_sub,
                "name": name,
                "unit": str(c3 or "").strip(),
                "mophThai": to_num(c4),
                "mophForn": to_num(c5),
                "hospThai": to_num(c6),
                "hospForn": to_num(c7),
            }
    return moph_map

def load_p1_p2_match():
    if not os.path.exists(P1_P2_MATCH_JSON):
        print(f"Note: P1/P2 match file not found at {P1_P2_MATCH_JSON}; skipping P1/P2 enrichment.")
        return {}
    with open(P1_P2_MATCH_JSON, "r", encoding="utf-8") as f:
        data = json.load(f)
    by_icode = {}
    for tier_key, rows in [("t1", data.get("tier1", [])), ("t2", data.get("tier2", []))]:
        for x in rows:
            ic = str(x.get("icode") or "").strip()
            if not ic:
                continue
            uc_val = to_num(x.get("excel_uc_p1")) if x.get("uc_kind") in ("pos", "zero") else None
            cg_val = to_num(x.get("excel_cgd_p2")) if x.get("cgd_kind") in ("pos", "zero") else None
            by_icode[ic] = {
                "uc": uc_val,
                "cg": cg_val,
                "pc": str(x.get("excel_code") or "").strip(),
                "ps": str(x.get("excel_sheet") or "").strip(),
                "pt": tier_key,
                "pr": str(x.get("review_reason") or "").strip() if tier_key == "t2" else "",
            }
    return by_icode

def build_merged():
    moph_map = load_moph_excel()
    p12_map = load_p1_p2_match()
    with open(HOSXP_JSON, "r", encoding="utf-8") as f:
        hosxp = json.load(f)

    records = []
    used_moph_codes = set()
    p12_t1 = 0
    p12_t2 = 0

    # 1. All HOSxP nondrugitems (mapped + unmapped, active + inactive)
    for r in hosxp["nondrugitems"]:
        icode = str(r["icode"])
        mcode = str(r.get("moph_price_item_code") or "").strip()
        m = moph_map.get(mcode) if mcode else None
        if m:
            used_moph_codes.add(mcode)
            cat = m["cat"]
            status = "mapped"
        else:
            inc = str(r.get("income") or "").strip()
            cat = INCOME_TO_CAT.get(inc, "O")
            status = "hosxp_only"

        links = []
        if int(r.get("er_cnt") or 0) > 0: links.append("ER")
        if int(r.get("lab_cnt") or 0) > 0: links.append("Lab")
        if int(r.get("xray_cnt") or 0) > 0: links.append("Xray")
        if int(r.get("dttm_cnt") or 0) > 0: links.append("Dental")
        if int(r.get("ipt_cnt") or 0) > 0: links.append("IPD")

        p12 = p12_map.get(icode)
        if p12:
            if p12["pt"] == "t1":
                p12_t1 += 1
            elif p12["pt"] == "t2":
                p12_t2 += 1

        records.append({
            "id": f"H:{icode}",
            "st": status,          # mapped | hosxp_only | moph_only
            "cat": cat,
            "ic": icode,
            "mc": mcode or "",
            "hn": str(r.get("name") or "").strip(),
            "mn": m["name"] if m else "",
            "sub": (m["sub"] if m else str(r.get("income_name") or f"หมวดรายได้ {r.get('income') or '-'}")).strip(),
            "u": m["unit"] if m else "",
            "ist": str(r.get("istatus") or "Y"),
            "bc": str(r.get("nhso_adp_code") or r.get("billcode") or "").strip(),
            "p1": to_num(r.get("price")),
            "p2": to_num(r.get("price2")),
            "p3": to_num(r.get("price3")),
            "i1": to_num(r.get("ipd_price")),
            "i2": to_num(r.get("ipd_price2")),
            "i3": to_num(r.get("ipd_price3")),
            "mt": m["mophThai"] if m else None,
            "mf": m["mophForn"] if m else None,
            "ht": m["hospThai"] if m else None,
            "uc": p12["uc"] if p12 else None,
            "cg": p12["cg"] if p12 else None,
            "pc": p12["pc"] if p12 else "",
            "ps": p12["ps"] if p12 else "",
            "pt": p12["pt"] if p12 else "",
            "pr": p12["pr"] if p12 else "",
            "lk": links,
        })

    # 2. All MOPH 2568 items NOT yet mapped in HOSxP
    for code, m in moph_map.items():
        if code in used_moph_codes:
            continue
        records.append({
            "id": f"M:{code}",
            "st": "moph_only",
            "cat": m["cat"],
            "ic": "",
            "mc": code,
            "hn": "",
            "mn": m["name"],
            "sub": m["sub"],
            "u": m["unit"],
            "ist": "",
            "bc": "",
            "p1": None,
            "p2": None,
            "p3": None,
            "i1": None,
            "i2": None,
            "i3": None,
            "mt": m["mophThai"],
            "mf": m["mophForn"],
            "ht": m["hospThai"],
            "uc": None,
            "cg": None,
            "pc": "",
            "ps": "",
            "pt": "",
            "pr": "",
            "lk": [],
        })

    payload = {
        "generatedAt": hosxp["generatedAt"],
        "hospital": "โรงพยาบาลโคกศรีสุพรรณ (11101)",
        "categories": CATEGORIES,
        "records": records,
    }
    with open(OUT_DATA_JSON, "w", encoding="utf-8") as f:
        json.dump(payload, f, ensure_ascii=False, separators=(",", ":"))

    c_mapped = sum(1 for x in records if x["st"] == "mapped")
    c_hosxp = sum(1 for x in records if x["st"] == "hosxp_only")
    c_moph = sum(1 for x in records if x["st"] == "moph_only")
    print(f"Merged dataset: total={len(records)} | mapped={c_mapped} | hosxp_only={c_hosxp} | moph_only={c_moph} | p12_t1={p12_t1} | p12_t2={p12_t2}")

    if os.path.exists(TEMPLATE_HTML):
        with open(TEMPLATE_HTML, "r", encoding="utf-8") as f:
            html = f.read()
        data_js = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).replace("</", "<\\/")
        final_html = html.replace("__EMBEDDED_DATA_PLACEHOLDER__", data_js)
        with open(OUT_HTML, "w", encoding="utf-8") as f:
            f.write(final_html)
        size_kb = os.path.getsize(OUT_HTML) / 1024
        print(f"Built standalone app: {OUT_HTML} ({size_kb:.1f} KB)")

if __name__ == "__main__":
    build_merged()
