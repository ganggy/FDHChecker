"""สร้างคู่มือลูกหนี้รายเดือน: uv run --with markdown python scripts/build-ar-manual.py"""
from pathlib import Path
import re
import markdown

ROOT = Path(__file__).resolve().parents[1]
source = (ROOT / "docs/AR_MONTHLY_MANUAL.md").read_text(encoding="utf-8")
source = source.replace("- [ ] ", "- ☐ ")
body = markdown.markdown(source, extensions=["tables", "fenced_code", "sane_lists"])

toc = []


def heading(match):
    toc.append((match.group(1), match.group(2)))
    return f'<h2 id="chapter-{match.group(1)}">{match.group(1)}. {match.group(2)}</h2>'


body = re.sub(r"<h2>(\d+)\. (.*?)</h2>", heading, body)
for target in re.findall(r'href="#([^"]+)"', body):
    if f'id="{target}"' not in body:
        raise SystemExit(f"Broken chapter link: #{target}")
body = body.replace("<li>☐ ", '<li class="check">☐ ')
body = body.replace("<table>", '<div class="table"><table>').replace("</table>", "</table></div>")
toc_html = '<nav class="toc" aria-label="สารบัญ"><strong>สารบัญ</strong><ol>' + "".join(
    f'<li><a href="#chapter-{number}">{title}</a></li>' for number, title in toc
) + "</ol></nav>"
first = body.index('<h2 id="chapter-1"')
body = body[:first] + toc_html + body[first:]

css = """
*{box-sizing:border-box}html{scroll-behavior:smooth}body{margin:0;background:#eef3f6;color:#1e293b;font:16px/1.75 'Sarabun','Leelawadee UI',Tahoma,sans-serif}
.toolbar{position:sticky;top:0;z-index:2;background:#123556;color:#fff;padding:10px 24px;display:flex;gap:16px;justify-content:space-between;align-items:center}
.toolbar button{border:0;border-radius:6px;padding:8px 16px;font:inherit;cursor:pointer}
main{max-width:980px;margin:24px auto;background:#fff;padding:36px 56px 56px}
h1{font-size:30px;line-height:1.4;color:#123556;margin:0 0 12px}h2{font-size:23px;line-height:1.5;color:#123556;border-top:2px solid #16818a;padding-top:18px;margin:44px 0 12px;scroll-margin-top:64px}h3{font-size:18px;color:#11606a;margin:26px 0 8px}
a{color:#076b9a}li{margin:4px 0}.check{list-style:none;margin-left:-18px}blockquote{margin:18px 0;padding:10px 18px;background:#fff7e6;border:1px solid #f0c36d;border-radius:8px}
.toc{background:#f4f8fa;border:1px solid #d5e1e8;border-radius:8px;padding:14px 20px;margin:20px 0}.toc ol{columns:2;margin:6px 0 0;padding-left:26px}.toc li{break-inside:avoid}
.table{overflow-x:auto;margin:14px 0}table{border-collapse:collapse;width:100%;font-size:15px;line-height:1.6}th{background:#e8f2f6;color:#123556;text-align:left}td,th{border:1px solid #cad8e2;padding:8px 10px;vertical-align:top}td[style*=right]{font-variant-numeric:tabular-nums;white-space:nowrap}
pre{background:#f1f5f9;border-radius:8px;padding:14px;white-space:pre-wrap}code{font-family:inherit}
@media(max-width:720px){main{margin:0;padding:20px 16px}.toolbar{padding:8px 16px}.toc ol{columns:1}h1{font-size:25px}table{min-width:520px}}
@media print{body{background:#fff;font-size:11pt}main{max-width:none;margin:0;padding:0}.toolbar{display:none}h2,h3{break-after:avoid}tr,blockquote{break-inside:avoid}thead{display:table-header-group}.table{overflow:visible}a{color:inherit}}
"""
title = "คู่มืองานลูกหนี้ค่ารักษารายเดือน"
document = (
    f'<!doctype html><html lang="th"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>{title}</title><style>{css}</style></head>'
    f'<body><div class="toolbar"><span>FDH Checker</span><button type="button" onclick="window.print()">พิมพ์ / บันทึก PDF</button></div><main>{body}</main></body></html>\n'
)
(ROOT / "public/manual_ar_monthly.html").write_text(document, encoding="utf-8", newline="\n")
print(f"{len(toc)} chapters")
