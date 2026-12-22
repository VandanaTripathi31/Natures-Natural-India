#!/usr/bin/env python3
"""Parse the client's Google-Doc HTML exports (one per oil) into content.json.

Usage:  python3 -I parse-docs.py <docs-dir> <doclinks.json> <out content.json>

  docs-dir      folder of  Ess_<name>.html / Car_<name>.html  (export?format=html)
  doclinks.json {"<Sheet tab>": [[<sheet name>, <doc url or null>], ...]}

No text is rewritten: every paragraph / list item is copied verbatim from the
doc. Only structure is inferred (see rules below). Anything the parser cannot
place is reported in "warnings" so it can be reviewed, never silently dropped.

Structure rules
  * first block "Title- ..."        -> metaTitle
  * second block "Description: ..." -> metaDescription
  * heading equal to the oil name   -> page title (not repeated as a section)
  * paragraphs before the first heading -> intro (-> Product.description)
  * h1/h2 or a bare "Overview" paragraph -> section heading
  * h3+ (bullet-prefixed "• X" has the bullet removed) -> sub-heading block
  * "LABEL: value" lines in Overview -> rows block
  * <ul>/<ol> -> list block; "Heading --<br>text" paragraphs are split
"""
import html, json, re, sys, os
from html.parser import HTMLParser

class P(HTMLParser):
    def __init__(s, boldcls):
        super().__init__(convert_charrefs=True)
        s.bold = boldcls; s.blocks = []; s.cur = None; s.stack = []; s.inbody = False; s.li = None; s.list = None
    def handle_starttag(s, tag, a):
        a = dict(a); cls = (a.get('class') or '').split()
        if tag == 'body': s.inbody = True
        if not s.inbody: return
        if tag in ('p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6') and s.li is None:
            s.cur = {'tag': tag, 'runs': []}
        elif tag in ('ul', 'ol'):
            s.list = {'tag': 'list', 'items': []}
        elif tag == 'li':
            s.li = {'tag': 'li', 'runs': []}
        elif tag == 'br':
            tgt = s.li or s.cur
            if tgt is not None: tgt['runs'].append(('\n', False))
        elif tag == 'img':
            s.blocks.append({'tag': 'img'})
        if tag == 'span': s.stack.append(any(c in s.bold for c in cls))
        elif tag in ('b', 'strong'): s.stack.append(True)
    def handle_endtag(s, tag):
        if not s.inbody: return
        if tag == 'span' or tag in ('b', 'strong'):
            if s.stack: s.stack.pop()
        if tag in ('p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6') and s.cur is not None and s.li is None:
            s.blocks.append(s.cur); s.cur = None
        elif tag == 'li' and s.li is not None:
            if s.list is not None: s.list['items'].append(s.li)
            s.li = None
        elif tag in ('ul', 'ol') and s.list is not None:
            s.blocks.append(s.list); s.list = None
    def handle_data(s, d):
        tgt = s.li or s.cur
        if tgt is not None and d: tgt['runs'].append((d, bool(s.stack and s.stack[-1])))

def text(runs): return re.sub(r'[ \t ]+', ' ', ''.join(r[0] for r in runs)).strip()
def clean(t): return re.sub(r'[ \t]*\n[ \t]*', '\n', re.sub(r'[ \t ]+', ' ', t)).strip()

def parse(path, name, new=False):
    src = open(path, encoding='utf-8').read()
    bold = set(re.findall(r'\.(c\d+)\{[^}]*font-weight:700', src))
    p = P(bold); p.feed(src)
    blocks = [b for b in p.blocks if b['tag'] != 'img' or True]
    warnings = []
    out = {'metaTitle': None, 'metaDescription': None, 'intro': [], 'sections': [], 'h1': None}
    cur = None
    def new_section(h, level):
        nonlocal cur
        cur = {'heading': h, 'level': level, 'blocks': []}
        out['sections'].append(cur)
    def add(block):
        nonlocal cur
        if cur is None: out['intro'].append(block) if block['type'] == 'paragraph' else (new_section('', 2), cur['blocks'].append(block))
        else: cur['blocks'].append(block)
    nname = re.sub(r'[^a-z0-9]', '', name.lower())
    for b in blocks:
        if b['tag'] == 'img': warnings.append('image in doc ignored'); continue
        if b['tag'] == 'list':
            items = [clean(text(i['runs'])) for i in b['items']]
            items = [i for i in items if i]
            # Overview list of "Label: value" lines = rows block (Liquid/Ayurvedic docs)
            kv = [re.match(r'^([A-Za-z][A-Za-z &/()\-]{2,40}):\s*(\S.*)$', i) for i in items]
            if new and items and cur is not None and cur['heading'].lower().startswith('overview') and all(kv):
                add({'type': 'rows', 'rows': [{'label': m.group(1).title().replace('Of', 'of'), 'value': m.group(2).strip()} for m in kv]}); continue
            if items: add({'type': 'list', 'items': items})
            continue
        runs = b['runs']; t = clean(''.join(r[0] for r in runs))
        if not t: continue
        if re.match(r'^Title\s*[-–—:]' if new else r'^Title\s*-', t): out['metaTitle'] = clean(re.sub(r'^Title\s*[-–—:]\s*', '', t)); continue
        if re.match(r'^Description\s*:', t): out['metaDescription'] = clean(re.sub(r'^Description\s*:\s*', '', t)); continue
        tag = b['tag']; flat = re.sub(r'[^a-z0-9]', '', t.lower())
        if tag in ('h1', 'h2', 'h3', 'h4', 'h5', 'h6'):
            if flat == nname and out['h1'] is None and cur is None: out['h1'] = t; continue
            # first heading after the meta lines is the page title even when the doc spells the
            # name differently from the Sheet (reported, never renamed)
            if new and tag == 'h1' and out['h1'] is None and cur is None and not out['intro'] and out['metaTitle'] is not None:
                out['h1'] = t; warnings.append('doc title %r differs from Sheet name %r' % (t, name)); continue
            if tag in ('h1', 'h2') or re.match(r'^(Uses of|Why Choose|Global Supplier|Certificate on Demand|Overview)', t, re.I): new_section(re.sub(r'\s+', ' ', t), 2)
            else:
                st = re.sub(r'^[••\-\*]\s*', '', t)
                add({'type': 'subheading', 'text': st})
            continue
        # "Global Supplier of X -" (plain paragraph ending in a dash) = section heading
        m = re.match(r'^(Global (?:Supplier|Manufacturer)[^\n]*?)\s*[-–—]+\s*$', t)
        if new and m: new_section(m.group(1).strip(), 2); continue
        # bare "Overview" paragraph
        if t.lower() == 'overview': new_section('Overview', 2); continue
        # "Heading --\ntext" bold-led paragraph (Spike Lavender style)
        m = re.match(r'^(Global Supplier of [^\n]*?)\s*--\s*\n(.*)$', t, re.S)
        if m: new_section(m.group(1).strip(), 2); add({'type': 'paragraph', 'text': clean(m.group(2))}); continue
        # key: value rows (one or many lines)
        lines = [l.strip() for l in t.split('\n') if l.strip()]
        rows = []
        for l in lines:
            mm = re.match(r'^([A-Z][A-Z &/\-]{2,40}):\s*(.*)$', l)
            if mm: rows.append({'label': mm.group(1).title().replace('Of', 'of'), 'value': mm.group(2).strip()})
            else: rows = []; break
        if rows:
            if cur and cur['blocks'] and cur['blocks'][-1]['type'] == 'rows': cur['blocks'][-1]['rows'] += rows
            else: add({'type': 'rows', 'rows': rows})
            continue
        # "1. Skincare ..." bold numbered line = sub-heading inside Uses
        if new and cur is not None and re.match(r'^\d+\.\s', t) and len(t) < 90 and all(r[1] for r in runs if r[0].strip()):
            add({'type': 'subheading', 'text': t}); continue
        # lone bold line = heading-like paragraph
        if all(r[1] for r in runs if r[0].strip()) and len(t) < 90 and '\n' not in t and not t.endswith('.'):
            new_section(t, 2); continue
        add({'type': 'paragraph', 'text': t})
    # rows must stay in an Overview section: intro paragraphs only before first heading
    if out['h1'] is None: warnings.append('no H1 equal to oil name')
    if not out['metaTitle']: warnings.append('no Title')
    if not out['metaDescription']: warnings.append('no Description')
    out['warnings'] = warnings
    return out

if __name__ == '__main__':
    docs, links, dest = sys.argv[1:4]
    links = json.load(open(links)); res = []
    for tab, rows in links.items():
        pre = ('Ess' if 'Essential' in tab else 'Liq' if 'Liquid' in tab else 'Ayu' if 'Ayurvedic' in tab else 'Car')
        for name, url in rows:
            if not url:
                # Sheet row with a product name but NO content document linked.
                # Recorded (never dropped, never invented) so reports can list it.
                res.append({'tab': tab, 'sheetName': name, 'docId': None, 'docUrl': None,
                            'missing': 'no content document linked in the Sheet (name only)'})
                continue
            fn = os.path.join(docs, f"{pre}_{re.sub(r'[^a-z0-9]+', '_', name.lower())}.html")
            rec = {'tab': tab, 'sheetName': name, 'docId': re.search(r'/d/([A-Za-z0-9_-]+)', url).group(1), 'docUrl': url}
            if os.path.exists(fn) and 'Google Docs' not in open(fn, encoding='utf-8', errors='replace').read(3000) and not name.lower().startswith('cade'):
                rec.update(parse(fn, name, new=pre in ('Liq', 'Ayu')))
                if not rec['sections'] and not rec['intro']:
                    rec = {k: v for k, v in rec.items() if k in ('tab', 'sheetName', 'docId', 'docUrl')}
                    rec['missing'] = 'source document not readable (not shared publicly / no content)'
            else:
                rec['missing'] = 'source document not readable (deleted/removed)'
            res.append(rec)
    json.dump(res, open(dest, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    print(len(res), 'records;', sum(1 for r in res if 'missing' in r), 'missing;', sum(len(r.get('warnings', [])) for r in res), 'warnings')
