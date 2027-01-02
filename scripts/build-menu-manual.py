"""สร้างคู่มือรายเมนู: uv run --with markdown python scripts/build-menu-manual.py

หยุดทันทีเมื่อเมนูใน menuDefinitions.ts ไม่มีหัวข้อในคู่มือ ชื่อหัวข้อไม่ตรงเมนู หรือลิงก์เสีย
"""
from html import escape
from pathlib import Path
import re
import markdown

ROOT = Path(__file__).resolve().parents[1]
menu = (ROOT / "src/config/menuDefinitions.ts").read_text(encoding="utf-8")
LABELS = dict(re.findall(r"\{ page: '(\w+)', icon: '[^']*', label: '([^']*)'", menu))
MARK = re.compile(r"^## (.+)\n<!-- (page|topic):(\w+) -->\n", re.M)

modules, seen, errors = [], set(), []
for path in sorted((ROOT / "docs/manual").glob("[0-9]*.md")):
    text = path.read_text(encoding="utf-8")
    title = re.match(r"# (.+)\n", text)
    marks = list(MARK.finditer(text))
    if not title or not marks or len(marks) != len(re.findall(r"^## ", text, re.M)):
        raise SystemExit(f"{path.name}: ทุกหัวข้อ ## ต้องมีบรรทัด page หรือ topic กำกับ")
    sections = []
    for index, mark in enumerate(marks):
        name, kind, key = mark.groups()
        end = marks[index + 1].start() if index + 1 < len(marks) else len(text)
        if key in seen:
            errors.append(f"หัวข้อซ้ำ: {key}")
        seen.add(key)
        if kind == "page" and LABELS.get(key) != name:
            errors.append(f"ชื่อไม่ตรงเมนู: {key} คู่มือ={name} เมนู={LABELS.get(key)}")
        sections.append((key, name, kind, text[mark.end():end]))
    modules.append((title.group(1), text[title.end():marks[0].start()], sections))

errors += [f"เมนูไม่มีคู่มือ: {key} {LABELS[key]}" for key in LABELS if key not in seen]


def render(source):
    html = markdown.markdown(source, extensions=["tables", "sane_lists"])
    return html.replace("<table>", '<div class="table"><table>').replace("</table>", "</table></div>")


nav, body = [], []
for number, (title, intro, sections) in enumerate(modules):
    nav.append(f'<section><h2>{escape(title)}</h2>' + "".join(
        f'<a href="#{key}">{escape(name)}</a>' for key, name, _, _ in sections) + "</section>")
    body.append(f'<header class="module"><h1>{escape(title)}</h1>{render(intro)}</header>')
    for key, name, kind, source in sections:
        content = re.sub(r"<h3>(ปุ่มที่(?:แก้|ต้อง).*?)</h3>", r'<h3 class="write">\1</h3>', render(source))
        opener = f'<a class="open" href="/#/{key}">เปิดหน้านี้</a>' if kind == "page" else ""
        body.append(f'<article id="{key}"><div class="head"><h2>{escape(name)}</h2>{opener}</div>{content}</article>')
html_body = "\n".join(body)

ar_manual = (ROOT / "public/manual_ar_monthly.html").read_text(encoding="utf-8")
for target in re.findall(r'href="([^"]+)"', html_body):
    if target.startswith("#") and target[1:] not in seen:
        errors.append(f"ลิงก์เสีย: {target}")
    elif target.startswith("manual_"):
        name, _, anchor = target.partition("#")
        if name != "manual_ar_monthly.html" or (anchor and f'id="{anchor}"' not in ar_manual):
            errors.append(f"ลิงก์เสีย: {target}")
if errors:
    raise SystemExit("\n".join(errors))

CSS = """
*{box-sizing:border-box}html{scroll-behavior:smooth}body{margin:0;background:#eef3f6;color:#1e293b;font:16px/1.75 'Sarabun','Leelawadee UI',Tahoma,sans-serif}
.top{position:sticky;top:0;z-index:3;background:#123556;color:#fff;padding:8px 20px;display:flex;gap:12px;align-items:center}.top strong{flex:1}
.top button{border:0;border-radius:6px;padding:7px 14px;font:inherit;cursor:pointer}#menu{display:none}
.layout{display:grid;grid-template-columns:300px minmax(0,1fr)}
aside{position:sticky;top:52px;height:calc(100vh - 52px);overflow-y:auto;background:#fff;border-right:1px solid #d5e1e8;padding:14px}
aside input{width:100%;padding:9px 12px;border:1px solid #94a9b8;border-radius:8px;font:inherit}
aside h2{font-size:14px;color:#11606a;margin:16px 8px 4px}aside a{display:block;padding:5px 8px;border-radius:6px;color:#1e293b;text-decoration:none;font-size:15px;line-height:1.5}
aside a:hover{background:#eef5f8}aside a.now{background:#123556;color:#fff}#none{padding:10px 8px;color:#64748b}
main{max-width:900px;width:100%;margin:0 auto;padding:20px 28px 80px}.module h1{font-size:28px;line-height:1.4;color:#123556;margin:36px 0 8px}
article{background:#fff;border:1px solid #d5e1e8;border-radius:10px;padding:20px 28px 24px;margin:16px 0;scroll-margin-top:64px}
article:target{border-color:#16818a;box-shadow:0 0 0 2px #16818a33}.head{display:flex;gap:16px;justify-content:space-between;align-items:flex-start}
.head h2{font-size:23px;line-height:1.45;color:#123556;margin:0}.open{white-space:nowrap;border:1px solid #16818a;color:#11606a;border-radius:6px;padding:4px 12px;text-decoration:none;font-size:15px}
h3{font-size:18px;color:#11606a;margin:22px 0 6px}h3.write{color:#9a3412}h3.write+.table th,h3.write+p+.table th{background:#fff1e6;color:#9a3412}h3.write+p{background:#fff7ed;border:1px solid #fdba74;border-radius:8px;padding:10px 14px}
a{color:#076b9a}li{margin:4px 0}.table{overflow-x:auto;margin:10px 0 14px}table{border-collapse:collapse;width:100%;font-size:15px;line-height:1.6}
th{background:#e8f2f6;color:#123556;text-align:left}td,th{border:1px solid #cad8e2;padding:8px 10px;vertical-align:top}td:first-child{min-width:140px}code{background:#f1f5f9;border-radius:4px;padding:1px 5px}
@media(max-width:860px){#menu{display:block}.layout{display:block}aside{display:none;position:fixed;inset:52px 0 0;height:auto;z-index:2;border:0}body.nav aside{display:block}main{padding:8px 12px 60px}.top{padding:8px 12px;gap:8px}.top strong{font-size:15px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.top button{padding:7px 10px;font-size:14px;white-space:nowrap}#all{display:none}article{padding:16px}.head h2{font-size:21px}}
@media print{body{background:#fff;font-size:11pt}.top,aside,.open{display:none}.layout{display:block}main{max-width:none;padding:0}article{border:0;padding:0;margin:0 0 18pt}h1,h2,h3{break-after:avoid}.module{break-before:page}.module:first-child{break-before:auto}tr{break-inside:avoid}thead{display:table-header-group}.table{overflow:visible}a{color:inherit;text-decoration:none}body.one article:not(.print),body.one .module{display:none}}
"""
JS = """
const links=[...document.querySelectorAll('aside a')],q=document.getElementById('q'),none=document.getElementById('none');
const texts=new Map(links.map(a=>[a,(a.textContent+' '+document.getElementById(a.hash.slice(1)).textContent).toLowerCase()]));
function filter(){const w=q.value.trim().toLowerCase();let n=0;for(const a of links){const hit=!w||texts.get(a).includes(w);a.hidden=!hit;a.style.display=hit?'':'none';n+=hit}
for(const s of document.querySelectorAll('aside section'))s.style.display=[...s.querySelectorAll('a')].some(a=>!a.hidden)?'':'none';none.hidden=n>0}
q.addEventListener('input',filter);
function mark(){const id=decodeURIComponent(location.hash.slice(1));for(const a of links){const on=a.hash==='#'+id;a.classList.toggle('now',on);if(on)a.scrollIntoView({block:'nearest'})}document.body.classList.remove('nav')}
addEventListener('hashchange',mark);mark();
document.getElementById('menu').onclick=()=>document.body.classList.toggle('nav');
document.getElementById('all').onclick=()=>print();
document.getElementById('one').onclick=()=>{const a=document.getElementById(decodeURIComponent(location.hash.slice(1)));if(!a){print();return}a.classList.add('print');document.body.classList.add('one');print();document.body.classList.remove('one');a.classList.remove('print')};
"""
document = (
    '<!doctype html><html lang="th"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
    f'<title>คู่มือทุกเมนู FDH Checker</title><style>{CSS}</style></head><body>'
    '<div class="top"><button type="button" id="menu">สารบัญ</button><strong>คู่มือทุกเมนู FDH Checker</strong>'
    '<button type="button" id="one">พิมพ์หน้านี้</button><button type="button" id="all">พิมพ์ทั้งเล่ม</button></div>'
    '<div class="layout"><aside aria-label="สารบัญ"><input id="q" type="search" placeholder="ค้นชื่อเมนู ปุ่ม หรืออาการ" aria-label="ค้นในคู่มือ">'
    f'{"".join(nav)}<p id="none" hidden>ไม่พบคำนี้ในคู่มือ</p></aside><main>{html_body}</main></div><script>{JS}</script></body></html>\n'
)
(ROOT / "public/manual_menu.html").write_text(document, encoding="utf-8", newline="\n")
print(f"{len(modules)} หมวด {len(seen)} หัวข้อ ครบ {len(LABELS)} เมนู")
